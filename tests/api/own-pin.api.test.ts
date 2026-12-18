import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { resolveEffectiveProfileModules } from '../../shared/profilePermissions.js';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import {
  createParentShoppingProfile,
  createTestProfilesFixture,
  createTestSettingsFixture,
  hashTestPin,
} from '../helpers/fixtures.js';

const PASSWORD = 'StrongPassword!2026';
const OPEN = 'profile-open'; // parent without PIN, locked by the admin
const OPEN_KID = 'profile-open-kid'; // child without PIN
const WITH_PIN = 'profile-with-pin'; // PIN 4321
const OTHER = 'profile-other'; // PIN 5555

type P = ReturnType<typeof createParentShoppingProfile>;

describe('Own PIN: first PIN freely, later changes with the current PIN', () => {
  let srv: IsolatedServer;

  beforeAll(async () => {
    const profiles = createTestProfilesFixture();
    const base = createParentShoppingProfile();
    const { pinHash: _pin, ...noPin } = base;
    const open = {
      ...noPin,
      id: OPEN,
      name: 'Otto Offen',
      permissions: { ...base.permissions, canManageSmartHome: true, canViewCameras: true },
      adminOverrides: { lockedModules: ['smarthome'], lockCameraAccess: true },
      parentOverrides: { lockedModules: ['meals'] },
    };
    const kid = { ...noPin, id: OPEN_KID, name: 'Kim Offen', role: 'member' };
    profiles.profiles.push(
      open as unknown as P,
      kid as unknown as P,
      { ...base, id: WITH_PIN, name: 'Paula Pin', pinHash: hashTestPin('4321') } as P,
      { ...base, id: OTHER, name: 'Oskar Pin', pinHash: hashTestPin('5555') } as P
    );
    srv = await startIsolatedServer({
      fixtures: { settings: createTestSettingsFixture({ adminPassword: PASSWORD }), profiles },
    });
  });

  afterAll(async () => {
    await srv?.stop();
  });

  const setPin = (id: string, cookie: string | undefined, body: object) => {
    const req = request(srv.baseUrl).post(`/api/profiles/${id}/pin`);
    if (cookie) req.set('Cookie', cookie);
    return req.send(body);
  };
  const profile = async (id: string) =>
    ((await request(srv.baseUrl).get('/api/profiles')).body.profiles as Array<Record<string, any>>).find((p) => p.id === id)!;
  const select = (id: string, pin: string) => request(srv.baseUrl).post('/api/session/profile').send({ profileId: id, pin });

  it('lets a signed-in member (child) without PIN set its first PIN, no step-up, then the login needs it', async () => {
    const cookie = await loginAsProfile(srv, OPEN_KID);
    const res = await setPin(OPEN_KID, cookie, { newPin: '2468' });
    expect(res.status).toBe(200);
    expect((await profile(OPEN_KID)).hasPin).toBe(true);
    expect((await select(OPEN_KID, '0000')).status).toBe(401);
    expect((await select(OPEN_KID, '2468')).status).toBe(200);
  });

  it('refuses guests, other profiles and bad PINs', async () => {
    expect((await setPin(OPEN, undefined, { newPin: '1111' })).status).toBe(403);
    const other = await loginAsProfile(srv, WITH_PIN, '4321');
    expect((await setPin(OPEN, other, { newPin: '1111' })).status).toBe(403);
    const own = await loginAsProfile(srv, OPEN);
    expect((await setPin(OPEN, own, { newPin: '12' })).status).toBe(400);
    expect((await setPin(OPEN, own, { newPin: 'abcd' })).status).toBe(400);
    expect((await profile(OPEN)).hasPin).toBe(false);
  });

  it('refuses the first PIN of a parent/admin profile by the profile itself, 403 first_pin_by_admin', async () => {
    const own = await loginAsProfile(srv, OPEN);
    const res = await setPin(OPEN, own, { newPin: '1357' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('first_pin_by_admin');
    expect((await profile(OPEN)).hasPin).toBe(false);
    const adminProfile = await loginAsProfile(srv, 'profile-admin', '1234').catch(() => undefined);
    if (adminProfile) expect((await setPin(OPEN, adminProfile, { newPin: '1357' })).status).toBe(403);
    expect((await profile(OPEN)).hasPin).toBe(false);
  });

  it('the admin session sets the first PIN of a locked parent: it lifts the PIN rule only, never an admin lock or a delegation limit', async () => {
    const before = await profile(OPEN);
    const admin = await loginAsAdmin(srv, PASSWORD);
    expect((await setPin(OPEN, admin, { newPin: '1357' })).status).toBe(200);
    const after = await profile(OPEN);
    expect(after.hasPin).toBe(true);
    for (const key of ['role', 'permissions', 'adminOverrides', 'parentOverrides']) {
      expect(after[key], key).toEqual(before[key]);
    }
    // With the PIN the parent has parent rights again, but the admin locks still cut smart home and cameras
    const modules = resolveEffectiveProfileModules(after as never, false);
    expect(modules.allowed.smarthome).toBe(false);
    expect(modules.allowed.cameras).toBe(false);
    const signedIn = await loginAsProfile(srv, OPEN, '1357');
    const cams = await request(srv.baseUrl).get('/api/cameras').set('Cookie', signedIn);
    expect(cams.body.cameras ?? []).toEqual([]);
  });

  it('rejects a second set or change without the old PIN, and with a wrong one', async () => {
    const own = await loginAsProfile(srv, WITH_PIN, '4321');
    const missing = await setPin(WITH_PIN, own, { newPin: '9999' });
    expect([401, 403]).toContain(missing.status);
    expect(missing.body.code).toBe('current_pin_required');
    const wrong = await setPin(WITH_PIN, own, { currentPin: '0000', newPin: '9999' });
    expect([401, 403]).toContain(wrong.status);
    expect(wrong.body.code).toBe('current_pin_invalid');
    const removal = await setPin(WITH_PIN, own, { newPin: '' });
    expect([401, 403]).toContain(removal.status);
    expect((await select(WITH_PIN, '4321')).status).toBe(200);
    expect((await select(WITH_PIN, '9999')).status).toBe(401);
  });

  it('changes and removes the PIN with the current one and signs out the other devices', async () => {
    const first = await loginAsProfile(srv, WITH_PIN, '4321');
    const second = await loginAsProfile(srv, WITH_PIN, '4321');
    expect((await setPin(WITH_PIN, first, { currentPin: '4321', newPin: '8642' })).status).toBe(200);
    expect((await select(WITH_PIN, '4321')).status).toBe(401);
    expect((await select(WITH_PIN, '8642')).status).toBe(200);
    expect((await request(srv.baseUrl).get('/api/session/profile').set('Cookie', first)).body.profileId).toBe(WITH_PIN);
    expect((await request(srv.baseUrl).get('/api/session/profile').set('Cookie', second)).body.profileId).toBe('');

    expect((await setPin(WITH_PIN, first, { currentPin: '8642', newPin: '' })).status).toBe(200);
    expect((await profile(WITH_PIN)).hasPin).toBe(false);
  });

  it('counts wrong current PINs towards the lock', async () => {
    const own = await loginAsProfile(srv, OTHER, '5555');
    let last = 0;
    for (let i = 0; i < 6; i++) last = (await setPin(OTHER, own, { currentPin: '0000', newPin: '1212' })).status;
    expect(last).toBe(429);
    expect((await profile(OTHER)).hasPin).toBe(true);
  });

  it('keeps the old routes closed: PATCH personal and PUT cannot change the own PIN', async () => {
    const own = await loginAsProfile(srv, OPEN, '1357');
    const patch = await request(srv.baseUrl).patch(`/api/profiles/${OPEN}/personal`).set('Cookie', own).send({ pin: '0000' });
    expect(patch.status).toBe(400);
    const put = await request(srv.baseUrl).put(`/api/profiles/${OPEN}`).set('Cookie', own).send({ pin: '0000' });
    expect(put.status).toBe(403);
    expect((await select(OPEN, '1357')).status).toBe(200);
  });

  it('lets an admin overwrite or remove any PIN without the old one, with a fresh confirmation', async () => {
    const admin = await loginAsAdmin(srv, PASSWORD);
    expect((await setPin(OTHER, admin, { newPin: '7531' })).status).toBe(200);
    expect((await select(OTHER, '7531')).status).toBe(200);
    expect((await setPin(OTHER, admin, { newPin: '' })).status).toBe(200);
    expect((await profile(OTHER)).hasPin).toBe(false);
    const put = await request(srv.baseUrl).put(`/api/profiles/${OPEN}`).set('Cookie', admin).send({ pin: '2222' });
    expect(put.status).toBe(200);
  });
});
