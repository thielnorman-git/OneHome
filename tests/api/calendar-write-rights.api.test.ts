import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createParentShoppingProfile, createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import { startMockGoogleCalendar, type MockGoogleCalendar } from '../helpers/mockGoogleCalendar.js';

const PASSWORD = 'CalWrite!2026';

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

const event = (sourceId: string) => ({
  sourceId,
  title: 'Zahnarzt',
  start: '2030-05-02T09:00:00.000Z',
  end: '2030-05-02T10:00:00.000Z',
});

describe('Google calendar write rights: family calendar vs own calendar vs foreign/read-only', () => {
  let srv: IsolatedServer;
  let google: MockGoogleCalendar;

  beforeAll(async () => {
    google = await startMockGoogleCalendar();
    const settings = createTestSettingsFixture({ adminPassword: PASSWORD }) as Record<string, any>;
    settings.calendars = [
      source('cal-fam', 'Familie', 'family@group.calendar.google.com'),
      source('cal-kid', 'Lina privat', 'lina@gmail.com', { ownerProfileId: 'profile-kid' }),
      source('cal-parent', 'Paula privat', 'paula@gmail.com', { ownerProfileId: 'profile-parent' }),
      source('cal-holiday', 'Feiertage in Deutschland', 'de.german#holiday@group.v.calendar.google.com'),
      source('cal-reader', 'Schule (nur lesen)', 'schule@group.calendar.google.com', { accessRole: 'reader' }),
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

  const post = (cookie: string, sourceId: string) =>
    request(srv.baseUrl).post('/api/calendars/events').set('Cookie', cookie).send(event(sourceId));
  const writable = async (cookie: string) =>
    (await request(srv.baseUrl).get('/api/calendars/writable').set('Cookie', cookie)).body.calendars as Array<{ id: string; kind: string }>;

  it('member: may write the own calendar, never the family calendar (403), and only the own one is offered', async () => {
    const kid = await loginAsProfile(srv, 'profile-kid', '1234');
    const before = google.created.length;
    const own = await post(kid, 'cal-kid');
    expect(own.status).toBe(201);
    expect(google.created.length).toBe(before + 1);

    const family = await post(kid, 'cal-fam');
    expect(family.status).toBe(403);
    expect(family.body.code).toBe('family_calendar_read_only');
    expect(google.created.length).toBe(before + 1); // nothing reached Google

    expect(await writable(kid)).toEqual([{ id: 'cal-kid', name: 'Lina privat', kind: 'own' }]);
  });

  it('member: other people\'s, holiday and read-only calendars stay locked (403)', async () => {
    const kid = await loginAsProfile(srv, 'profile-kid', '1234');
    const foreign = await post(kid, 'cal-parent');
    expect(foreign.status).toBe(403);
    expect(foreign.body.code).toBe('calendar_foreign');
    const holiday = await post(kid, 'cal-holiday');
    expect(holiday.status).toBe(403);
    expect(holiday.body.code).toBe('calendar_read_only');
    expect((await post(kid, 'cal-reader')).body.code).toBe('calendar_read_only');
  });

  it('parent: writes the family calendar and the own one, not a child\'s, holiday or read-only calendars', async () => {
    const parent = await loginAsProfile(srv, 'profile-parent', '4321');
    expect((await post(parent, 'cal-fam')).status).toBe(201);
    expect((await post(parent, 'cal-parent')).status).toBe(201);
    expect((await post(parent, 'cal-kid')).status).toBe(403);
    expect((await post(parent, 'cal-holiday')).status).toBe(403);
    const list = await writable(parent);
    expect(list.map((c) => `${c.id}:${c.kind}`).sort()).toEqual(['cal-fam:family', 'cal-parent:own']);
  });

  it('admin session: family and every non-read-only calendar, never holiday/read-only', async () => {
    const admin = await loginAsAdmin(srv, PASSWORD);
    expect((await post(admin, 'cal-fam')).status).toBe(201);
    expect((await post(admin, 'cal-kid')).status).toBe(201);
    expect((await post(admin, 'cal-holiday')).status).toBe(403);
    const ids = (await writable(admin)).map((c) => c.id).sort();
    expect(ids).toEqual(['cal-fam', 'cal-kid', 'cal-parent']);
  });

  it('guest: nothing is writable', async () => {
    const res = await request(srv.baseUrl).post('/api/calendars/events').send(event('cal-fam'));
    expect(res.status).toBe(403);
    expect((await request(srv.baseUrl).get('/api/calendars/writable')).body.calendars).toEqual([]);
  });
});
