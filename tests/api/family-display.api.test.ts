import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createFeedbackProfiles, feedbackTask } from '../helpers/feedbackFixtures.js';

const PASSWORD = 'StrongPassword!2026';

const ics = () => {
  const day = new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 10).replace(/-/g, '');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:fam-1', `DTSTART:${day}T100000Z`, `DTEND:${day}T110000Z`, 'SUMMARY:Familien-Fr\u00fchst\u00fcck', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
};

/**
 * "Familie": a paired wall display (token cookie, no profile) reads the household data and nothing
 * else; every write, admin and security route stays closed. A chosen profile wins over the pairing.
 */
describe('Family view of a paired wall display', () => {
  let srv: IsolatedServer;
  let admin: string;
  let display: string;

  const api = (method: 'get' | 'post' | 'put' | 'delete', path: string, cookie?: string) => {
    const r = request(srv.baseUrl)[method](path);
    return cookie ? r.set('Cookie', cookie) : r;
  };

  let mock: http.Server;

  beforeAll(async () => {
    mock = http.createServer((_req, res) => {
      res.setHeader('Content-Type', 'text/calendar');
      res.end(ics());
    });
    await new Promise<void>((resolve) => mock.listen(0, '127.0.0.1', () => resolve()));
    const settings = createTestSettingsFixture({ adminPassword: PASSWORD });
    settings.calendars = [
      {
        id: 'cal-family',
        name: 'Familie',
        type: 'google_ics',
        url: `http://127.0.0.1:${(mock.address() as AddressInfo).port}/family.ics`,
        enabled: true,
        color: '#2563eb',
      } as never,
    ];
    srv = await startIsolatedServer({
      fixtures: {
        settings,
        profiles: createFeedbackProfiles(),
        hub: {
          shoppingList: [{ id: 'milk', name: 'Milch', checked: false }],
          todoLists: [
            {
              id: 'list',
              name: 'Familie',
              color: '#0ea5e9',
              items: [
                feedbackTask('lina', ['profile-kid']),
                feedbackTask('ben', ['profile-sibling']),
                feedbackTask('alle', []),
              ],
            },
          ],
        },
      },
    });
    admin = await loginAsAdmin(srv, PASSWORD);
    await request(srv.baseUrl).post('/api/calendars/sync').set('Cookie', admin).send({});
    const adminSnap = (await request(srv.baseUrl).get('/api/snapshot').set('Cookie', admin)).body;
    expect(adminSnap.calendarEvents.map((e: { title: string }) => e.title)).toContain('Familien-Frühstück');
  });

  afterAll(async () => {
    await srv?.stop();
    await new Promise((resolve) => mock?.close(resolve));
  });

  it('a plain guest sees no appointments and no tasks, and is not a paired display', async () => {
    expect((await api('get', '/api/snapshot')).body.calendarEvents).toEqual([]);
    expect((await api('get', '/api/hub')).body.todoLists).toEqual([]);
    expect((await api('get', '/api/display/pairing')).body).toEqual({ paired: false });
  });

  it('pairing needs the admin session; guests and profiles get 403', async () => {
    expect((await api('post', '/api/display/pairing')).status).toBe(403);
    const kid = await loginAsProfile(srv, 'profile-kid', '1234');
    expect((await api('post', '/api/display/pairing', kid)).status).toBe(403);
    expect((await api('delete', '/api/display/pairing', kid)).status).toBe(403);
  });

  it('the admin pairs this device: it gets a token cookie, only the hash is stored', async () => {
    const res = await api('post', '/api/display/pairing', admin);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, paired: true, devices: 1 });
    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('oh_display_device='))!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    display = cookie.split(';')[0];
    expect(display.length).toBeGreaterThan('oh_display_device='.length + 40);
  });

  it('the paired display reads calendars, timetables and the tasks of everybody', async () => {
    const snap = (await api('get', '/api/snapshot', display)).body;
    expect(snap.calendarEvents.some((e: { title: string }) => e.title === 'Familien-Frühstück')).toBe(true);
    expect(snap.calendarSources.length).toBeGreaterThan(0);
    const hub = (await api('get', '/api/hub', display)).body;
    const ids = hub.todoLists.flatMap((l: { items: Array<{ id: string }> }) => l.items.map((i) => i.id));
    expect(ids).toEqual(expect.arrayContaining(['lina', 'ben', 'alle']));
    // Also with the explicit guest header the client sends without a profile
    const viaHeader = await api('get', '/api/hub', display).set('X-OneHome-Guest', '1');
    expect(viaHeader.body.todoLists[0].items).toHaveLength(3);
    expect((await api('get', '/api/display/pairing', display)).body).toEqual({ paired: true });
  });

  it('still closed for the paired display: shopping list, devices, services, smart home, network, settings', async () => {
    const snap = (await api('get', '/api/snapshot', display)).body;
    expect(snap.devices).toEqual([]);
    expect(snap.services).toEqual([]);
    expect(snap.smartHome).toEqual([]);
    expect(snap.automations).toEqual([]);
    expect(snap.scan.localIp).toBeUndefined();
    expect((await api('get', '/api/hub', display)).body.shoppingList).toEqual([]);
    const secrets = (await api('get', '/api/settings', display)).body.configuredSecrets ?? {};
    expect(Object.values(secrets).some((v) => v === true)).toBe(false);
    expect((await api('get', '/api/settings', display)).body.dashboardPrefs?.adminPasswordHash ?? '').toBe('');
    // The device count is for the admin only
    expect((await api('get', '/api/display/pairing', display)).body.devices).toBeUndefined();
  });

  it('no write, admin or destructive action works with the token alone', async () => {
    expect((await api('put', '/api/hub', display).send({ todoLists: [] })).status).toBe(403);
    expect((await api('post', '/api/todos/list/items/lina/complete', display).send({})).status).toBe(403);
    expect((await api('delete', '/api/todos/list/items/lina', display)).status).toBe(403);
    expect((await api('put', '/api/settings', display).send({ language: 'en' })).status).toBe(403);
    expect((await api('post', '/api/cleanup/purge', display).send({})).status).toBe(403);
    expect((await api('post', '/api/display/pairing', display)).status).toBe(403);
    expect((await api('delete', '/api/display/pairing', display)).status).toBe(403);
    expect((await api('get', '/api/admin/auth/status', display)).body.isAdmin).not.toBe(true);
    // The tasks are still all there
    const hub = (await api('get', '/api/hub', admin)).body;
    expect(hub.todoLists[0].items).toHaveLength(3);
  });

  it('a chosen profile on the paired display gets the profile view, not the family view', async () => {
    const kid = await loginAsProfile(srv, 'profile-kid', '1234');
    const hub = (await api('get', '/api/hub', `${display}; ${kid}`)).body;
    const ids = hub.todoLists.flatMap((l: { items: Array<{ id: string }> }) => l.items.map((i) => i.id));
    // The pairing adds nothing on top of the profile: same answer as without the display cookie
    const plain = (await api('get', '/api/hub', kid)).body;
    expect(hub).toEqual(plain);
    expect(ids).toContain('lina');
  });

  it('a forged or old token is a plain guest; revoking ends the access of every display', async () => {
    const forged = 'oh_display_device=' + 'a'.repeat(64);
    expect((await api('get', '/api/hub', forged)).body.todoLists).toEqual([]);
    expect((await api('get', '/api/snapshot', forged)).body.calendarEvents).toEqual([]);

    const res = await api('delete', '/api/display/pairing', admin);
    expect(res.status).toBe(200);
    expect((await api('get', '/api/hub', display)).body.todoLists).toEqual([]);
    expect((await api('get', '/api/snapshot', display)).body.calendarEvents).toEqual([]);
    expect((await api('get', '/api/display/pairing', display)).body).toEqual({ paired: false });
  });
});



