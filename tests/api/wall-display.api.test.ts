import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createParentShoppingProfile, createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import { startMockFullyKiosk, type MockFullyKiosk } from '../helpers/mockFullyKiosk.js';

const PASSWORD = 'StrongPassword!2026';
const FULLY_PASSWORD = 'fully-secret-pw!';

describe('Wall display (Fully Kiosk) API', () => {
  let srv: IsolatedServer;
  let mock: MockFullyKiosk;
  let admin: string;

  const api = (method: 'get' | 'post' | 'put', path: string, cookie?: string) => {
    const r = request(srv.baseUrl)[method](path);
    return cookie ? r.set('Cookie', cookie) : r;
  };
  const configure = (body: object) => api('put', '/api/display/config', admin).send(body);

  beforeAll(async () => {
    mock = await startMockFullyKiosk(FULLY_PASSWORD);
    const profiles = createTestProfilesFixture();
    profiles.profiles.push(createParentShoppingProfile() as never); // parent with PIN 4321
    srv = await startIsolatedServer({
      env: { ONEHOME_FULLY_KIOSK_ALLOW_LOOPBACK: '1' },
      fixtures: { settings: createTestSettingsFixture({ adminPassword: PASSWORD }), profiles },
    });
    admin = await loginAsAdmin(srv, PASSWORD);
  });

  afterAll(async () => {
    await srv?.stop();
    await mock?.stop();
  });

  it('is off by default: control answers 409 disabled, nothing reaches the display', async () => {
    const res = await api('post', '/api/display/screen', admin).send({ on: false });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('disabled');
    expect(mock.calls).toHaveLength(0);
    const status = await api('get', '/api/display/status', admin);
    expect(status.body).toMatchObject({ ok: true, enabled: false });
  });

  it('configuration needs the admin session; a profile or a guest gets 403', async () => {
    const body = { enabled: true, host: '127.0.0.1', port: mock.port, password: FULLY_PASSWORD };
    expect((await api('put', '/api/display/config').send(body)).status).toBe(403);
    const parent = await loginAsProfile(srv, 'profile-parent', '4321');
    expect((await api('put', '/api/display/config', parent).send(body)).status).toBe(403);
    expect((await api('post', '/api/display/test', parent).send({})).status).toBe(403);
  });

  it('saves the configuration, validates host and required fields, never returns the password', async () => {
    expect((await configure({ enabled: true, host: 'http://evil/', password: 'x' })).status).toBe(400);
    expect((await configure({ enabled: true, host: '8.8.8.8', password: 'x' })).status).toBe(400);
    expect((await configure({ enabled: true, host: '127.0.0.1', port: mock.port })).status).toBe(400);

    const res = await configure({ enabled: true, host: '127.0.0.1', port: mock.port, password: FULLY_PASSWORD, visibility: 'remote_all' });
    expect(res.status).toBe(200);
    expect(res.body.passwordSet).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain(FULLY_PASSWORD);

    const settings = await api('get', '/api/settings', admin);
    expect(JSON.stringify(settings.body)).not.toContain(FULLY_PASSWORD);
    expect(settings.body.wallDisplay).toMatchObject({ enabled: true, host: '127.0.0.1', visibility: 'remote_all', password: '' });
    expect(settings.body.configuredSecrets.wallDisplayPassword).toBe(true);
  });

  it('the generic settings save neither overwrites nor wipes the stored configuration', async () => {
    const before = (await api('get', '/api/settings', admin)).body;
    const res = await api('put', '/api/settings', admin).send({ ...before, wallDisplay: { enabled: false, host: 'other', port: 1, password: '', visibility: 'wall_only' } });
    expect(res.status).toBe(200);
    const after = (await api('get', '/api/settings', admin)).body;
    expect(after.wallDisplay).toMatchObject({ enabled: true, host: '127.0.0.1', visibility: 'remote_all' });
    expect(after.configuredSecrets.wallDisplayPassword).toBe(true);
    // the stored password still works
    expect((await api('get', '/api/display/status', admin)).status).toBe(200);
  });

  it('reports the device status and switches screen and brightness', async () => {
    const status = await api('get', '/api/display/status', admin);
    expect(status.body.status).toEqual({ screenOn: true, brightness: 120, battery: 87 });

    expect((await api('post', '/api/display/screen', admin).send({ on: false })).status).toBe(200);
    expect(mock.calls.at(-1)).toMatchObject({ cmd: 'screenOff' });
    expect((await api('get', '/api/display/status', admin)).body.status.screenOn).toBe(false);
    expect((await api('post', '/api/display/screen', admin).send({ on: true })).status).toBe(200);
    expect(mock.calls.at(-1)).toMatchObject({ cmd: 'screenOn' });

    expect((await api('post', '/api/display/brightness', admin).send({ value: 200 })).status).toBe(200);
    expect(mock.calls.at(-1)).toMatchObject({ cmd: 'setStringSetting', key: 'screenBrightness', value: '200' });
  });

  it('validates brightness (integer 0..255) and the screen flag; invalid input never reaches the display', async () => {
    const count = mock.calls.length;
    for (const value of [-1, 256, 12.5, 'abc', null, undefined, '1e2']) {
      expect((await api('post', '/api/display/brightness', admin).send({ value })).status).toBe(400);
    }
    expect((await api('post', '/api/display/screen', admin).send({ on: 'yes' })).status).toBe(400);
    expect(mock.calls).toHaveLength(count);
    expect((await api('post', '/api/display/brightness', admin).send({ value: 0 })).status).toBe(200);
    expect((await api('post', '/api/display/brightness', admin).send({ value: 255 })).status).toBe(200);
  });

  it('ignores host, port and password sent with a control request (no SSRF through the client)', async () => {
    const count = mock.calls.length;
    const res = await api('post', '/api/display/screen', admin).send({ on: true, host: '10.0.0.5', port: 1, password: 'x' });
    expect(res.status).toBe(200);
    expect(mock.calls).toHaveLength(count + 1);
  });

  it('who may control: admin session and parent with PIN; guests, children and a PIN-less admin profile not', async () => {
    const parent = await loginAsProfile(srv, 'profile-parent', '4321');
    expect((await api('get', '/api/display/status', parent)).status).toBe(200);
    expect((await api('post', '/api/display/screen', parent).send({ on: true })).status).toBe(200);

    const kid = await loginAsProfile(srv, 'profile-kid', '1234');
    const pinless = await loginAsProfile(srv, 'profile-admin');
    for (const cookie of [undefined, kid, pinless]) {
      expect((await api('get', '/api/display/status', cookie)).status).toBe(403);
      expect((await api('post', '/api/display/screen', cookie).send({ on: false })).status).toBe(403);
      expect((await api('post', '/api/display/brightness', cookie).send({ value: 10 })).status).toBe(403);
    }
  });

  it('shows other profiles nothing about the integration, and never the password', async () => {
    const parent = await loginAsProfile(srv, 'profile-parent', '4321');
    const res = await api('get', '/api/settings', parent);
    expect(res.body.wallDisplay).toBeUndefined();
    expect(res.body.configuredSecrets.wallDisplayPassword).toBe(false);
    expect(JSON.stringify(res.body)).not.toContain(FULLY_PASSWORD);
    expect(JSON.stringify((await api('get', '/api/settings')).body)).not.toContain('127.0.0.1');
    expect(srv.getLogs()).not.toContain(FULLY_PASSWORD);
  });

  it('maps failures: wrong password, bad answer, error answer, timeout, nothing listening', async () => {
    // wrong stored password
    await configure({ password: 'wrong-password' });
    let res = await api('get', '/api/display/status', admin);
    expect(res.status).toBe(502);
    expect(res.body.code).toBe('bad_password');
    expect(JSON.stringify(res.body)).not.toContain('wrong-password');

    await configure({ password: FULLY_PASSWORD });
    mock.mode = 'html';
    res = await api('get', '/api/display/status', admin);
    expect(res.body.code).toBe('bad_response');
    mock.mode = 'error-json';
    res = await api('post', '/api/display/screen', admin).send({ on: true });
    expect(res.body.code).toBe('bad_response');

    mock.mode = 'hang';
    const started = Date.now();
    res = await api('get', '/api/display/status', admin);
    expect(res.status).toBe(504);
    expect(res.body.code).toBe('timeout');
    expect(Date.now() - started).toBeLessThan(5000);
    mock.mode = 'ok';

    await configure({ port: 1 }); // nothing listens there
    res = await api('get', '/api/display/status', admin);
    expect(res.status).toBe(502);
    expect(res.body.code).toBe('unreachable');
    await configure({ port: mock.port });
  }, 20_000);

  it('"test connection" uses the form values, falls back to the stored password and is admin-only', async () => {
    let res = await api('post', '/api/display/test', admin).send({ host: '127.0.0.1', port: mock.port, password: '' });
    expect(res.status).toBe(200);
    expect(res.body.status.brightness).toBeTypeOf('number');
    res = await api('post', '/api/display/test', admin).send({ host: '127.0.0.1', port: mock.port, password: 'nope' });
    expect(res.body.code).toBe('bad_password');
    expect((await api('post', '/api/display/test').send({})).status).toBe(403);
  });

  it('switching it off keeps the host and password but stops control; clearing removes the password', async () => {
    expect((await configure({ enabled: false })).status).toBe(200);
    const res = await api('post', '/api/display/screen', admin).send({ on: true });
    expect(res.status).toBe(409);
    expect((await api('get', '/api/settings', admin)).body.configuredSecrets.wallDisplayPassword).toBe(true);
    expect((await configure({ clearPassword: true })).body.passwordSet).toBe(false);
  });
});
