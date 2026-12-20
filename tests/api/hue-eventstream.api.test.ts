import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { HueScene, NetworkSnapshot } from '../../shared/types.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import { loginAsAdmin, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';

const PASSWORD = 'HueStream!2026';

/** Local stand-in for the bridge: v1 REST, v2 resources and the EventStream, all on one port, never the real network. */
const lamps = ['1', '2'];
let v1Scenes: Record<string, { name: string; type: string; group?: string; lights: string[] }> = {};
let v1DelayMs = 0;
let streamKeys: string[] = [];
let streams: http.ServerResponse[] = [];

const resetBridge = () => {
  v1Scenes = { abc: { name: 'Relax', type: 'GroupScene', group: '7', lights: lamps } };
  v1DelayMs = 0;
};

const v2 = {
  room: [{ id: 'room-u', id_v1: '/groups/7', type: 'room', metadata: { name: 'Living Room' } }],
  zone: [],
  light: [
    { id: 'l-1', id_v1: '/lights/1', type: 'light' },
    { id: 'l-2', id_v1: '/lights/2', type: 'light' },
  ],
  scene: () => [{ id: 's-abc', id_v1: '/scenes/abc', type: 'scene', metadata: { name: 'Relax' } }],
};

const bridge = http.createServer((req, res) => {
  const url = req.url ?? '';
  if (url === '/eventstream/clip/v2') {
    streamKeys.push(String(req.headers['hue-application-key']));
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(': hi\n\n');
    streams.push(res);
    res.on('close', () => (streams = streams.filter((s) => s !== res)));
    return;
  }
  const respond = () => {
    res.setHeader('Content-Type', 'application/json');
    const v2Match = /^\/clip\/v2\/resource\/(\w+)$/.exec(url);
    if (v2Match) {
      const key = v2Match[1] as keyof typeof v2;
      const value = typeof v2[key] === 'function' ? (v2[key] as () => unknown)() : v2[key];
      res.end(JSON.stringify({ errors: [], data: value ?? [] }));
      return;
    }
    const path = url.replace('/api/test', '');
    const data: Record<string, unknown> = {
      '/lights': Object.fromEntries(lamps.map((id) => [id, { name: `Lamp ${id}`, state: { on: false, bri: 100 } }])),
      '/groups': { '7': { name: 'Living Room', type: 'Room', lights: lamps } },
      '/scenes': v1Scenes,
    };
    res.end(JSON.stringify(data[path] ?? {}));
  };
  if (url.endsWith('/lights') && v1DelayMs > 0) setTimeout(respond, v1DelayMs);
  else respond();
});

const push = (type: string, ...data: object[]) => {
  const frame = `data: ${JSON.stringify([{ type, id: 'e', creationtime: new Date().toISOString(), data }])}\n\n`;
  for (const s of streams) s.write(frame);
};

let srv: IsolatedServer;
let admin: string;

const snapshot = async (): Promise<NetworkSnapshot> =>
  (await (await fetch(`${srv.baseUrl}/api/snapshot`, { headers: { cookie: admin } })).json()) as NetworkSnapshot;
const scenes = async (): Promise<HueScene[]> => (await snapshot()).hueScenes ?? [];
const resync = (cookie = admin) =>
  fetch(`${srv.baseUrl}/api/integrations/hue/resync`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: '{}' });
const until = async (check: () => Promise<boolean>, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error('condition not reached in time');
};

beforeAll(async () => {
  resetBridge();
  await new Promise<void>((resolve) => bridge.listen(0, '127.0.0.1', resolve));
  const port = (bridge.address() as AddressInfo).port;
  const settings = createTestSettingsFixture({ adminPassword: PASSWORD });
  settings.hue = { enabled: true, bridgeIp: `127.0.0.1:${port}`, apiKey: 'test' };
  srv = await startIsolatedServer({
    fixtures: { settings, profiles: createTestProfilesFixture() },
    env: { ONEHOME_HUE_V2_BASE: `http://127.0.0.1:${port}` },
  });
  admin = await loginAsAdmin(srv, PASSWORD);
});

afterAll(async () => {
  await srv?.stop();
  for (const s of streams) s.end();
  bridge.close();
});

describe('Hue CLIP v2 EventStream', () => {
  it('connects with the key and reads everything once (resync on connect), scenes carry their v2 id', async () => {
    await until(async () => (await scenes()).length === 1 && streams.length === 1);
    expect(streamKeys[0]).toBe('test');
    expect((await scenes())[0]).toMatchObject({ id: 'abc', uuid: 's-abc', name: 'Relax', room: 'Living Room' });
  });

  it('add / update / delete of a scene reach the snapshot without a refresh', async () => {
    push('add', {
      type: 'scene',
      id: 's-new',
      id_v1: '/scenes/new1',
      metadata: { name: 'Lesen' },
      group: { rid: 'room-u', rtype: 'room' },
      actions: [{ target: { rid: 'l-1', rtype: 'light' } }],
    });
    await until(async () => (await scenes()).some((s) => s.id === 'new1'));
    expect((await scenes()).find((s) => s.id === 'new1')).toMatchObject({ name: 'Lesen', room: 'Living Room', groupId: '7', lights: ['1'] });

    push('update', { type: 'scene', id: 's-new', metadata: { name: 'Lesen hell' } });
    await until(async () => (await scenes()).some((s) => s.name === 'Lesen hell'));
    // Only the delta was applied: room and lamps stay
    expect((await scenes()).find((s) => s.id === 'new1')).toMatchObject({ room: 'Living Room', lights: ['1'] });

    push('delete', { type: 'scene', id: 's-new' });
    await until(async () => !(await scenes()).some((s) => s.id === 'new1'));
    expect((await scenes()).map((s) => s.id)).toEqual(['abc']);
  });

  it('connected clients are told about it on /api/events', async () => {
    const res = await fetch(`${srv.baseUrl}/api/events`, { headers: { cookie: admin } });
    const reader = res.body!.getReader();
    let text = '';
    const read = (async () => {
      const decoder = new TextDecoder();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        text += decoder.decode(value);
        if (text.includes('Wohnen')) return;
      }
    })();
    await new Promise((r) => setTimeout(r, 200));
    push('add', { type: 'scene', id: 's-w', id_v1: '/scenes/w1', metadata: { name: 'Wohnen' }, group: { rid: 'room-u', rtype: 'room' } });
    await Promise.race([read, new Promise((_, rej) => setTimeout(() => rej(new Error('no broadcast')), 5000))]);
    await reader.cancel();
    expect(text).toContain('Wohnen');
    push('delete', { type: 'scene', id: 's-w' });
  });

  it('POST /api/integrations/hue/resync: admin session only, brings the bridge state back', async () => {
    expect((await resync('')).status).toBe(403);
    push('add', { type: 'scene', id: 's-ghost', id_v1: '/scenes/ghost', metadata: { name: 'Geist' }, group: { rid: 'room-u', rtype: 'room' } });
    await until(async () => (await scenes()).some((s) => s.id === 'ghost'));
    const res = await resync();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; scenes: number };
    expect(body).toMatchObject({ ok: true, scenes: 1 });
    // The bridge is the truth: what it does not list is gone
    expect((await scenes()).map((s) => s.id)).toEqual(['abc']);
  });

  it('a resync that is already running is not started twice (409)', async () => {
    v1DelayMs = 900;
    const first = resync();
    await new Promise((r) => setTimeout(r, 200));
    const second = await resync();
    expect(second.status).toBe(409);
    expect(((await second.json()) as { code: string }).code).toBe('resync_running');
    expect((await first).status).toBe(200);
    v1DelayMs = 0;
  });

  it('after a dropped connection the stream reconnects and resyncs what it missed', async () => {
    const connects = streamKeys.length;
    v1Scenes.newer = { name: 'Verpasst', type: 'GroupScene', group: '7', lights: lamps };
    for (const s of [...streams]) s.end();
    await until(async () => streamKeys.length > connects && (await scenes()).some((s) => s.id === 'newer'), 12_000);
    expect((await scenes()).find((s) => s.id === 'newer')?.name).toBe('Verpasst');
  });
});
