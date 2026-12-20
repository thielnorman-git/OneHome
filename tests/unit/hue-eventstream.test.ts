import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HueScene } from '../../shared/types';
import {
  createSseParser,
  parseHueEventData,
  resolveHueTls,
  startHueEventStream,
  type HueEventContainer,
} from '../../server/lib/hueEventStream';
import { applyHueEvents, attachSceneUuids, buildHueIndex, createHueIndex } from '../../server/lib/hueEvents';

describe('SSE parser', () => {
  const collect = () => {
    const out: string[] = [];
    return { out, parser: createSseParser((d) => out.push(d)) };
  };

  it('splits events at blank lines and ignores keep-alive comments', () => {
    const { out, parser } = collect();
    parser.push(': hi\n\nid: 1\ndata: [1]\n\n: keep-alive\n\ndata: [2]\n\n');
    expect(out).toEqual(['[1]', '[2]']);
  });

  it('buffers incomplete chunks, also split inside a line or between the two newlines', () => {
    const { out, parser } = collect();
    for (const chunk of ['da', 'ta: [{"a"', ':1}]\n', '\ndata: [3]\r', '\n\r\n']) parser.push(chunk);
    expect(out).toEqual(['[{"a":1}]', '[3]']);
  });

  it('joins several data lines and drops a frame that never ends', () => {
    const { out, parser } = collect();
    parser.push('data: a\ndata: b\n\n');
    expect(out).toEqual(['a\nb']);
    parser.push('x'.repeat(1_100_000));
    parser.push('data: ok\n\n');
    expect(out).toEqual(['a\nb', 'ok']);
  });
});

describe('parseHueEventData', () => {
  it('keeps containers, drops garbage', () => {
    expect(parseHueEventData('[{"type":"update","data":[]},5,null,{"x":1}]')).toHaveLength(1);
    expect(parseHueEventData('not json')).toEqual([]);
    expect(parseHueEventData('{"type":"update"}')).toEqual([]);
  });
});

describe('TLS from the environment', () => {
  it('defaults to the old behaviour, strict verifies, ca needs a readable file', () => {
    expect(resolveHueTls({})).toEqual({ rejectUnauthorized: false });
    expect(resolveHueTls({ ONEHOME_HUE_TLS: 'strict' })).toEqual({ rejectUnauthorized: true });
    const warn = vi.fn();
    expect(resolveHueTls({ ONEHOME_HUE_TLS: 'ca' }, warn)).toEqual({ rejectUnauthorized: false });
    expect(resolveHueTls({ ONEHOME_HUE_TLS: 'ca', ONEHOME_HUE_CA_FILE: '/nope/missing.pem' }, warn)).toEqual({
      rejectUnauthorized: false,
    });
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

const ev = (type: string, ...data: Array<Record<string, unknown>>): HueEventContainer => ({
  type,
  data: data as never,
});

const index = () =>
  buildHueIndex({
    rooms: [{ id: 'room-u', id_v1: '/groups/7', type: 'room', metadata: { name: 'Wohnzimmer' } }],
    zones: [{ id: 'zone-u', id_v1: '/groups/9', type: 'zone', metadata: { name: 'Unten' } }],
    lights: [
      { id: 'l-a', id_v1: '/lights/1', type: 'light' },
      { id: 'l-b', id_v1: '/lights/2', type: 'light' },
    ],
  });

const base: HueScene[] = [{ id: 'abc', uuid: 's-1', name: 'Relax', groupId: '7', room: 'Wohnzimmer', lights: ['1'], type: 'GroupScene' }];

describe('scene events', () => {
  it('add: upserts with v1 id, room and lamps resolved through the index', () => {
    const r = applyHueEvents(
      base,
      [
        ev('add', {
          type: 'scene',
          id: 's-2',
          id_v1: '/scenes/def',
          metadata: { name: 'Lesen' },
          group: { rid: 'zone-u', rtype: 'zone' },
          actions: [{ target: { rid: 'l-a', rtype: 'light' } }, { target: { rid: 'l-b', rtype: 'light' } }],
        }),
      ],
      index()
    );
    expect(r.scenesChanged).toBe(true);
    expect(r.scenes).toHaveLength(2);
    expect(r.scenes[1]).toEqual({
      id: 'def',
      uuid: 's-2',
      name: 'Lesen',
      groupId: '9',
      room: 'Unten',
      lights: ['1', '2'],
      type: 'GroupScene',
    });
    // The same add twice is an upsert, not a duplicate
    const again = applyHueEvents(r.scenes, [ev('add', { type: 'scene', id: 's-2', id_v1: '/scenes/def', metadata: { name: 'Lesen 2' } })], index());
    expect(again.scenes).toHaveLength(2);
    expect(again.scenes[1].name).toBe('Lesen 2');
    expect(again.scenes[1].room).toBe('Unten');
  });

  it('update: merges the delta, keeps every field it does not mention', () => {
    const r = applyHueEvents(base, [ev('update', { type: 'scene', id: 's-1', metadata: { name: 'Entspannen' } })], index());
    expect(r.scenes[0]).toEqual({ ...base[0], name: 'Entspannen' });
    // A delta with nothing new changes nothing (same array, no broadcast)
    const same = applyHueEvents(base, [ev('update', { type: 'scene', id: 's-1', metadata: { name: 'Relax' } })], index());
    expect(same.scenesChanged).toBe(false);
    expect(same.scenes).toBe(base);
  });

  it('update: moving the scene to another group re-resolves the room', () => {
    const r = applyHueEvents(base, [ev('update', { type: 'scene', id: 's-1', group: { rid: 'zone-u', rtype: 'zone' } })], index());
    expect(r.scenes[0]).toMatchObject({ groupId: '9', room: 'Unten', name: 'Relax' });
  });

  it('delete removes by v2 id, and an unknown id is harmless', () => {
    expect(applyHueEvents(base, [ev('delete', { type: 'scene', id: 's-1' })], index()).scenes).toEqual([]);
    const none = applyHueEvents(base, [ev('delete', { type: 'scene', id: 'nope' })], index());
    expect(none.scenesChanged).toBe(false);
  });

  it('a scene in a group nobody told us about asks for a resync instead of guessing', () => {
    const r = applyHueEvents(
      base,
      [ev('add', { type: 'scene', id: 's-3', id_v1: '/scenes/ghi', metadata: { name: 'X' }, group: { rid: 'unknown', rtype: 'room' } })],
      index()
    );
    expect(r.needsResync).toBe(true);
    expect(r.scenes).toBe(base);
  });

  it('a v2-only scene (no v1 twin) is not shown: it could not be activated', () => {
    const r = applyHueEvents(base, [ev('add', { type: 'scene', id: 's-4', metadata: { name: 'Nur v2' } })], index());
    expect(r.scenes).toBe(base);
    expect(r.needsResync).toBe(false);
  });

  it('renaming a room renames the room of its scenes; lamp events only raise lightsChanged', () => {
    const idx = index();
    const r = applyHueEvents(
      base,
      [ev('update', { type: 'room', id: 'room-u', metadata: { name: 'Salon' } }), ev('update', { type: 'light', id: 'l-a', on: { on: true } })],
      idx
    );
    expect(r.scenes[0].room).toBe('Salon');
    expect(r.lightsChanged).toBe(true);
    expect(idx.groups.get('room-u')?.name).toBe('Salon');
  });

  it('ignores error containers and unknown resource types', () => {
    const r = applyHueEvents(base, [{ type: 'error' }, ev('update', { type: 'bridge_home', id: 'x' })], createHueIndex());
    expect(r).toMatchObject({ scenesChanged: false, lightsChanged: false, needsResync: false });
  });

  it('attachSceneUuids matches through id_v1', () => {
    const out = attachSceneUuids([{ id: 'abc', name: 'Relax' }], [{ id: 'u-1', id_v1: '/scenes/abc', type: 'scene' }]);
    expect(out[0].uuid).toBe('u-1');
  });
});

describe('stream client against a local bridge', () => {
  let server: http.Server | null = null;
  afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

  it('connects with the key, delivers events, resyncs on every connect, reconnects with backoff, stops cleanly', async () => {
    const sockets = new Set<import('node:net').Socket>();
    const seenKeys: string[] = [];
    let opened = 0;
    server = http.createServer((req, res) => {
      seenKeys.push(String(req.headers['hue-application-key']));
      opened += 1;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(': hi\n\n');
      // The first message arrives in two pieces, mid-JSON
      res.write('id: 1\ndata: [{"type":"update","data":[{"type":"scene","id":"s"');
      setTimeout(() => res.write('}]}]\n\n'), 20);
      if (opened === 1) setTimeout(() => res.end(), 80);
    });
    server.on('connection', (s) => {
      sockets.add(s);
      s.on('close', () => sockets.delete(s));
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;

    const events: HueEventContainer[] = [];
    let connected = 0;
    const disconnects: string[] = [];
    const stream = startHueEventStream({
      bridgeIp: 'ignored',
      apiKey: ' key-1 ',
      env: { ONEHOME_HUE_V2_BASE: `http://127.0.0.1:${port}` },
      baseBackoffMs: 30,
      maxBackoffMs: 60,
      random: () => 0,
      onEvents: (e) => events.push(...e),
      onConnected: () => (connected += 1),
      onDisconnected: (r) => disconnects.push(r),
    });

    await vi.waitFor(() => expect(connected).toBe(2), { timeout: 4000 });
    await vi.waitFor(() => expect(events.length).toBe(2));
    expect(seenKeys).toEqual(['key-1', 'key-1']);
    expect(disconnects.length).toBeGreaterThanOrEqual(1);

    stream.stop();
    for (const s of sockets) s.destroy();
    const before = opened;
    await new Promise((r) => setTimeout(r, 200));
    expect(opened).toBe(before);
    expect(connected).toBe(2);
  });

  it('a refused key (401) is retried with backoff and never counts as connected', async () => {
    let hits = 0;
    server = http.createServer((_req, res) => {
      hits += 1;
      res.writeHead(401).end();
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    let connected = 0;
    const stream = startHueEventStream({
      bridgeIp: 'x',
      apiKey: 'bad',
      env: { ONEHOME_HUE_V2_BASE: `http://127.0.0.1:${port}` },
      baseBackoffMs: 20,
      maxBackoffMs: 40,
      random: () => 0,
      onEvents: () => {},
      onConnected: () => (connected += 1),
    });
    await vi.waitFor(() => expect(hits).toBeGreaterThanOrEqual(3), { timeout: 3000 });
    stream.stop();
    expect(connected).toBe(0);
  });
});
