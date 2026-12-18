import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import {
  createParentShoppingProfile,
  createTestProfilesFixture,
  createTestSettingsFixture,
  hashTestPin,
} from '../helpers/fixtures.js';
import { readStored } from '../helpers/storeReader.js';

const PASSWORD = 'StrongPassword!2026';
const KID = 'profile-kid'; // PIN 1234
const PARENT = 'profile-parent'; // PIN 4321
const OPEN_PARENT = 'profile-open-parent'; // parent without PIN
const LOCKED = 'profile-locked'; // PIN 5555, only used to provoke the lock

type Claim = { headers?: Record<string, string>; query?: string };

/** Everything a client can send to claim a profile without having signed in to it. */
const CLAIMS: Array<[string, Claim]> = [
  ['X-Active-Profile-Id', { headers: { 'X-Active-Profile-Id': PARENT } }],
  ['X-OneHome-Profile', { headers: { 'X-OneHome-Profile': PARENT } }],
  ['query', { query: `profileId=${PARENT}` }],
  ['old profile cookie', { headers: { Cookie: `oh_active_profile=${PARENT}` } }],
  ['forged session cookie', { headers: { Cookie: `oh_profile_session=${PARENT}` } }],
];

const PROTECTED: Array<['get' | 'put' | 'post' | 'patch', string, object?]> = [
  ['get', '/api/rewards'],
  ['put', '/api/rewards/config', { rewards: [] }],
  ['post', '/api/rewards/points/adjust', { profileId: KID, delta: 100 }],
  ['put', '/api/hub', { shoppingList: [{ id: 'x', name: 'Brot', checked: false }] }],
  ['post', '/api/smarthome/ent-1/toggle'],
  ['post', '/api/calendars/events', { title: 'x' }],
  ['post', '/api/bring/reconcile', {}],
  ['patch', `/api/profiles/${PARENT}/personal`, { pin: '0000' }],
  ['post', `/api/profiles/${PARENT}/pin`, { currentPin: '4321', newPin: '0000' }],
];

describe('Profile rights require a server-verified profile session', () => {
  let srv: IsolatedServer;

  beforeAll(async () => {
    const profiles = createTestProfilesFixture();
    const parent = createParentShoppingProfile();
    const { pinHash: _pin, ...openParent } = createParentShoppingProfile();
    profiles.profiles.push(
      parent as (typeof profiles.profiles)[number],
      { ...openParent, id: OPEN_PARENT, name: 'Otto Offen' } as (typeof profiles.profiles)[number],
      { ...parent, id: LOCKED, name: 'Lea Lock', pinHash: hashTestPin('5555') } as (typeof profiles.profiles)[number]
    );
    srv = await startIsolatedServer({
      fixtures: { settings: createTestSettingsFixture({ adminPassword: PASSWORD }), profiles },
    });
  });

  afterAll(async () => {
    await srv?.stop();
  });

  const send = (method: (typeof PROTECTED)[number][0], url: string, body: object | undefined, claim: Claim) => {
    const req = request(srv.baseUrl)[method](claim.query ? `${url}?${claim.query}` : url);
    req.set(claim.headers ?? {});
    return body ? req.send(body) : req;
  };
  const select = (body: object, cookie?: string) => {
    const req = request(srv.baseUrl).post('/api/session/profile');
    if (cookie) req.set('Cookie', cookie);
    return req.send(body);
  };
  const whoAmI = async (cookie: string) =>
    (await request(srv.baseUrl).get('/api/session/profile').set('Cookie', cookie)).body.profileId as string;
  const canAdjustPoints = async (cookie: string) =>
    (
      await request(srv.baseUrl)
        .post('/api/rewards/points/adjust')
        .set('Cookie', cookie)
        .send({ profileId: KID, delta: 1 })
    ).status;

  it.each(CLAIMS)('grants nothing to a profile claimed by %s', async (_name, claim) => {
    for (const [method, url, body] of PROTECTED) {
      const res = await send(method, url, body, claim);
      expect(res.status, `${method} ${url}`).toBe(403);
    }
    const proxyUrl = `/api/lan-proxy/${Buffer.from('http://192.168.1.10').toString('base64url')}/`;
    expect([401, 403]).toContain((await send('get', proxyUrl, undefined, claim)).status);
    const guest = await request(srv.baseUrl).get('/api/cameras');
    const claimed = await send('get', '/api/cameras', undefined, claim);
    expect(claimed.status).toBe(guest.status);
    expect(claimed.body).toEqual(guest.body);
  });

  it('issues no session without the right PIN', async () => {
    for (const [body, code] of [
      [{ profileId: PARENT }, 'pin_required'],
      [{ profileId: PARENT, pin: '9999' }, 'pin_invalid'],
    ] as const) {
      const res = await select(body);
      expect(res.status).toBe(401);
      expect(res.body.code).toBe(code);
      expect(res.headers['set-cookie']).toBeUndefined();
    }
  });

  it('gives the signed-in device the rights of exactly that profile', async () => {
    const parent = await loginAsProfile(srv, PARENT, '4321');
    expect(await canAdjustPoints(parent)).toBe(200);

    const kid = await loginAsProfile(srv, KID, '1234');
    expect(await canAdjustPoints(kid)).toBe(403);
    // Claiming somebody else on top of an own session does not switch identity, it drops to guest
    const spoofed = await request(srv.baseUrl)
      .get('/api/rewards')
      .set('Cookie', kid)
      .set('X-Active-Profile-Id', PARENT);
    expect(spoofed.status).toBe(403);
    // ... and switching to the parent still needs the PIN
    expect((await select({ profileId: PARENT }, kid)).status).toBe(401);
  });

  it('gives a parent profile without PIN member rights only', async () => {
    const open = await loginAsProfile(srv, OPEN_PARENT);
    expect(await canAdjustPoints(open)).toBe(403);
    const toggle = await request(srv.baseUrl).post('/api/smarthome/ent-1/toggle').set('Cookie', open);
    expect(toggle.status).toBe(403);
    // Member rights only: like a child it may suggest, but not write the shopping list
    const suggestion = await request(srv.baseUrl)
      .post('/api/shopping-suggestions')
      .set('Cookie', open)
      .send({ name: 'Apfel' });
    expect(suggestion.status).toBe(200);
    const shopping = await request(srv.baseUrl)
      .put('/api/hub')
      .set('Cookie', open)
      .send({ shoppingList: [{ id: 'a', name: 'Apfel', checked: false }] });
    expect(shopping.status).toBe(403);
  });

  it('does not let a PIN-less parent set its own first PIN; only the admin session does, then the rights apply', async () => {
    const pinRoute = (cookie: string, pin: string) =>
      request(srv.baseUrl).post(`/api/profiles/${OPEN_PARENT}/pin`).set('Cookie', cookie).send({ newPin: pin });
    const stranger = await loginAsProfile(srv, KID, '1234');
    expect((await pinRoute(stranger, '9876')).status).toBe(403);
    const open = await loginAsProfile(srv, OPEN_PARENT);
    const self = await pinRoute(open, '1111');
    expect(self.status).toBe(403);
    expect(self.body.code).toBe('first_pin_by_admin');
    expect(await canAdjustPoints(open)).toBe(403);
    const admin = await loginAsAdmin(srv, PASSWORD);
    expect((await pinRoute(admin, '1111')).status).toBe(200);
    expect(await canAdjustPoints(await loginAsProfile(srv, OPEN_PARENT, '1111'))).toBe(200);
  });

  it('ends the sessions of other devices when the PIN changes', async () => {
    const first = await loginAsProfile(srv, PARENT, '4321');
    const second = await loginAsProfile(srv, PARENT, '4321');
    const admin = await loginAsAdmin(srv, PASSWORD);
    const change = await request(srv.baseUrl).put(`/api/profiles/${PARENT}`).set('Cookie', admin).send({ pin: '2468' });
    expect(change.status).toBe(200);
    for (const cookie of [first, second]) {
      expect(await whoAmI(cookie)).toBe('');
      expect(await canAdjustPoints(cookie)).toBe(403);
    }
    expect((await select({ profileId: PARENT, pin: '4321' })).status).toBe(401);
    expect((await select({ profileId: PARENT, pin: '2468' })).status).toBe(200);
  });

  it('locks a profile after repeated wrong PINs, on both PIN routes, until an admin sets a new one', async () => {
    const verify = (pin: string) => request(srv.baseUrl).post(`/api/profiles/${LOCKED}/verify-pin`).send({ pin });
    for (let i = 0; i < 3; i++) expect((await verify('0000')).status).toBe(401);
    for (let i = 0; i < 2; i++) expect((await select({ profileId: LOCKED, pin: '0000' })).status).toBe(401);

    const locked = await select({ profileId: LOCKED, pin: '5555' });
    expect(locked.status).toBe(429);
    expect(locked.body.code).toBe('pin_locked');
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
    expect((await verify('5555')).status).toBe(429);

    const admin = await loginAsAdmin(srv, PASSWORD);
    await request(srv.baseUrl).put(`/api/profiles/${LOCKED}`).set('Cookie', admin).send({ pin: '1357' });
    expect((await select({ profileId: LOCKED, pin: '1357' })).status).toBe(200);
  });

  it('ends the session on sign-out, admin logout and profile deletion', async () => {
    const signedOut = await loginAsProfile(srv, KID, '1234');
    await select({ profileId: '' }, signedOut);
    expect(await whoAmI(signedOut)).toBe('');

    const loggedOut = await loginAsProfile(srv, KID, '1234');
    await request(srv.baseUrl).post('/api/admin/auth/logout').set('Cookie', loggedOut);
    expect(await whoAmI(loggedOut)).toBe('');

    const doomed = await loginAsProfile(srv, OPEN_PARENT, '1111');
    const admin = await loginAsAdmin(srv, PASSWORD);
    await request(srv.baseUrl).delete(`/api/profiles/${OPEN_PARENT}`).set('Cookie', admin);
    expect(await whoAmI(doomed)).toBe('');
  });

  it('stores only token hashes on disk', async () => {
    const cookie = await loginAsProfile(srv, KID, '1234');
    const token = cookie.split('=')[1];
    const stored = JSON.stringify(readStored(srv.dataDir, 'profile-sessions.json'));
    expect(stored).toContain(KID);
    expect(stored).not.toContain(token);
  });
});
