import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createFeedbackProfiles } from '../helpers/feedbackFixtures.js';

const PASSWORD = 'RoomsApi!2026';

const light = (id: string, room: string) => ({
  id,
  entityId: `light.${id}`,
  name: id,
  room,
  domain: 'light',
  state: 'off',
  source: 'hue',
  controllable: true,
  attributes: {},
});

describe('Smart Home rooms of child profiles (API)', () => {
  let srv: IsolatedServer;
  let seedDir: string;
  let admin: string;
  let kid: string;
  let parent: string;

  beforeAll(async () => {
    seedDir = mkdtempSync(path.join(tmpdir(), 'onehome-test-seed-'));
    const seed = path.join(seedDir, 'seed.json');
    writeFileSync(
      seed,
      JSON.stringify({
        smartHome: [light('mine', 'Kinderzimmer'), light('other', 'Büro')],
        hueScenes: [
          { id: 'scene-mine', name: 'Lesen', room: 'Kinderzimmer', groupId: '1' },
          { id: 'scene-other', name: 'Arbeit', room: 'Büro', groupId: '2' },
        ],
      })
    );
    const profiles = createFeedbackProfiles();
    for (const p of profiles.profiles as Array<Record<string, any>>) {
      if (p.id === 'profile-kid' || p.id === 'profile-parent') p.permissions = { ...p.permissions, canManageSmartHome: true };
    }
    srv = await startIsolatedServer({
      env: { ONEHOME_SEED_SMARTHOME_FILE: seed },
      fixtures: { settings: createTestSettingsFixture({ adminPassword: PASSWORD }), profiles },
    });
    admin = await loginAsAdmin(srv, PASSWORD);
    kid = await loginAsProfile(srv, 'profile-kid', '1234');
    parent = await loginAsProfile(srv, 'profile-parent', '4321');
  });

  afterAll(async () => {
    await srv?.stop();
    if (seedDir) rmSync(seedDir, { recursive: true, force: true });
  });

  const request = (method: string, url: string, cookie: string, body?: unknown) =>
    fetch(`${srv.baseUrl}${url}`, {
      method,
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const visible = async (cookie: string) => {
    const snap = await (await request('GET', '/api/snapshot', cookie)).json();
    return {
      lights: snap.smartHome.map((e: { id: string }) => e.id).sort(),
      scenes: snap.hueScenes.map((s: { id: string }) => s.id).sort(),
    };
  };
  const assign = async (cookie: string, rooms: string[]) => {
    const list = await (await request('GET', '/api/profiles', admin)).json();
    const child = (list.profiles ?? list).find((p: { id: string }) => p.id === 'profile-kid');
    return request('PUT', '/api/profiles/profile-kid', cookie, {
      permissions: { ...child.permissions, allowedSmartHomeRooms: rooms },
    });
  };

  it('shows and switches nothing while no room is assigned', async () => {
    expect(await visible(kid)).toEqual({ lights: [], scenes: [] });
    expect((await request('POST', '/api/smarthome/mine/toggle', kid)).status).toBe(403);
  });

  it('does not let the child assign rooms itself', async () => {
    expect((await assign(kid, ['Büro'])).status).toBe(403);
  });

  it('lets a parent assign a room and limits the child to it', async () => {
    expect((await assign(parent, ['Kinderzimmer'])).status).toBe(200);
    expect(await visible(kid)).toEqual({ lights: ['mine'], scenes: ['scene-mine'] });

    expect((await request('POST', '/api/smarthome/mine/toggle', kid)).status).toBe(200);
    expect((await request('POST', '/api/smarthome/other/toggle', kid)).status).toBe(403);
    expect((await request('POST', '/api/smarthome/other/action', kid, { action: 'turn_on' })).status).toBe(403);
    expect((await request('POST', '/api/smarthome/light.other/action', kid, { action: 'turn_on' })).status).toBe(403);
    expect((await request('POST', '/api/smarthome/other/battery-replaced', kid)).status).toBe(403);
    expect((await request('POST', `/api/smarthome/room/${encodeURIComponent('Büro')}/lights`, kid, { state: 'on' })).status).toBe(403);
    expect((await request('POST', '/api/hue/scenes/scene-other/activate', kid, {})).status).toBe(403);
    expect((await request('POST', '/api/hue/scenes/scene-other/brightness', kid, { brightness: 50 })).status).toBe(403);
    expect((await request('POST', '/api/hue/scenes/scene-mine/activate', kid, {})).status).toBe(200);
  });

  it('"all lights" only reaches the rooms of the child', async () => {
    const res = await request('POST', '/api/smarthome/room/ALL/lights', kid, { state: 'on' });
    expect((await res.json()).count).toBe(1);
  });

  it('leaves parents and the admin unlimited', async () => {
    for (const cookie of [parent, admin]) {
      expect(await visible(cookie)).toEqual({ lights: ['mine', 'other'], scenes: ['scene-mine', 'scene-other'] });
    }
  });
});
