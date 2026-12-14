import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NetworkSnapshot } from '../../shared/types.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import { loginAsAdmin, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';

const PASSWORD = 'SceneDim!2026';
const lamps = ['1', '2', '3'];
const commands: Array<{ path: string; body: unknown }> = [];

/** Local stand-in for the bridge; records every command it receives. */
const bridge = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    const path = (req.url ?? '').replace('/api/test', '');
    if (req.method === 'PUT') {
      commands.push({ path, body: JSON.parse(raw) });
      res.end('[{"success":{}}]');
      return;
    }
    const data: Record<string, unknown> = {
      '/lights': Object.fromEntries(lamps.map((id) => [id, { name: `Lamp ${id}`, state: { on: false, bri: 100 } }])),
      '/groups': { '7': { name: 'Living Room', type: 'Room', lights: lamps } },
      '/scenes': {
        room: { name: 'Relax', type: 'GroupScene', group: '7', lights: lamps },
        pair: { name: 'Reading', type: 'LightScene', lights: ['1', '2'] },
      },
    };
    res.end(JSON.stringify(data[path] ?? {}));
  });
});

let srv: IsolatedServer;
let admin: string;

const dim = (scene: string, brightness: unknown, cookie = admin) =>
  fetch(`${srv.baseUrl}/api/hue/scenes/${scene}/brightness`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify({ brightness }),
  });

beforeAll(async () => {
  await new Promise<void>((resolve) => bridge.listen(0, '127.0.0.1', resolve));
  const settings = createTestSettingsFixture({ adminPassword: PASSWORD });
  settings.hue = { enabled: true, bridgeIp: `127.0.0.1:${(bridge.address() as AddressInfo).port}`, apiKey: 'test' };
  srv = await startIsolatedServer({ fixtures: { settings, profiles: createTestProfilesFixture() } });
  admin = await loginAsAdmin(srv, PASSWORD);
  // Read lamps and scenes now instead of waiting for the background sync
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const res = await fetch(`${srv.baseUrl}/api/hue/refresh`, { method: 'POST', headers: { cookie: admin } });
    if (((await res.json()) as { snapshot: NetworkSnapshot }).snapshot.hueScenes?.length === 2) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('The mock bridge was never read');
});

afterAll(async () => {
  await srv?.stop();
  bridge.close();
});

describe('POST /api/hue/scenes/:id/brightness', () => {
  it('is closed to guests and checks the value', async () => {
    commands.length = 0;
    expect((await dim('room', 50, '')).status).toBe(403);
    for (const value of [0, 101, '50', null]) expect((await dim('room', value)).status).toBe(400);
    expect((await dim('unknown', 50)).status).toBe(404);
    expect(commands).toEqual([]);
  });

  it('dims a room scene with a single group command', async () => {
    commands.length = 0;
    const res = await dim('room', 50);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { count: number; snapshot: NetworkSnapshot };
    expect(body.count).toBe(3);
    expect(commands).toEqual([{ path: '/groups/7/action', body: { on: true, bri: 127 } }]);
    expect(body.snapshot.smartHome.filter((e) => e.domain === 'light').map((e) => [e.state, e.numericValue])).toEqual([
      ['on', 50],
      ['on', 50],
      ['on', 50],
    ]);
  });

  it('addresses the lamps of a scene without a group one by one', async () => {
    commands.length = 0;
    const res = await dim('pair', 100);
    expect(res.status).toBe(200);
    expect(commands.map((c) => c.path).sort()).toEqual(['/lights/1/state', '/lights/2/state']);
  });
});
