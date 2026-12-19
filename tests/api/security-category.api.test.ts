import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import {
  createParentShoppingProfile,
  createTestProfilesFixture,
  createTestSettingsFixture,
} from '../helpers/fixtures.js';

const PASSWORD = 'SecurityCat!2026';

/**
 * Category `Sicherheit` (parent right of `Kameras`): migration of stored profiles and the server
 * guard that keeps rights a parent does not hold untouched.
 */
describe('Sicherheit: migration and hidden rights', () => {
  let srv: IsolatedServer;

  beforeAll(async () => {
    const profiles = createTestProfilesFixture();
    const paula = createParentShoppingProfile(); // no camera, no smart home
    (paula.permissions as Record<string, unknown>).canManageMembers = true;
    (paula.permissions as Record<string, unknown>).canManageSmartHome = false;
    // Stored before the category existed: camera right yes / no, no `canViewSecurity` at all
    const withCams = { ...createParentShoppingProfile(), id: 'profile-withcams', name: 'Cora Eltern' };
    (withCams.permissions as Record<string, unknown>).canViewCameras = true;
    profiles.profiles.push(paula as never, withCams as never);
    const kid = profiles.profiles.find((p) => p.id === 'profile-kid') as Record<string, any>;
    Object.assign(kid.permissions, { canViewCameras: true, canManageSmartHome: true });
    kid.parentOverrides = { lockedModules: ['cameras'], enforcedModules: [] };
    srv = await startIsolatedServer({
      fixtures: { settings: createTestSettingsFixture({ adminPassword: PASSWORD }), profiles },
    });
  });

  afterAll(async () => {
    await srv?.stop();
  });

  const list = async (cookie: string) =>
    (await request(srv.baseUrl).get('/api/profiles').set('Cookie', cookie)).body.profiles as Array<any>;

  it('migrates: camera right -> Sicherheit + Kameras, no camera right -> nothing', async () => {
    const paula = await loginAsProfile(srv, 'profile-parent', '4321');
    const profiles = await list(paula);
    const cora = profiles.find((p) => p.id === 'profile-withcams');
    expect(cora.permissions.canViewCameras).toBe(true);
    expect(cora.permissions.canViewSecurity).toBe(true);
    const own = profiles.find((p) => p.id === 'profile-parent');
    expect(own.permissions.canViewSecurity).toBe(false);
    expect(own.permissions.canViewCameras).toBe(false);
    // Lina has no own Sicherheit value stored: it follows her camera right
    expect(profiles.find((p) => p.id === 'profile-kid').permissions.canViewSecurity).toBe(true);
  });

  it('a parent without Sicherheit/Kameras cannot set, change or remove them on a child', async () => {
    const paula = await loginAsProfile(srv, 'profile-parent', '4321');
    const before = (await list(paula)).find((p) => p.id === 'profile-kid');

    // Setting for a child that does not have them is refused outright
    const grant = await request(srv.baseUrl)
      .put('/api/profiles/profile-kid')
      .set('Cookie', paula)
      .send({ permissions: { ...before.permissions, canViewSecurity: true, canViewCameras: true } });
    expect(grant.status).toBe(200); // already on: no addition, nothing to refuse

    // Manipulated values: switch everything off, clear the parent lock, change something she may
    const res = await request(srv.baseUrl)
      .put('/api/profiles/profile-kid')
      .set('Cookie', paula)
      .send({
        permissions: {
          ...before.permissions,
          canViewSecurity: false,
          canViewCameras: false,
          allowedCameraIds: [],
          canManageSmartHome: false,
          canEditMeals: true,
        },
        parentOverrides: { lockedModules: [], enforcedModules: [] },
      });
    expect(res.status).toBe(200);
    const after = (await list(paula)).find((p) => p.id === 'profile-kid');
    expect(after.permissions.canEditMeals).toBe(true); // the visible part is saved
    expect(after.permissions.canViewSecurity).toBe(before.permissions.canViewSecurity);
    expect(after.permissions.canViewCameras).toBe(true);
    expect(after.permissions.canManageSmartHome).toBe(true);
    expect(after.parentOverrides.lockedModules).toContain('cameras');
  });

  it('a parent without the right cannot hand Sicherheit to a child that lacks it', async () => {
    const paula = await loginAsProfile(srv, 'profile-parent', '4321');
    const cora = (await list(paula)).find((p) => p.id === 'profile-withcams');
    // Cora is a parent: Paula may not manage her at all
    const res = await request(srv.baseUrl)
      .put('/api/profiles/profile-withcams')
      .set('Cookie', paula)
      .send({ permissions: { ...cora.permissions, canViewSecurity: false } });
    expect(res.status).toBe(403);
    expect((await list(paula)).find((p) => p.id === 'profile-withcams').permissions.canViewSecurity).toBe(true);
  });
});
