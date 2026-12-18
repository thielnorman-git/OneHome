import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import {
  createParentShoppingProfile,
  createTestProfilesFixture,
  createTestSettingsFixture,
  hashTestPin,
} from '../helpers/fixtures.js';

const PASSWORD = 'Delegation!2026';

/**
 * Delegation is a strict subset: a parent hands a child only rights, rooms and cameras it holds
 * itself. Paula has no camera and no smart home; Pia has both.
 */
describe('parents delegate only what they hold themselves', () => {
  let srv: IsolatedServer;

  beforeAll(async () => {
    const profiles = createTestProfilesFixture();
    const paula = createParentShoppingProfile();
    (paula.permissions as Record<string, unknown>).canManageMembers = true;
    (paula.permissions as Record<string, unknown>).canManageSmartHome = false;
    const pia = {
      ...createParentShoppingProfile(),
      id: 'profile-pia',
      name: 'Pia Eltern',
      pinHash: hashTestPin('8765'),
    };
    (pia.permissions as Record<string, unknown>).canManageMembers = true;
    (pia.permissions as Record<string, unknown>).canViewCameras = true;
    (pia.permissions as Record<string, unknown>).canManageSmartHome = true;
    profiles.profiles.push(paula as never, pia as never);
    // Lina is locked out of cameras by the admin
    const kid = profiles.profiles.find((p) => p.id === 'profile-kid') as Record<string, any>;
    kid.adminOverrides = {};
    srv = await startIsolatedServer({
      fixtures: { settings: createTestSettingsFixture({ adminPassword: PASSWORD }), profiles },
    });
  });

  afterAll(async () => {
    await srv?.stop();
  });

  const kidNow = async (cookie: string) => {
    const list = await request(srv.baseUrl).get('/api/profiles').set('Cookie', cookie);
    return list.body.profiles.find((p: { id: string }) => p.id === 'profile-kid');
  };
  const putKid = (cookie: string, permissions: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    request(srv.baseUrl).put('/api/profiles/profile-kid').set('Cookie', cookie).send({ permissions, ...extra });
  const kidPerms = async (cookie: string) => ({ ...(await kidNow(cookie)).permissions });

  it('refuses a parent without camera right who tries to release a camera to a child', async () => {
    const paula = await loginAsProfile(srv, 'profile-parent', '4321');
    const base = await kidPerms(paula);

    const grant = await putKid(paula, { ...base, canViewCameras: true });
    expect(grant.status).toBe(403);
    expect(grant.body.code).toBe('delegation_exceeds_rights');
    expect(grant.body.violations).toContain('canViewCameras');

    const list = await putKid(paula, { ...base, allowedCameraIds: ['cam-1'] });
    expect(list.status).toBe(403);
    expect(list.body.violations).toContain('allowedCameraIds');

    expect((await kidNow(paula)).permissions.canViewCameras).not.toBe(true);
    expect((await kidNow(paula)).permissions.allowedCameraIds ?? []).toEqual([]);
  });

  it('refuses smart home, rooms and enforced modules the parent does not have', async () => {
    const paula = await loginAsProfile(srv, 'profile-parent', '4321');
    const base = await kidPerms(paula);

    const home = await putKid(paula, { ...base, canManageSmartHome: true });
    expect(home.status).toBe(403);
    expect(home.body.violations).toContain('canManageSmartHome');

    const rooms = await putKid(paula, { ...base, allowedSmartHomeRooms: ['Kinderzimmer'] });
    expect(rooms.status).toBe(403);
    expect(rooms.body.violations).toContain('allowedSmartHomeRooms');

    const enforced = await putKid(paula, base, { parentOverrides: { enforcedModules: ['cameras'] } });
    expect(enforced.status).toBe(403);
    expect(enforced.body.violations).toContain('enforcedModules:cameras');

    const after = await kidNow(paula);
    expect(after.permissions.canManageSmartHome).not.toBe(true);
    expect(after.permissions.allowedSmartHomeRooms ?? []).toEqual([]);
  });

  it('still lets the same parent change what it holds, unchanged rights are no violation', async () => {
    const paula = await loginAsProfile(srv, 'profile-parent', '4321');
    const base = await kidPerms(paula);
    const ok = await putKid(paula, { ...base, canEditMeals: true });
    expect(ok.status).toBe(200);
    expect((await kidNow(paula)).permissions.canEditMeals).toBe(true);
  });

  it('lets a parent with the camera and smart home right hand them on', async () => {
    const pia = await loginAsProfile(srv, 'profile-pia', '8765');
    const base = await kidPerms(pia);
    const res = await putKid(pia, { ...base, canManageSmartHome: true, allowedSmartHomeRooms: ['Kinderzimmer'], canViewCameras: true });
    expect(res.status).toBe(200);
    const kid = await kidNow(pia);
    expect(kid.permissions.canViewCameras).toBe(true);
    expect(kid.permissions.canManageSmartHome).toBe(true);
    expect(kid.permissions.allowedSmartHomeRooms).toEqual(['Kinderzimmer']);
  });

  it('keeps the hard admin lock above delegation', async () => {
    const admin = await loginAsAdminCookie();
    // The admin locks cameras for Lina (and withdraws the right)
    const kid = await kidNow(admin);
    const lock = await request(srv.baseUrl)
      .put('/api/profiles/profile-kid')
      .set('Cookie', admin)
      .send({
        permissions: { ...kid.permissions, canViewCameras: false },
        adminOverrides: { lockCameraAccess: true, lockedModules: ['cameras'] },
      });
    expect(lock.status).toBe(200);

    const pia = await loginAsProfile(srv, 'profile-pia', '8765');
    const base = await kidPerms(pia);
    const res = await putKid(pia, { ...base, canViewCameras: true });
    expect(res.status).toBe(403);
    expect(res.body.violations).toContain('canViewCameras');
    expect((await kidNow(pia)).permissions.canViewCameras).toBe(false);
  });

  async function loginAsAdminCookie(): Promise<string> {
    const { loginAsAdmin } = await import('../helpers/testServer.js');
    return loginAsAdmin(srv, PASSWORD);
  }
});
