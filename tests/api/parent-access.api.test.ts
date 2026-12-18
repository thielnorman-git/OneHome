import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture, createParentShoppingProfile, createTestProfilesFixture, hashTestPin } from '../helpers/fixtures.js';
import { createTestCameraSettings } from '../helpers/mediaFixtures.js';

const PASSWORD = 'ParentAccess!2026';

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

/**
 * Real parent sessions (oh_profile_session cookie): a parent with the smart home right and a camera
 * release sees both; a parent without either sees neither.
 */
describe('parent profiles see smart home and released cameras (API)', () => {
  let srv: IsolatedServer;
  let seedDir: string;
  const cookies: Record<string, string> = {};

  beforeAll(async () => {
    seedDir = mkdtempSync(path.join(tmpdir(), 'onehome-test-seed-'));
    const seed = path.join(seedDir, 'seed.json');
    writeFileSync(
      seed,
      JSON.stringify({ smartHome: [light('wohnzimmer', 'Wohnzimmer'), light('buero', 'BÃ¼ro')], hueScenes: [] })
    );
    const profiles = createTestProfilesFixture();
    const rich = {
      ...createParentShoppingProfile(),
      id: 'profile-rich',
      name: 'Rita Eltern',
      pinHash: hashTestPin('1111'),
    };
    (rich.permissions as Record<string, unknown>).canManageSmartHome = true;
    (rich.permissions as Record<string, unknown>).canViewCameras = true;
    const poor = { ...createParentShoppingProfile(), id: 'profile-poor', name: 'Paul Eltern', pinHash: hashTestPin('2222') };
    (poor.permissions as Record<string, unknown>).canManageSmartHome = false;
    const selected = { ...createParentShoppingProfile(), id: 'profile-parent', pinHash: hashTestPin('4321') };
    profiles.profiles.push(rich as never, poor as never, selected as never);
    srv = await startIsolatedServer({
      env: { ONEHOME_SEED_SMARTHOME_FILE: seed },
      fixtures: {
        settings: { ...createTestSettingsFixture({ adminPassword: PASSWORD }), cameras: createTestCameraSettings() },
        profiles,
      },
    });
    cookies.rich = await loginAsProfile(srv, 'profile-rich', '1111');
    cookies.poor = await loginAsProfile(srv, 'profile-poor', '2222');
    await loginAsAdmin(srv, PASSWORD);
  });

  afterAll(async () => {
    await srv?.stop();
    if (seedDir) rmSync(seedDir, { recursive: true, force: true });
  });

  const get = async (url: string, cookie: string) => {
    const res = await fetch(`${srv.baseUrl}${url}`, { headers: { Cookie: cookie } });
    return { status: res.status, body: await res.json().catch(() => null) };
  };

  it('parent with the right: snapshot has the lights, camera list has the released cameras', async () => {
    const snap = await get('/api/snapshot', cookies.rich);
    expect(snap.body.smartHome.map((e: { id: string }) => e.id).sort()).toEqual(['buero', 'wohnzimmer']);

    const cams = await get('/api/cameras', cookies.rich);
    const ids = (cams.body.cameras ?? cams.body).map((c: { config: { id: string } }) => c.config.id).sort();
    expect(ids).toEqual(['cam-family']);

    const settings = await get('/api/settings', cookies.rich);
    expect((settings.body.cameras?.cameras ?? []).map((c: { id: string }) => c.id)).toContain('cam-family');
  });

  it('parent without the right: no lights, no cameras', async () => {
    const snap = await get('/api/snapshot', cookies.poor);
    expect(snap.body.smartHome).toEqual([]);
    const cams = await get('/api/cameras', cookies.poor);
    expect((cams.body.cameras ?? cams.body ?? []).length ?? 0).toBe(0);
  });
});
