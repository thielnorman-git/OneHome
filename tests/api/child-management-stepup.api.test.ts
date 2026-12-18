import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createParentShoppingProfile, createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';

const PASSWORD = 'ChildMgmt!2026';

// Own server instance: wrong PINs and the step-up window are counted per server.
describe('PIN login, "Kinderprofile verwalten" step-up and admin PIN unlock', () => {
  let srv: IsolatedServer;

  beforeAll(async () => {
    const profiles = createTestProfilesFixture();
    const parent = createParentShoppingProfile();
    (parent.permissions as Record<string, unknown>).canManageMembers = true;
    profiles.profiles.push(parent as (typeof profiles.profiles)[number]);
    srv = await startIsolatedServer({
      fixtures: { settings: createTestSettingsFixture({ adminPassword: PASSWORD }), profiles },
    });
  });

  afterAll(async () => {
    await srv?.stop();
  });

  const post = (path: string, cookie: string, body: object = {}) =>
    request(srv.baseUrl).post(path).set('Cookie', cookie).send(body);
  const renameKid = (cookie: string) =>
    request(srv.baseUrl).put('/api/profiles/profile-kid').set('Cookie', cookie).send({ displayName: 'Lina K.' });

  it('signs in with the correct 4-digit PIN and rejects a wrong one', async () => {
    const wrong = await request(srv.baseUrl).post('/api/session/profile').send({ profileId: 'profile-kid', pin: '9999' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.code).toBe('pin_invalid');
    const missing = await request(srv.baseUrl).post('/api/session/profile').send({ profileId: 'profile-kid' });
    expect(missing.status).toBe(401);
    expect(missing.body.code).toBe('pin_required');
    // verify-pin (the PIN pad's first check) agrees with the sign-in
    const verifyOk = await request(srv.baseUrl).post('/api/profiles/profile-kid/verify-pin').send({ pin: '1234' });
    expect(verifyOk.body.ok).toBe(true);
    const cookie = await loginAsProfile(srv, 'profile-kid', '1234');
    const who = await request(srv.baseUrl).get('/api/session/profile').set('Cookie', cookie);
    expect(who.body.profileId).toBe('profile-kid');
  });

  it('asks a parent for the PIN again before changing a child, even right after signing in', async () => {
    const parent = await loginAsProfile(srv, 'profile-parent', '4321');
    // Opening "Kinderprofile verwalten" drops the confirmation first
    expect((await post('/api/admin/auth/step-up/reset', parent)).status).toBe(200);

    const refused = await renameKid(parent);
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('step_up_required');

    const wrong = await post('/api/admin/auth/step-up', parent, { pin: '0000' });
    expect(wrong.status).toBe(401);
    expect((await renameKid(parent)).status).toBe(403); // a wrong PIN confirms nothing

    expect((await post('/api/admin/auth/step-up', parent, { pin: '4321' })).status).toBe(200);
    expect((await renameKid(parent)).status).toBe(200);

    // Leaving the management drops it again
    await post('/api/admin/auth/step-up/reset', parent);
    expect((await renameKid(parent)).body.code).toBe('step_up_required');
  });

  it('keeps "Mein Profil" open without a new PIN, but changing the own PIN needs the old one', async () => {
    const kid = await loginAsProfile(srv, 'profile-kid', '1234');
    await post('/api/admin/auth/step-up/reset', kid);
    const personal = await request(srv.baseUrl)
      .patch('/api/profiles/profile-kid/personal')
      .set('Cookie', kid)
      .send({ userPreferences: { defaultTodoView: 'board' } });
    expect(personal.status).toBe(200);

    const noOld = await post('/api/profiles/profile-kid/pin', kid, { newPin: '5678' });
    expect(noOld.status).toBe(403);
    expect(noOld.body.code).toBe('current_pin_required');
    const badOld = await post('/api/profiles/profile-kid/pin', kid, { currentPin: '0000', newPin: '5678' });
    expect(badOld.body.code).toBe('current_pin_invalid');
  });

  it('unlocks the admin area with the 4-digit admin PIN and refuses a wrong one', async () => {
    const admin = await loginAsAdmin(srv, PASSWORD);
    const set = await post('/api/admin/auth/pin', admin, { currentPassword: PASSWORD, pin: '2468' });
    expect(set.status).toBe(200);
    // The dialog decides on this flag whether to offer the PIN pad
    const status = await request(srv.baseUrl).get('/api/admin/auth/status');
    expect(status.body.pinConfigured).toBe(true);

    const wrong = await request(srv.baseUrl).post('/api/admin/auth/unlock').send({ pin: '1357' });
    expect(wrong.status).toBe(401);
    const ok = await request(srv.baseUrl).post('/api/admin/auth/unlock').send({ pin: '2468' });
    expect(ok.status).toBe(200);
    expect(ok.body.ok).toBe(true);
  });
});
