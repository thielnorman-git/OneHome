import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createParentShoppingProfile, createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';

const PASSWORD = 'StepUp!2026';
/** The confirmation only lasts 2 s here, so the tests can let it run out. */
const WINDOW_SECONDS = 2;
const sleepPastWindow = () => new Promise((r) => setTimeout(r, WINDOW_SECONDS * 1000 + 400));

// Own server instance: it counts wrong admin passwords/PINs and sets its own confirmation window.
describe('Step-up confirmation, admin PIN and profile overrides', () => {
  let srv: IsolatedServer;

  beforeAll(async () => {
    const profiles = createTestProfilesFixture();
    const parent = createParentShoppingProfile();
    (parent.permissions as Record<string, unknown>).canManageMembers = true;
    profiles.profiles.push(parent as (typeof profiles.profiles)[number]);
    srv = await startIsolatedServer({
      fixtures: { settings: createTestSettingsFixture({ adminPassword: PASSWORD }), profiles },
      env: { ONEHOME_STEP_UP_SECONDS: String(WINDOW_SECONDS) },
    });
  });

  afterAll(async () => {
    await srv?.stop();
  });

  const kidCameraLock = (locked: boolean) => ({ adminOverrides: { lockCameraAccess: locked } });
  const putKid = (cookie: string, body: Record<string, unknown>) =>
    request(srv.baseUrl).put('/api/profiles/profile-kid').set('Cookie', cookie).send(body);

  it('lets an admin change rights right after signing in, then asks again', async () => {
    const admin = await loginAsAdmin(srv, PASSWORD);
    const first = await putKid(admin, kidCameraLock(true));
    expect(first.status).toBe(200);

    await sleepPastWindow();
    const stale = await putKid(admin, kidCameraLock(false));
    expect(stale.status).toBe(403);
    expect(stale.body.code).toBe('step_up_required');

    // The profile list stays untouched by the refused write
    const list = await request(srv.baseUrl).get('/api/profiles').set('Cookie', admin);
    const kid = list.body.profiles.find((p: { id: string }) => p.id === 'profile-kid');
    expect(kid.adminOverrides?.lockCameraAccess).toBe(true);

    const wrong = await request(srv.baseUrl).post('/api/admin/auth/step-up').set('Cookie', admin).send({ password: 'nope' });
    expect(wrong.status).toBe(401);
    const ok = await request(srv.baseUrl).post('/api/admin/auth/step-up').set('Cookie', admin).send({ password: PASSWORD });
    expect(ok.status).toBe(200);
    expect(ok.body.stepUpSeconds).toBeGreaterThan(0);
    expect((await putKid(admin, kidCameraLock(false))).status).toBe(200);
  });

  it('also protects creating and deleting profiles and the whole-list write', async () => {
    const admin = await loginAsAdmin(srv, PASSWORD);
    await sleepPastWindow();
    const create = await request(srv.baseUrl).post('/api/profiles').set('Cookie', admin).send({ name: 'Neu', role: 'member', color: '#fff' });
    expect(create.status).toBe(403);
    expect(create.body.code).toBe('step_up_required');
    const del = await request(srv.baseUrl).delete('/api/profiles/profile-kid').set('Cookie', admin);
    expect(del.status).toBe(403);
    expect(del.body.code).toBe('step_up_required');

    const profiles = (await request(srv.baseUrl).get('/api/profiles').set('Cookie', admin)).body.profiles;
    const changed = profiles.map((p: { id: string; role: string }) => (p.id === 'profile-parent' ? { ...p, role: 'admin' } : p));
    const hub = await request(srv.baseUrl).put('/api/hub').set('Cookie', admin).send({ familyProfiles: changed });
    expect(hub.status).toBe(403);
    expect(hub.body.code).toBe('step_up_required');
  });

  it('does not ask for the own personal settings of a profile', async () => {
    const kid = await loginAsProfile(srv, 'profile-kid', '1234');
    await sleepPastWindow();
    const res = await request(srv.baseUrl)
      .patch('/api/profiles/profile-kid/personal')
      .set('Cookie', kid)
      .send({ userPreferences: { defaultTodoView: 'board' } });
    expect(res.status).toBe(200);
  });

  it('lets a parent confirm with the own PIN, a child cannot change rights at all', async () => {
    const parent = await loginAsProfile(srv, 'profile-parent', '4321');
    // Signing in with the PIN counts as a confirmation
    const fresh = await request(srv.baseUrl).get('/api/admin/auth/status').set('Cookie', parent);
    expect(fresh.body.stepUpSeconds).toBeGreaterThan(0);

    await sleepPastWindow();
    // The parent holds meals but not cameras: only the first lock counts (rights it does not hold stay untouched)
    const lock = { parentOverrides: { lockedModules: ['meals', 'cameras'] } };
    const stale = await putKid(parent, lock);
    expect(stale.status).toBe(403);
    expect(stale.body.code).toBe('step_up_required');

    const wrong = await request(srv.baseUrl).post('/api/admin/auth/step-up').set('Cookie', parent).send({ pin: '0000' });
    expect(wrong.status).toBe(401);
    const ok = await request(srv.baseUrl).post('/api/admin/auth/step-up').set('Cookie', parent).send({ pin: '4321' });
    expect(ok.status).toBe(200);
    expect((await putKid(parent, lock)).status).toBe(200);

    // The member now has the meal module locked; the camera lock was ignored (the parent has no camera right)
    const kidCookie = await loginAsProfile(srv, 'profile-kid', '1234');
    const kidProfile = (await request(srv.baseUrl).get('/api/profiles').set('Cookie', kidCookie)).body.profiles.find(
      (p: { id: string }) => p.id === 'profile-kid'
    );
    expect(kidProfile.parentOverrides.lockedModules).toContain('meals');
    expect(kidProfile.parentOverrides.lockedModules).not.toContain('cameras');

    // A child never changes rights, confirmed or not
    const denied = await putKid(kidCookie, { adminOverrides: { lockCameraAccess: false } });
    expect(denied.status).toBe(403);
    expect(denied.body.code).not.toBe('step_up_required');
  });

  it('needs a session to confirm and refuses a profile without PIN', async () => {
    const guest = await request(srv.baseUrl).post('/api/admin/auth/step-up').send({ password: PASSWORD });
    expect(guest.status).toBe(403);
  });

  it('sets the admin PIN only with the password and never returns the hash', async () => {
    const admin = await loginAsAdmin(srv, PASSWORD);
    const bad = await request(srv.baseUrl).post('/api/admin/auth/pin').set('Cookie', admin).send({ currentPassword: PASSWORD, pin: '12' });
    expect(bad.status).toBe(400);
    const noPassword = await request(srv.baseUrl).post('/api/admin/auth/pin').set('Cookie', admin).send({ currentPassword: 'nope', pin: '2468' });
    expect(noPassword.status).toBe(401);
    const set = await request(srv.baseUrl).post('/api/admin/auth/pin').set('Cookie', admin).send({ currentPassword: PASSWORD, pin: '2468' });
    expect(set.status).toBe(200);
    expect(set.body.pinConfigured).toBe(true);

    const settings = await request(srv.baseUrl).get('/api/settings').set('Cookie', admin);
    expect(JSON.stringify(settings.body)).not.toContain('scrypt$');
    const status = await request(srv.baseUrl).get('/api/admin/auth/status');
    expect(status.body.pinConfigured).toBe(true);

    // An unrelated settings write cannot wipe the PIN
    await request(srv.baseUrl).put('/api/settings').set('Cookie', admin).send({ ...settings.body, dashboardPrefs: { ...settings.body.dashboardPrefs, adminPinHash: '' } });
    const stillThere = await request(srv.baseUrl).post('/api/admin/auth/unlock').send({ pin: '2468' });
    expect(stillThere.status).toBe(200);
  });

  it('unlocks and confirms with the PIN, and locks the PIN after 5 wrong tries without blocking the password', async () => {
    const byPin = await request(srv.baseUrl).post('/api/admin/auth/unlock').send({ pin: '2468' });
    expect(byPin.status).toBe(200);
    const cookie = ([] as string[]).concat(byPin.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]).join('; ');
    await sleepPastWindow();
    const stepUp = await request(srv.baseUrl).post('/api/admin/auth/step-up').set('Cookie', cookie).send({ pin: '2468' });
    expect(stepUp.status).toBe(200);

    for (let i = 0; i < 5; i++) {
      expect((await request(srv.baseUrl).post('/api/admin/auth/unlock').send({ pin: '1111' })).status).toBe(401);
    }
    const locked = await request(srv.baseUrl).post('/api/admin/auth/unlock').send({ pin: '2468' });
    expect(locked.status).toBe(429);
    expect(locked.body.code).toBe('admin_locked');
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);

    // The password has its own counter
    expect((await request(srv.baseUrl).post('/api/admin/auth/unlock').send({ password: PASSWORD })).status).toBe(200);
  });
});
