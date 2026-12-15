import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { NetworkSnapshot } from '../../shared/types.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import { loginAsAdmin, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';

const PASSWORD = 'HueColor!2026';
const commands: Array<{ path: string; body: Record<string, unknown> }> = [];

/** Local stand-in for the bridge: a colour lamp (gamut B), a tunable white lamp, a dimmer, a lamp without room. */
const bridge = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json');
    const path = (req.url ?? '').replace('/api/test', '');
    if (req.method === 'PUT') {
      commands.push({ path, body: JSON.parse(raw) as Record<string, unknown> });
      res.end('[{"success":{}}]');
      return;
    }
    const data: Record<string, unknown> = {
      '/lights': {
        '1': {
          name: 'Deckenlampe',
          type: 'Extended color light',
          state: { on: true, bri: 200, xy: [0.4, 0.4], ct: 370, effect: 'none', colormode: 'xy', reachable: true },
          capabilities: { control: { colorgamuttype: 'B', ct: { min: 153, max: 454 } } },
        },
        '2': {
          name: 'Nachttisch',
          type: 'Color temperature light',
          state: { on: false, bri: 100, ct: 300, reachable: true },
          capabilities: { control: { ct: { min: 222, max: 454 } } },
        },
        '3': { name: 'Spielecke', type: 'Dimmable light', state: { on: false, bri: 100, reachable: true } },
        '4': { name: 'Gartenlampe', type: 'Dimmable light', state: { on: false, bri: 100, reachable: true } },
      },
      '/groups': {
        '7': { name: 'Kinderzimmer Max & Ben', type: 'Room', lights: ['1', '2'] },
        '8': { name: 'Spielzimmer', type: 'Room', lights: ['3'] },
      },
      '/scenes': {},
    };
    res.end(JSON.stringify(data[path] ?? {}));
  });
});

let srv: IsolatedServer;
let admin: string;

const post = (path: string, body: unknown, cookie = admin) =>
  fetch(`${srv.baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie },
    body: JSON.stringify(body),
  });
const action = (id: string, body: unknown) => post(`/api/smarthome/${id}/action`, body);
const roomLights = (room: string, body: unknown) =>
  post(`/api/smarthome/room/${encodeURIComponent(room)}/lights`, body);

beforeAll(async () => {
  await new Promise<void>((resolve) => bridge.listen(0, '127.0.0.1', resolve));
  const settings = createTestSettingsFixture({ adminPassword: PASSWORD });
  settings.hue = { enabled: true, bridgeIp: `127.0.0.1:${(bridge.address() as AddressInfo).port}`, apiKey: 'test' };
  // Admin center: Spielzimmer belongs to the Max & Ben room; the lamp without a room is placed there too
  settings.dashboardPrefs = { ...settings.dashboardPrefs, roomNameAliases: { Spielzimmer: 'Kinderzimmer Max Ben' } };
  settings.roomlessDeviceRooms = { 'hue-4': 'Spielzimmer' };
  srv = await startIsolatedServer({ fixtures: { settings, profiles: createTestProfilesFixture() } });
  admin = await loginAsAdmin(srv, PASSWORD);
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const res = await fetch(`${srv.baseUrl}/api/hue/refresh`, { method: 'POST', headers: { cookie: admin } });
    if (((await res.json()) as { snapshot: NetworkSnapshot }).snapshot.smartHome.filter((e) => e.source === 'hue').length === 4) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('The mock bridge was never read');
});

afterAll(async () => {
  await srv?.stop();
  bridge.close();
});

describe('Hue capabilities in the snapshot', () => {
  it('reports colour, colour temperature range and effect per lamp', async () => {
    const res = await fetch(`${srv.baseUrl}/api/snapshot`, { headers: { cookie: admin } });
    const lights = ((await res.json()) as NetworkSnapshot).smartHome.filter((e) => e.source === 'hue');
    const byName = Object.fromEntries(lights.map((e) => [e.name, e.attributes]));
    expect(byName.Deckenlampe).toMatchObject({
      supportsColor: true,
      supportsColorTemp: true,
      supportsEffect: true,
      gamut: 'B',
      minMirek: 153,
      maxMirek: 454,
      colorTempMirek: 370,
      colorTempK: 2703,
      effect: 'none',
    });
    expect(String(byName.Deckenlampe.capabilities)).toBe('Dimming,Color,ColorTemp,Effect');
    expect(String(byName.Deckenlampe.colorHex)).toMatch(/^#[0-9a-f]{6}$/);
    expect(byName.Nachttisch).toMatchObject({ supportsColor: false, supportsColorTemp: true, minMirek: 222, maxMirek: 454 });
    expect(byName.Spielecke).toMatchObject({ supportsColor: false, supportsColorTemp: false });
  });
});

describe('Hue colour control', () => {
  it('sends a colour as xy inside the lamp gamut', async () => {
    commands.length = 0;
    const res = await action('hue-1', { action: 'set_color', hexColor: '#ff0000' });
    expect(res.status).toBe(200);
    expect(commands).toHaveLength(1);
    expect(commands[0].path).toBe('/lights/1/state');
    const { on, xy } = commands[0].body as { on: boolean; xy: [number, number] };
    expect(on).toBe(true);
    // Pure red lies outside gamut B and is pulled to its red corner (0.675 / 0.322)
    expect(xy[0]).toBeLessThanOrEqual(0.6751);
    expect(xy[1]).toBeGreaterThanOrEqual(0.3);
  });

  it('sends Kelvin and mirek inside the range of the lamp', async () => {
    commands.length = 0;
    await action('hue-1', { action: 'set_color_temp', colorTempK: 2700 });
    await action('hue-1', { action: 'set_color_temp', colorTempMirek: 200 });
    await action('hue-2', { action: 'set_color_temp', colorTempK: 6500 });
    await action('hue-2', { action: 'set_color_temp', colorTempK: 2000 });
    expect(commands.map((c) => [c.path, c.body.ct])).toEqual([
      ['/lights/1/state', 370],
      ['/lights/1/state', 200],
      ['/lights/2/state', 222], // 6500 K = 154 mirek, below the lamp's minimum
      ['/lights/2/state', 454], // 2000 K = 500 mirek, above the lamp's maximum
    ]);
  });

  it('sends effects and refuses unknown ones', async () => {
    commands.length = 0;
    expect((await action('hue-1', { action: 'set_effect', effect: 'colorloop' })).status).toBe(200);
    expect(commands[0].body).toEqual({ on: true, effect: 'colorloop' });
    commands.length = 0;
    expect((await action('hue-1', { action: 'set_effect', effect: 'strobe' })).status).toBe(400);
    expect(commands).toEqual([]);
  });

  it('keeps colour and colour temperature in the snapshot after the command', async () => {
    const res = await action('hue-1', { action: 'set_color', hexColor: '#22d3ee' });
    const light = ((await res.json()) as { snapshot: NetworkSnapshot }).snapshot.smartHome.find((e) => e.id === 'hue-1');
    expect(light?.attributes.hexColor).toBe('#22d3ee');
  });
});

describe('POST /api/smarthome/room/:room/lights with admin room settings', () => {
  it('reaches every lamp of an aliased room, whichever spelling is asked for', async () => {
    for (const room of ['Kinderzimmer Max Ben', 'Kinderzimmer Max & Ben']) {
      commands.length = 0;
      const res = await roomLights(room, { state: 'on' });
      expect(res.status).toBe(200);
      // Lamps 1 and 2 are in the room, 3 through the alias Spielzimmer, 4 through the roomless assignment
      expect(((await res.json()) as { count: number }).count).toBe(4);
      expect(commands.map((c) => c.path).sort()).toEqual(['/lights/1/state', '/lights/2/state', '/lights/3/state', '/lights/4/state']);
    }
  });

  it('does not touch other rooms', async () => {
    commands.length = 0;
    const res = await roomLights('Wohnzimmer', { state: 'off' });
    expect(((await res.json()) as { count: number }).count).toBe(0);
    expect(commands).toEqual([]);
  });
});
