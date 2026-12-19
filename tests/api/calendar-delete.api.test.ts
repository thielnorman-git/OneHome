import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createParentShoppingProfile, createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import { startMockGoogleCalendar, type MockGoogleCalendar } from '../helpers/mockGoogleCalendar.js';

const PASSWORD = 'CalDelete!2026';

const source = (id: string, name: string, googleCalendarId: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  type: 'google_oauth',
  enabled: true,
  color: '#06b6d4',
  googleCalendarId,
  accessToken: 'test-token',
  tokenExpiry: Date.now() + 3_600_000,
  ...extra,
});

const day = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
const item = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  summary: `Termin ${id}`,
  start: { dateTime: `${day}T09:00:00Z` },
  end: { dateTime: `${day}T10:00:00Z` },
  ...extra,
});

const CALENDARS = {
  'cal-fam': 'family@group.calendar.google.com',
  'cal-kid': 'lina@gmail.com',
  'cal-parent': 'paula@gmail.com',
  'cal-reader': 'schule@group.calendar.google.com',
} as const;

describe('Google calendar delete: rights, scope single/series', () => {
  let srv: IsolatedServer;
  let google: MockGoogleCalendar;

  const seed = () => {
    for (const gid of Object.values(CALENDARS)) {
      google.items[gid] = [
        item('one'),
        item('ser_a', { recurringEventId: 'ser' }),
        item('ser_b', { recurringEventId: 'ser' }),
        item('other_a', { recurringEventId: 'other' }),
      ];
    }
    google.deleted.length = 0;
  };
  const sync = async (admin: string) => {
    expect((await request(srv.baseUrl).post('/api/calendars/sync').set('Cookie', admin)).status).toBeLessThan(300);
  };
  const del = (cookie: string | null, sourceId: string, id: string, scope?: string) => {
    const r = request(srv.baseUrl).delete(
      `/api/calendars/events/${sourceId}/${encodeURIComponent(`${sourceId}-${id}`)}${scope ? `?scope=${scope}` : ''}`
    );
    return cookie ? r.set('Cookie', cookie) : r;
  };
  const eventIds = async (admin: string) =>
    ((await request(srv.baseUrl).get('/api/snapshot').set('Cookie', admin)).body.calendarEvents as Array<{ id: string }>).map((e) => e.id);

  beforeAll(async () => {
    google = await startMockGoogleCalendar();
    const settings = createTestSettingsFixture({ adminPassword: PASSWORD }) as Record<string, any>;
    settings.calendars = [
      source('cal-fam', 'Familie', CALENDARS['cal-fam']),
      source('cal-kid', 'Lina privat', CALENDARS['cal-kid'], { ownerProfileId: 'profile-kid' }),
      source('cal-parent', 'Paula privat', CALENDARS['cal-parent'], { ownerProfileId: 'profile-parent' }),
      source('cal-reader', 'Schule (nur lesen)', CALENDARS['cal-reader'], { accessRole: 'reader' }),
    ];
    const profiles = createTestProfilesFixture();
    profiles.profiles.push(createParentShoppingProfile() as (typeof profiles.profiles)[number]);
    srv = await startIsolatedServer({
      fixtures: { settings, profiles },
      env: { ONEHOME_GOOGLE_CALENDAR_API_BASE: google.baseUrl },
    });
  });

  afterAll(async () => {
    await srv?.stop();
    await google?.stop();
  });

  it('single deletes only the occurrence ID at Google and removes it right away', async () => {
    seed();
    const admin = await loginAsAdmin(srv, PASSWORD);
    await sync(admin);
    expect(await eventIds(admin)).toContain('cal-fam-ser_a');
    const res = await del(admin, 'cal-fam', 'ser_a', 'single');
    expect(res.status).toBe(200);
    expect(res.body.removedIds).toEqual(['cal-fam-ser_a']);
    expect(google.deleted).toEqual([`${CALENDARS['cal-fam']}/ser_a`]);
    const ids = await eventIds(admin);
    expect(ids).not.toContain('cal-fam-ser_a');
    expect(ids).toContain('cal-fam-ser_b'); // the series stays
  });

  it('the scope defaults to single; a plain event is deleted by its own ID', async () => {
    seed();
    const admin = await loginAsAdmin(srv, PASSWORD);
    await sync(admin);
    expect((await del(admin, 'cal-fam', 'one')).status).toBe(200);
    expect(google.deleted).toEqual([`${CALENDARS['cal-fam']}/one`]);
  });

  it('series deletes the recurringEventId at Google and every occurrence of that series only', async () => {
    seed();
    const admin = await loginAsAdmin(srv, PASSWORD);
    await sync(admin);
    const res = await del(admin, 'cal-fam', 'ser_a', 'series');
    expect(res.status).toBe(200);
    expect(res.body.removedIds.sort()).toEqual(['cal-fam-ser_a', 'cal-fam-ser_b']);
    expect(google.deleted).toEqual([`${CALENDARS['cal-fam']}/ser`]);
    const ids = await eventIds(admin);
    expect(ids).not.toContain('cal-fam-ser_b');
    expect(ids).toContain('cal-fam-other_a');
    expect(ids).toContain('cal-fam-one');
  });

  it('series on a plain event is 400, an unknown scope is 400, an unknown event is 404, nothing reaches Google', async () => {
    seed();
    const admin = await loginAsAdmin(srv, PASSWORD);
    await sync(admin);
    expect((await del(admin, 'cal-fam', 'one', 'series')).status).toBe(400);
    expect((await del(admin, 'cal-fam', 'one', 'everything')).status).toBe(400);
    expect((await del(admin, 'cal-fam', 'nope')).status).toBe(404);
    expect(google.deleted).toEqual([]);
  });

  it('member: deletes in the own calendar, never in the family, foreign or read-only calendar (403)', async () => {
    seed();
    const admin = await loginAsAdmin(srv, PASSWORD);
    await sync(admin);
    const kid = await loginAsProfile(srv, 'profile-kid', '1234');
    expect((await del(kid, 'cal-fam', 'one')).body.code).toBe('family_calendar_read_only');
    expect((await del(kid, 'cal-parent', 'one')).body.code).toBe('calendar_foreign');
    expect((await del(kid, 'cal-reader', 'one')).body.code).toBe('calendar_read_only');
    expect((await del(kid, 'cal-fam', 'ser_a', 'series')).status).toBe(403);
    expect(google.deleted).toEqual([]);
    expect((await del(kid, 'cal-kid', 'one')).status).toBe(200);
    expect(google.deleted).toEqual([`${CALENDARS['cal-kid']}/one`]);
  });

  it('parent: family and own calendar, not the child\'s or a read-only one', async () => {
    seed();
    const admin = await loginAsAdmin(srv, PASSWORD);
    await sync(admin);
    const parent = await loginAsProfile(srv, 'profile-parent', '4321');
    expect((await del(parent, 'cal-kid', 'one')).status).toBe(403);
    expect((await del(parent, 'cal-reader', 'one', 'series')).status).toBe(403);
    expect((await del(parent, 'cal-fam', 'one')).status).toBe(200);
    expect((await del(parent, 'cal-parent', 'ser_a', 'series')).status).toBe(200);
  });

  it('admin session: never a read-only calendar', async () => {
    seed();
    const admin = await loginAsAdmin(srv, PASSWORD);
    await sync(admin);
    expect((await del(admin, 'cal-reader', 'one')).status).toBe(403);
    expect(google.deleted).toEqual([]);
  });

  it('guest and a bare display token (no profile, no admin) get 403, in both scopes', async () => {
    seed();
    const admin = await loginAsAdmin(srv, PASSWORD);
    await sync(admin);
    expect((await del(null, 'cal-fam', 'one')).status).toBe(403);
    expect((await del(null, 'cal-fam', 'ser_a', 'series')).status).toBe(403);
    const pair = await request(srv.baseUrl).post('/api/display/pairing').set('Cookie', admin);
    const token = (pair.headers['set-cookie'] as unknown as string[] | undefined)?.find((c) => c.startsWith('oh_display_device='));
    expect(token).toBeTruthy();
    const display = (token as string).split(';')[0];
    expect((await del(display, 'cal-fam', 'one')).status).toBe(403);
    expect((await del(display, 'cal-fam', 'ser_a', 'series')).status).toBe(403);
    expect(google.deleted).toEqual([]);
  });
});
