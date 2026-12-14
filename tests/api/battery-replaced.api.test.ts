import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { batteryPercent } from '../../shared/battery.js';
import type { NetworkSnapshot } from '../../shared/types.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import { loginAsAdmin, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';

const PASSWORD = 'Battery!2026';
let level = 5;
let lampCount = 1;

/** Local stand-in for the bridge with one battery powered button. */
const bridge = http.createServer((req, res) => {
  const path = (req.url ?? '').replace('/api/test', '');
  const data: Record<string, unknown> = {
    '/lights': Object.fromEntries(
      Array.from({ length: lampCount }, (_, i) => [String(i + 1), { name: `Lamp ${i + 1}`, state: { on: false } }])
    ),
    '/sensors': {
      '4': { name: 'SmartButton Flo', type: 'ZLLSwitch', uniqueid: '00:17:88:aa-01-fc00', config: { battery: level } },
    },
  };
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(data[path] ?? {}));
});

let srv: IsolatedServer;
let admin: string;

async function read(): Promise<NetworkSnapshot> {
  const res = await fetch(`${srv.baseUrl}/api/hue/refresh`, { method: 'POST', headers: { cookie: admin } });
  return ((await res.json()) as { snapshot: NetworkSnapshot }).snapshot;
}
const buttonOf = (snapshot: NetworkSnapshot) => snapshot.smartHome.find((e) => e.name === 'SmartButton Flo');

/** A new lamp makes the server read the whole bridge again, sensors included. */
async function reread() {
  lampCount += 1;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const snapshot = await read();
    if (snapshot.smartHome.filter((e) => e.domain === 'light').length === lampCount) return buttonOf(snapshot)!;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('The mock bridge was not read again');
}

const mark = (method: 'POST' | 'DELETE', id: string, cookie = admin) =>
  fetch(`${srv.baseUrl}/api/smarthome/${id}/battery-replaced`, { method, headers: { cookie } });

beforeAll(async () => {
  await new Promise<void>((resolve) => bridge.listen(0, '127.0.0.1', resolve));
  const settings = createTestSettingsFixture({ adminPassword: PASSWORD });
  settings.hue = { enabled: true, bridgeIp: `127.0.0.1:${(bridge.address() as AddressInfo).port}`, apiKey: 'test' };
  srv = await startIsolatedServer({ fixtures: { settings, profiles: createTestProfilesFixture() } });
  admin = await loginAsAdmin(srv, PASSWORD);
  await reread();
});

afterAll(async () => {
  await srv?.stop();
  bridge.close();
});

describe('POST /api/smarthome/:id/battery-replaced', () => {
  it('is closed to guests and needs a device with a battery', async () => {
    expect((await mark('POST', 'hue-sensor-4', '')).status).toBe(403);
    expect((await mark('DELETE', 'hue-sensor-4', '')).status).toBe(403);
    expect((await mark('POST', 'nope')).status).toBe(404);
    expect((await mark('POST', 'hue-1')).status).toBe(400);
  });

  it('shows 100 % until the device reports a new value', async () => {
    const res = await mark('POST', 'hue-sensor-4');
    expect(res.status).toBe(200);
    const shown = buttonOf(((await res.json()) as { snapshot: NetworkSnapshot }).snapshot)!;
    expect([shown.state, batteryPercent(shown)]).toEqual(['100%', 100]);
    expect(shown.attributes.batteryReplacedAt).toEqual(expect.any(String));

    // The bridge still sends the old value on the next read
    expect(batteryPercent(await reread())).toBe(100);

    level = 87;
    const updated = await reread();
    expect([updated.state, updated.attributes.batteryReplacedAt]).toEqual(['87%', undefined]);
    // The mark is gone for good: the old value counts again if it ever comes back
    level = 5;
    expect(batteryPercent(await reread())).toBe(5);
  });

  it('can be undone', async () => {
    await mark('POST', 'hue-sensor-4');
    const res = await mark('DELETE', 'hue-sensor-4');
    expect(batteryPercent(buttonOf(((await res.json()) as { snapshot: NetworkSnapshot }).snapshot)!)).toBe(5);
    expect(batteryPercent(await reread())).toBe(5);
  });
});
