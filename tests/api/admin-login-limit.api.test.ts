import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';

const PASSWORD = 'AdminLimit!2026';
const NEW_PASSWORD = 'AdminLimit!2027';

// Own server instance: the lock is global and would break every other admin login.
describe('Admin password attempt limit', () => {
  let srv: IsolatedServer;

  beforeAll(async () => {
    srv = await startIsolatedServer({
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: PASSWORD }),
        profiles: createTestProfilesFixture(),
      },
    });
  });

  afterAll(async () => {
    await srv?.stop();
  });

  const unlock = (password: string) =>
    request(srv.baseUrl).post('/api/admin/auth/unlock').send({ password });
  const changePassword = (currentPassword: string) =>
    request(srv.baseUrl)
      .post('/api/admin/auth/password')
      .send({ currentPassword, newPassword: NEW_PASSWORD });
  const cookieOf = (res: request.Response) =>
    ([] as string[])
      .concat(res.headers['set-cookie'] ?? [])
      .map((c) => c.split(';')[0])
      .join('; ');

  it('locks both password routes after 5 wrong attempts and keeps existing sessions', async () => {
    // A correct password resets the counter
    for (let i = 0; i < 4; i++) expect((await unlock('wrong')).status).toBe(401);
    const login = await unlock(PASSWORD);
    expect(login.status).toBe(200);
    const wall = cookieOf(login);

    // Wrong attempts on either route count together
    for (let i = 0; i < 3; i++) expect((await unlock('wrong')).status).toBe(401);
    for (let i = 0; i < 2; i++) expect((await changePassword('wrong')).status).toBe(401);

    // Locked: even the correct password is refused, on both routes
    for (const res of [await unlock(PASSWORD), await changePassword(PASSWORD)]) {
      expect(res.status).toBe(429);
      expect(res.body.code).toBe('admin_locked');
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      expect(res.headers['set-cookie']).toBeUndefined();
    }

    // The device that was already signed in is not affected
    const logs = await request(srv.baseUrl).get('/api/admin/logs').set('Cookie', wall);
    expect(logs.status).toBe(200);
    const beat = await request(srv.baseUrl).post('/api/admin/auth/heartbeat').set('Cookie', wall);
    expect(beat.body).toMatchObject({ ok: true, expired: false });
  });
});
