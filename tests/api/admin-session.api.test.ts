import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import {
  createParentShoppingProfile,
  createTestProfilesFixture,
  createTestSettingsFixture,
} from '../helpers/fixtures.js';
import { readStored } from '../helpers/storeReader.js';

const PASSWORD = 'AdminSession!2026';
const ADMIN = 'profile-admin';
const KID = 'profile-kid';
const TINY_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** Every route that requires an admin session, plus the admin-only parts of mixed routes. */
const ADMIN_ROUTES: Array<[Method, string, object?]> = [
  ['post', '/api/scan'],
  ['post', '/api/devices/dev-1/wol'],
  ['post', '/api/devices/dev-1/trust', { trusted: true }],
  ['patch', '/api/devices/dev-1', { name: 'x' }],
  ['post', '/api/devices/manual', { name: 'x', ip: '192.168.178.9' }],
  ['delete', '/api/devices/dev-1'],
  ['post', '/api/devices/dev-1/ignore'],
  ['post', '/api/devices/unignore', { id: 'dev-1' }],
  ['post', '/api/devices/cleanup', {}],
  ['get', '/api/cleanup/audit'],
  ['post', '/api/cleanup/purge', {}],
  ['post', '/api/profiles', { name: 'Rogue', role: 'admin' }],
  ['put', '/api/profiles/reorder', { orderedIds: [KID, ADMIN] }],
  ['put', `/api/profiles/${ADMIN}`, { name: 'Hijacked' }],
  ['put', `/api/profiles/${KID}`, { role: 'admin' }],
  ['patch', `/api/profiles/${KID}/personal`, { mealWishes: ['hijacked'] }],
  ['delete', `/api/profiles/${KID}`],
  ['post', `/api/profiles/${KID}/avatar`, { dataUrl: TINY_PNG }],
  ['delete', `/api/profiles/${KID}/avatar`],
  ['post', `/api/profiles/${KID}/background`, { dataUrl: TINY_PNG }],
  ['delete', `/api/profiles/${KID}/background`],
  ['post', '/api/bring/lists', {}],
  ['post', '/api/bring/connect', {}],
  ['post', '/api/bring/disconnect', {}],
  ['post', '/api/youtube/disconnect', {}],
  ['put', '/api/settings', { dashboardPrefs: { language: 'en' } }],
  ['post', '/api/settings/test', { target: 'homeAssistant', payload: {} }],
  ['post', '/api/cameras/test', { url: 'rtsp://127.0.0.1:554/x' }],
  ['post', '/api/automations/rule-1/run'],
  ['post', '/api/hue/pair', {}],
  ['post', '/api/bosch/pair', {}],
  ['get', '/api/admin/logs'],
  ['delete', '/api/admin/logs'],
  ['get', '/api/admin/todo-lists'],
  ['post', '/api/system/update'],
  ['put', '/api/hub', { knownDevices: [{ mac: 'AA:BB:CC:DD:EE:FF', name: 'Spy' }] }],
];

/** Ways a client without an admin session can claim to be the admin profile. */
const IMPERSONATIONS: Array<[string, { headers?: Record<string, string>; query?: string }]> = [
  ['profile header', { headers: { 'X-Active-Profile-Id': ADMIN } }],
  ['profile cookie', { headers: { Cookie: `oh_active_profile=${ADMIN}` } }],
  ['profile query', { query: `profileId=${ADMIN}` }],
  ['forged admin cookie', { headers: { Cookie: 'oh_admin_session=1', 'X-Active-Profile-Id': ADMIN } }],
];

describe('Admin rights require this device\'s own admin session cookie', () => {
  let srv: IsolatedServer;

  beforeAll(async () => {
    const profiles = createTestProfilesFixture();
    profiles.profiles.push(createParentShoppingProfile() as (typeof profiles.profiles)[number]);
    srv = await startIsolatedServer({
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: PASSWORD, includeSecretStub: true }),
        profiles,
      },
    });
  });

  afterAll(async () => {
    await srv?.stop();
  });

  const login = () => loginAsAdmin(srv, PASSWORD);
  const logsStatus = async (cookie: string) =>
    (await request(srv.baseUrl).get('/api/admin/logs').set('Cookie', cookie)).status;
  const authStatus = async (cookie?: string) => {
    const req = request(srv.baseUrl).get('/api/admin/auth/status');
    if (cookie) req.set('Cookie', cookie);
    return (await req).body as { authenticated: boolean };
  };
  const readDisk = async () => {
    return {
      settings: JSON.stringify(readStored(srv.dataDir, 'settings.json')),
      profiles: JSON.stringify(readStored(srv.dataDir, 'profiles.json').profiles),
    };
  };

  describe.each(IMPERSONATIONS)('admin profile claimed via %s, no session', (_label, how) => {
    it('is refused with 403 on every admin route and changes nothing on disk', async () => {
      // A real admin is signed in on another device at the same time
      await login();
      const before = await readDisk();
      const accepted: string[] = [];
      for (const [method, url, body] of ADMIN_ROUTES) {
        const req = request(srv.baseUrl)[method](how.query ? `${url}?${how.query}` : url);
        for (const [key, value] of Object.entries(how.headers ?? {})) req.set(key, value);
        const res = await (body ? req.send(body) : req);
        if (res.status !== 403) accepted.push(`${method.toUpperCase()} ${url} -> ${res.status}`);
      }
      expect(accepted).toEqual([]);
      expect(await readDisk()).toEqual(before);
    });

    it('gets redacted settings', async () => {
      const req = request(srv.baseUrl).get(how.query ? `/api/settings?${how.query}` : '/api/settings');
      for (const [key, value] of Object.entries(how.headers ?? {})) req.set(key, value);
      const res = await req;
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toContain('TEST_HUE_SECRET_KEY_999');
      expect(res.body.hue.apiKey).toBe('');
    });
  });

  it('the same routes work with a real admin session', async () => {
    const cookie = await login();
    const as = (method: Method, url: string) => request(srv.baseUrl)[method](url).set('Cookie', cookie);

    expect((await as('get', '/api/admin/logs')).status).toBe(200);
    expect((await as('get', '/api/admin/todo-lists')).status).toBe(200);
    expect((await as('put', `/api/profiles/${KID}`).send({ name: 'Lina Kind' })).status).toBe(200);
    expect((await as('patch', `/api/profiles/${KID}/personal`).send({ mealWishes: ['Pizza'] })).status).toBe(200);
    expect((await as('put', '/api/hub').send({ knownDevices: [{ mac: '11:22:33:44:55:66', name: 'Kiosk' }] })).status).toBe(200);
    // Secrets stay on the server even for admins: only the flag says one is stored
    const settings = (await as('get', '/api/settings')).body;
    expect(settings.hue.apiKey).toBe('');
    expect(settings.configuredSecrets.hueApiKey).toBe(true);
  });

  it('parents still manage member profiles, but not admins', async () => {
    const asParent = (url: string) =>
      request(srv.baseUrl).put(url).set('Cookie', parentCookie);
    const parentCookie = await loginAsProfile(srv, 'profile-parent', '4321');
    expect((await asParent(`/api/profiles/${KID}`).send({ name: 'Lina Kind' })).status).toBe(200);
    expect((await asParent(`/api/profiles/${ADMIN}`).send({ name: 'Hijacked' })).status).toBe(403);
  });

  it('keeps one session per device: unlocking a second device does not log out the first', async () => {
    const wall = await login();
    const phone = await login();
    expect(phone).not.toBe(wall);
    expect(await logsStatus(wall)).toBe(200);
    expect(await logsStatus(phone)).toBe(200);
    expect((await authStatus(wall)).authenticated).toBe(true);

    await request(srv.baseUrl).post('/api/admin/auth/logout').set('Cookie', phone);
    expect(await logsStatus(phone)).toBe(403);
    expect((await authStatus(phone)).authenticated).toBe(false);
    expect(await logsStatus(wall)).toBe(200);
  });

  it('unlocking again on the same device replaces its previous session', async () => {
    const first = await login();
    const res = await request(srv.baseUrl)
      .post('/api/admin/auth/unlock')
      .set('Cookie', first)
      .send({ password: PASSWORD });
    expect(res.status).toBe(200);
    expect(await logsStatus(first)).toBe(403);
  });

  it('logout and heartbeat from a client without the cookie leave other sessions alone', async () => {
    const wall = await login();
    for (const cookie of ['', 'oh_admin_session=1']) {
      const beat = await request(srv.baseUrl).post('/api/admin/auth/heartbeat').set('Cookie', cookie);
      expect(beat.body).toMatchObject({ ok: false, expired: true });
      await request(srv.baseUrl).post('/api/admin/auth/logout').set('Cookie', cookie);
    }
    expect((await authStatus()).authenticated).toBe(false);
    expect(await logsStatus(wall)).toBe(200);
    const own = await request(srv.baseUrl).post('/api/admin/auth/heartbeat').set('Cookie', wall);
    expect(own.body).toMatchObject({ ok: true, expired: false });
  });

  it('changing the admin password ends the sessions of all other devices', async () => {
    const wall = await login();
    const phone = await login();
    const res = await request(srv.baseUrl)
      .post('/api/admin/auth/password')
      .set('Cookie', phone)
      .send({ currentPassword: PASSWORD, newPassword: `${PASSWORD}-new` });
    expect(res.status).toBe(200);
    expect(await logsStatus(phone)).toBe(200);
    expect(await logsStatus(wall)).toBe(403);
  });
});
