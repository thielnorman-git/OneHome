import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import {
  createTestProfilesFixture,
  createTestSettingsFixture,
  createTestWebUntisCacheFixture,
} from '../helpers/fixtures.js';

/**
 * API-level verification of the 7 core OneHome user flows against an isolated subprocess:
 * 1. Initial Setup
 * 2. Admin Login
 * 3. Logout
 * 4. Profile Switching
 * 5. Dashboard Loading
 * 6. Calendar Loading
 * 7. Timetable Loading
 */
describe('Core Flows API (7 Flows — Isolated Subprocess)', () => {
  let srv: IsolatedServer;

  beforeAll(async () => {
    srv = await startIsolatedServer({
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: '' }),
        profiles: createTestProfilesFixture(),
        webuntisCache: createTestWebUntisCacheFixture(),
      },
    });
  });

  afterAll(async () => {
    await srv.stop();
  });

  it('Flow 1: Initial Setup — unconfigured admin password can be set on first unlock', async () => {
    const statusBefore = await request(srv.baseUrl).get('/api/admin/auth/status');
    expect(statusBefore.status).toBe(200);
    expect(statusBefore.body.configured).toBe(false);

    const setupRes = await request(srv.baseUrl)
      .post('/api/admin/auth/unlock')
      .send({ password: 'TestAdminPassword!2026' });
    expect(setupRes.status).toBe(200);
    expect(setupRes.body.ok).toBe(true);

    const statusAfter = await request(srv.baseUrl).get('/api/admin/auth/status');
    expect(statusAfter.status).toBe(200);
    expect(statusAfter.body.configured).toBe(true);
  });

  it('Flow 2: Admin Login — rejects invalid password and accepts valid password', async () => {
    const badRes = await request(srv.baseUrl)
      .post('/api/admin/auth/unlock')
      .send({ password: 'wrong-password' });
    expect(badRes.status).toBe(401);

    const okRes = await request(srv.baseUrl)
      .post('/api/admin/auth/unlock')
      .send({ password: 'TestAdminPassword!2026' });
    expect(okRes.status).toBe(200);
    expect(okRes.body.ok).toBe(true);
    const cookies = okRes.headers['set-cookie'] ?? [];
    expect(
      cookies.some((c: string) => c.includes('oh_admin_session=') && c.includes('HttpOnly'))
    ).toBe(true);
  });

  it('Flow 3: Logout — clears admin session and cookies', async () => {
    const cookie = await loginAsAdmin(srv, 'TestAdminPassword!2026');
    const res = await request(srv.baseUrl).post('/api/admin/auth/logout').set('Cookie', cookie);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    // The session is really gone, not just the browser cookie
    const after = await request(srv.baseUrl).get('/api/admin/logs').set('Cookie', cookie);
    expect(after.status).toBe(403);
  });

  it('Flow 4: Profile Switching — lists profiles, verifies PIN, and sets active profile session', async () => {
    const listRes = await request(srv.baseUrl).get('/api/profiles');
    expect(listRes.status).toBe(200);
    expect(Array.isArray(listRes.body.profiles)).toBe(true);
    expect(listRes.body.profiles.some((p: any) => p.id === 'profile-kid')).toBe(true);

    const wrongPin = await request(srv.baseUrl)
      .post('/api/profiles/profile-kid/verify-pin')
      .send({ pin: '9999' });
    expect(wrongPin.status).toBe(401);

    const rightPin = await request(srv.baseUrl)
      .post('/api/profiles/profile-kid/verify-pin')
      .send({ pin: '1234' });
    expect(rightPin.status).toBe(200);
    expect(rightPin.body.ok).toBe(true);

    const switchRes = await request(srv.baseUrl)
      .post('/api/session/profile')
      .send({ profileId: 'profile-kid', pin: '1234' });
    expect(switchRes.status).toBe(200);
    const cookies = switchRes.headers['set-cookie'] ?? [];
    expect(cookies.some((c: string) => /^oh_profile_session=[0-9a-f]{64};.*HttpOnly/.test(c))).toBe(true);
  });

  it('Flow 5: Dashboard Loading — health, snapshot, hub, and rewards endpoints respond cleanly', async () => {
    const healthRes = await request(srv.baseUrl).get('/api/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.ok).toBe(true);

    const snapshotRes = await request(srv.baseUrl)
      .get('/api/snapshot')
      .set('Cookie', await loginAsProfile(srv, 'profile-admin'));
    expect(snapshotRes.status).toBe(200);
    expect(snapshotRes.body).toHaveProperty('devices');
    expect(snapshotRes.body).toHaveProperty('smartHome');
    expect(snapshotRes.body).toHaveProperty('calendarSources');
    expect(snapshotRes.body).toHaveProperty('calendarEvents');

    const hubRes = await request(srv.baseUrl)
      .get('/api/hub')
      .set('Cookie', await loginAsProfile(srv, 'profile-admin'));
    expect(hubRes.status).toBe(200);
    expect(hubRes.body).toHaveProperty('todoLists');
    expect(hubRes.body).toHaveProperty('shoppingList');

    const rewardsRes = await request(srv.baseUrl)
      .get('/api/rewards')
      .set('Cookie', await loginAsProfile(srv, 'profile-admin'));
    expect(rewardsRes.status).toBe(200);
    expect(rewardsRes.body).toHaveProperty('rewards');
  });

  it('Flow 6: Calendar Loading — snapshot returns configured calendar sources and events', async () => {
    const snapshotRes = await request(srv.baseUrl)
      .get('/api/snapshot')
      .set('Cookie', await loginAsProfile(srv, 'profile-admin'));
    expect(snapshotRes.status).toBe(200);
    expect(Array.isArray(snapshotRes.body.calendarSources)).toBe(true);
    expect(Array.isArray(snapshotRes.body.calendarEvents)).toBe(true);
    expect(
      snapshotRes.body.calendarSources.some((s: any) => s.id === 'cal-family-test')
    ).toBe(true);
  });

  it('Flow 7: Timetable Loading — WebUntis ICS export serves seeded lessons from isolated cache', async () => {
    const icsRes = await request(srv.baseUrl).get('/api/webuntis/wu-test-1/export.ics');
    expect(icsRes.status).toBe(200);
    expect(icsRes.headers['content-type']).toContain('text/calendar');
    expect(icsRes.text).toContain('BEGIN:VCALENDAR');
    expect(icsRes.text).toContain('Mathematik');
  });
});
