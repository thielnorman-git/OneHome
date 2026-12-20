import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture, hashTestPin } from '../helpers/fixtures.js';

const PASSWORD = 'TransitAccess!2026';

type Route = { method: 'get' | 'post'; url: string; body?: object };

/** Transit is disabled in the fixture and no stop is named: none of these calls reaches the network. */
const FEED: Route = { method: 'get', url: '/api/transit' };
const DEPARTURES: Route = { method: 'get', url: '/api/transit/stop-departures' };
const STOPS: Route = { method: 'get', url: '/api/transit/stops?q=' };
const REFRESH: Route = { method: 'post', url: '/api/transit/refresh', body: {} };
const CATALOG: Route = { method: 'get', url: '/api/transit/catalog?q=bvg' };
const FILTER: Route = { method: 'post', url: '/api/transit/test-filter', body: { text: 'S41 Störung' } };
const ALL = [FEED, DEPARTURES, STOPS, REFRESH, CATALOG, FILTER];

describe('Transit routes need a session and the transit module', () => {
  let srv: IsolatedServer;
  let admin: string;
  let display: string;

  beforeAll(async () => {
    const profiles = createTestProfilesFixture();
    const kid = profiles.profiles[1];
    // The right decides (`canViewTransit`), not the legacy `visibleModules` of the fixture
    profiles.profiles[1] = { ...kid, permissions: { ...kid.permissions, canViewTransit: false } as typeof kid.permissions };
    profiles.profiles.push({
      ...kid,
      id: 'profile-commuter',
      name: 'Pendel Kind',
      pinHash: hashTestPin('5678'),
      permissions: { ...kid.permissions, canViewTransit: true } as typeof kid.permissions,
    });
    srv = await startIsolatedServer({
      fixtures: { settings: { ...createTestSettingsFixture({ adminPassword: PASSWORD }), calendars: [] }, profiles },
    });
    admin = await loginAsAdmin(srv, PASSWORD);
    const paired = await request(srv.baseUrl).post('/api/display/pairing').set('Cookie', admin);
    expect(paired.status).toBe(200);
    const cookie = (paired.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('oh_display_device='))!;
    display = cookie.split(';')[0];
  });

  afterAll(async () => {
    await srv?.stop();
  });

  const statuses = async (routes: Route[], cookie?: string) => {
    const out: Record<string, number> = {};
    for (const { method, url, body } of routes) {
      let req = request(srv.baseUrl)[method](url);
      if (cookie) req = req.set('Cookie', cookie);
      const res = await (body ? req.send(body) : req);
      out[`${method.toUpperCase()} ${url}`] = res.status;
    }
    return out;
  };
  const expectAll = (routes: Route[], status: number) =>
    Object.fromEntries(routes.map((r) => [`${r.method.toUpperCase()} ${r.url}`, status]));

  it('without any session: 401 on the transit data, 403 on the admin tools', async () => {
    expect(await statuses([FEED, DEPARTURES, STOPS, REFRESH])).toEqual(expectAll([FEED, DEPARTURES, STOPS, REFRESH], 401));
    expect(await statuses([CATALOG, FILTER])).toEqual(expectAll([CATALOG, FILTER], 403));
    const res = await request(srv.baseUrl).get('/api/transit');
    expect(res.body).toMatchObject({ ok: false, code: 'login_required' });
  });

  it('claiming a profile by header does not help', async () => {
    const res = await request(srv.baseUrl).get('/api/transit').set('X-Active-Profile-Id', 'profile-commuter');
    expect(res.status).toBe(401);
  });

  it('a profile without the transit module gets 403 everywhere', async () => {
    const kid = await loginAsProfile(srv, 'profile-kid', '1234');
    expect(await statuses(ALL, kid)).toEqual(expectAll(ALL, 403));
  });

  it('a profile with the transit module reads and refreshes, but not the admin tools', async () => {
    const commuter = await loginAsProfile(srv, 'profile-commuter', '5678');
    expect(await statuses([FEED, DEPARTURES, STOPS, REFRESH], commuter)).toEqual(
      expectAll([FEED, DEPARTURES, STOPS, REFRESH], 200)
    );
    expect(await statuses([CATALOG, FILTER], commuter)).toEqual(expectAll([CATALOG, FILTER], 403));
    const feed = await request(srv.baseUrl).get('/api/transit').set('Cookie', commuter);
    expect(Array.isArray(feed.body.alerts)).toBe(true);
  });

  it('the admin session may use every transit route', async () => {
    expect(await statuses(ALL, admin)).toEqual(expectAll(ALL, 200));
  });

  it('a paired wall display without a profile (kiosk) only reads feed and departures', async () => {
    expect(await statuses([FEED, DEPARTURES], display)).toEqual(expectAll([FEED, DEPARTURES], 200));
    expect(await statuses([STOPS, REFRESH, CATALOG, FILTER], display)).toEqual(
      expectAll([STOPS, REFRESH, CATALOG, FILTER], 403)
    );
  });
});
