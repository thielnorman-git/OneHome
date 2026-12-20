import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import { readStored } from '../helpers/storeReader.js';

const PASSWORD = 'SecretRedaction!2026';

/** Every stored secret of the fixture; none of them may appear in any answer, not even for admins. */
const SECRETS = {
  haToken: 'TEST_SUPER_SECRET_HA_TOKEN_12345',
  hueKey: 'TEST_HUE_SECRET_KEY_999',
  boschPassword: 'TEST_BOSCH_SYS_PW_777',
  boschKey: 'TEST_BOSCH_KEY_PEM',
  webUntisPassword: 'TEST_WEBUNTIS_PW',
  googleAccess: 'TEST_GOOGLE_ACCESS_TOKEN_abc',
  googleRefresh: 'TEST_GOOGLE_REFRESH_TOKEN_def',
  googleClientSecret: 'TEST_GOOGLE_CLIENT_SECRET_ghi',
  caldavPassword: 'TEST_CALDAV_PW_jkl',
  bringPassword: 'TEST_BRING_PW_mno',
  bringAccess: 'TEST_BRING_ACCESS_pqr',
  bringRefresh: 'TEST_BRING_REFRESH_stu',
  spotifySecret: 'TEST_SPOTIFY_SECRET_vwx',
  youtubeSecret: 'TEST_YOUTUBE_SECRET_yz0',
  xToken: 'TEST_X_BEARER_123',
};

function settingsFixture() {
  const settings = createTestSettingsFixture({ adminPassword: PASSWORD, includeSecretStub: true }) as Record<
    string,
    unknown
  > & { calendars: Array<Record<string, unknown>> };
  settings.calendars.push(
    {
      // Disabled: the server never calls Google in this test
      id: 'cal-google-oauth',
      name: 'Google Familie',
      type: 'google_oauth',
      enabled: false,
      color: '#ef4444',
      googleCalendarId: 'family@group.calendar.google.com',
      clientId: 'client-123.apps.googleusercontent.com',
      clientSecret: SECRETS.googleClientSecret,
      accessToken: SECRETS.googleAccess,
      refreshToken: SECRETS.googleRefresh,
    },
    {
      id: 'cal-caldav',
      name: 'CalDAV',
      type: 'caldav',
      enabled: false,
      color: '#a855f7',
      url: 'https://dav.example.test/cal.ics',
      username: 'dav-user',
      password: SECRETS.caldavPassword,
    }
  );
  // Disabled integrations: no background sync reaches the network
  settings.bring = {
    enabled: false,
    email: 'family@example.test',
    password: SECRETS.bringPassword,
    accessToken: SECRETS.bringAccess,
    refreshToken: SECRETS.bringRefresh,
  };
  settings.spotify = { enabled: false, clientId: 'spotify-client', clientSecret: SECRETS.spotifySecret };
  settings.youtube = { enabled: false, clientId: 'yt-client', clientSecret: SECRETS.youtubeSecret };
  settings.transitSocial = {
    enabled: false,
    channels: [],
    xBearerToken: SECRETS.xToken,
    filter: { minRelevanceScore: 25, includeKeywords: [], excludeKeywords: [], maxAgeHours: 72 },
  };
  return settings;
}

const leaked = (body: unknown) => {
  const text = JSON.stringify(body);
  return Object.entries(SECRETS)
    .filter(([, secret]) => text.includes(secret))
    .map(([name]) => name);
};

describe('Stored secrets never leave the server, not even for admin sessions', () => {
  let srv: IsolatedServer;
  let admin: string;

  beforeAll(async () => {
    srv = await startIsolatedServer({
      fixtures: { settings: settingsFixture(), profiles: createTestProfilesFixture() },
    });
    admin = await loginAsAdmin(srv, PASSWORD);
  });

  afterAll(async () => {
    await srv?.stop();
  });

  const storedSettings = () => readStored(srv.dataDir, 'settings.json') as ReturnType<typeof settingsFixture> & {
    hue: { apiKey: string };
    homeAssistant: { token: string };
    boschSmartHome: { systemPassword: string; clientKeyPem: string };
    bring: { password: string; accessToken: string; refreshToken: string };
    spotify: { clientSecret: string };
    youtube: { clientSecret: string };
    transitSocial: { xBearerToken: string };
  };

  it('GET /api/settings for the admin: no secret in plain text, only configuredSecrets flags', async () => {
    const res = await request(srv.baseUrl).get('/api/settings').set('Cookie', admin);
    expect(res.status).toBe(200);
    expect(leaked(res.body)).toEqual([]);
    expect(res.body.configuredSecrets).toMatchObject({
      hueApiKey: true,
      homeAssistantToken: true,
      boschSystemPassword: true,
      boschClientKeyPem: true,
      bringPassword: true,
      bringAccessToken: true,
      bringRefreshToken: true,
      spotifyClientSecret: true,
      youtubeClientSecret: true,
      transitXBearerToken: true,
    });
    expect(res.body.configuredSecrets.calendars['cal-google-oauth']).toEqual({
      password: false,
      clientSecret: true,
      accessToken: true,
      refreshToken: true,
    });
    expect(res.body.configuredSecrets.calendars['wu-test-1'].password).toBe(true);
    // Admins still edit the feed addresses
    const caldav = res.body.calendars.find((c: { id: string }) => c.id === 'cal-caldav');
    expect(caldav.url).toBe('https://dav.example.test/cal.ics');
    expect(caldav.password).toBe('');
  });

  it('GET /api/settings for a profile and for a guest: no secrets, no per-calendar flags', async () => {
    const kid = await loginAsProfile(srv, 'profile-kid', '1234');
    for (const cookie of [kid, undefined]) {
      const req = request(srv.baseUrl).get('/api/settings');
      const res = await (cookie ? req.set('Cookie', cookie) : req);
      expect(res.status).toBe(200);
      expect(leaked(res.body)).toEqual([]);
      expect(res.body.configuredSecrets.calendars).toEqual({});
    }
  });

  it('PUT /api/settings with the redacted form keeps every stored secret and answers without them', async () => {
    const before = storedSettings();
    const form = (await request(srv.baseUrl).get('/api/settings').set('Cookie', admin)).body;
    const res = await request(srv.baseUrl)
      .put('/api/settings')
      .set('Cookie', admin)
      .send({ ...form, dashboardPrefs: { ...form.dashboardPrefs, language: 'en' } });
    expect(res.status).toBe(200);
    expect(leaked(res.body)).toEqual([]);

    const after = storedSettings();
    expect(after.dashboardPrefs).toMatchObject({ language: 'en' });
    expect(after.hue.apiKey).toBe(SECRETS.hueKey);
    expect(after.homeAssistant.token).toBe(SECRETS.haToken);
    expect(after.boschSmartHome.systemPassword).toBe(SECRETS.boschPassword);
    expect(after.boschSmartHome.clientKeyPem).toContain(SECRETS.boschKey);
    expect(after.bring.password).toBe(SECRETS.bringPassword);
    expect(after.bring.accessToken).toBe(SECRETS.bringAccess);
    expect(after.bring.refreshToken).toBe(SECRETS.bringRefresh);
    expect(after.spotify.clientSecret).toBe(SECRETS.spotifySecret);
    expect(after.youtube.clientSecret).toBe(SECRETS.youtubeSecret);
    expect(after.transitSocial.xBearerToken).toBe(SECRETS.xToken);
    expect(after.calendars).toEqual(before.calendars);
  });

  it('a newly imported calendar of a known OAuth client inherits the stored client secret', async () => {
    const form = (await request(srv.baseUrl).get('/api/settings').set('Cookie', admin)).body;
    const res = await request(srv.baseUrl)
      .put('/api/settings')
      .set('Cookie', admin)
      .send({
        ...form,
        calendars: [
          ...form.calendars,
          {
            id: 'cal-google-second',
            name: 'Zweiter Kalender',
            type: 'google_oauth',
            enabled: false,
            color: '#22c55e',
            googleCalendarId: 'second@group.calendar.google.com',
            clientId: 'client-123.apps.googleusercontent.com',
            accessToken: 'fresh-access-from-the-popup',
          },
        ],
      });
    expect(res.status).toBe(200);
    expect(leaked(res.body)).toEqual([]);
    expect(JSON.stringify(res.body)).not.toContain('fresh-access-from-the-popup');
    const second = storedSettings().calendars.find((c) => c.id === 'cal-google-second')!;
    expect(second.clientSecret).toBe(SECRETS.googleClientSecret);
    expect(second.accessToken).toBe('fresh-access-from-the-popup');
  });

  it('snapshots carry calendar sources without credentials or feed URL, for every session', async () => {
    const kid = await loginAsProfile(srv, 'profile-kid', '1234');
    for (const cookie of [admin, kid, undefined]) {
      const req = request(srv.baseUrl).get('/api/snapshot');
      const res = await (cookie ? req.set('Cookie', cookie) : req);
      expect(res.status).toBe(200);
      expect(leaked(res.body)).toEqual([]);
      for (const source of [...res.body.calendarSources, ...(res.body.familyCalendarData?.calendarSources ?? [])]) {
        expect(source.url ?? '').toBe('');
      }
    }
    // The kid still sees the assigned timetable, just without its password
    const kidSnap = (await request(srv.baseUrl).get('/api/snapshot').set('Cookie', kid)).body;
    expect(kidSnap.calendarSources.map((s: { id: string }) => s.id)).toContain('wu-test-1');
  });

  it('settings test of a calendar falls back to the stored password when the form field is empty', async () => {
    let authorization = '';
    const feed = http.createServer((req, res) => {
      authorization = req.headers.authorization ?? '';
      res.setHeader('Content-Type', 'text/calendar');
      res.end(['BEGIN:VCALENDAR', 'VERSION:2.0', 'END:VCALENDAR'].join('\r\n'));
    });
    await new Promise<void>((resolve) => feed.listen(0, '127.0.0.1', () => resolve()));
    try {
      const url = `http://127.0.0.1:${(feed.address() as AddressInfo).port}/cal.ics`;
      const res = await request(srv.baseUrl)
        .post('/api/settings/test')
        .set('Cookie', admin)
        .send({ target: 'calendar', payload: { id: 'cal-caldav', type: 'caldav', url, username: 'dav-user', password: '' } });
      expect(res.status).toBe(200);
      expect(leaked(res.body)).toEqual([]);
      expect(authorization).toBe(`Basic ${Buffer.from(`dav-user:${SECRETS.caldavPassword}`).toString('base64')}`);
    } finally {
      await new Promise((resolve) => feed.close(resolve));
    }
  });
});
