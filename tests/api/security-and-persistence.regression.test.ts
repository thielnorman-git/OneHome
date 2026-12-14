import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import {
  createTestProfilesFixture,
  createTestSettingsFixture,
} from '../helpers/fixtures.js';

// Minimal valid 1x1 PNG (67 bytes) for upload magic-byte validation
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

/**
 * Security & Persistence Regression Suite (Phase 1 — No production code modified yet).
 *
 * Each `it.fails(...)` documents a confirmed vulnerability or persistence bug from
 * SECURITY_REVIEW.md and PROJECT_FREEZE.md. Once fixed in Phase 2, Vitest will flag
 * the passing test so it can be promoted from `it.fails` to `it`.
 */
describe('Security & Persistence Regressions (Isolated Subprocess)', () => {
  let srv: IsolatedServer;
  const adminLogin = () => loginAsAdmin(srv, 'StrongPassword!2026');

  beforeAll(async () => {
    srv = await startIsolatedServer({
      fixtures: {
        settings: createTestSettingsFixture({
          adminPassword: 'StrongPassword!2026',
          includeSecretStub: true,
        }),
        profiles: createTestProfilesFixture(),
      },
    });
  });

  afterAll(async () => {
    await srv.stop();
  });

  it(
    'SECURITY [A01/A07]: blocks ?admin=1 and x-onehome-admin bypass when no admin is logged in',
    async () => {
      const res = await request(srv.baseUrl)
        .get('/api/admin/todo-lists?admin=1')
        .set('x-onehome-admin', '1');
      expect([401, 403]).toContain(res.status);
    }
  );

  it(
    'SECURITY [A01]: blocks unauthenticated guest on PUT /api/settings and POST /api/settings/test (requireAdminProfile)',
    async () => {
      const putRes = await request(srv.baseUrl)
        .put('/api/settings')
        .send({ language: 'en' });
      expect([401, 403]).toContain(putRes.status);

      const testRes = await request(srv.baseUrl)
        .post('/api/settings/test')
        .send({ target: 'homeAssistant', payload: { url: 'http://127.0.0.1:8123', token: 'x' } });
      expect([401, 403]).toContain(testRes.status);
    }
  );

  it(
    'SECURITY [A01/A02]: redacts plaintext secrets on unauthenticated GET /api/settings',
    async () => {
      const res = await request(srv.baseUrl).get('/api/settings');
      expect(res.status).toBe(200);
      const bodyStr = JSON.stringify(res.body);
      expect(bodyStr).not.toContain('TEST_SUPER_SECRET_HA_TOKEN_12345');
      expect(bodyStr).not.toContain('TEST_HUE_SECRET_KEY_999');
      expect(bodyStr).not.toContain('TEST_WEBUNTIS_PW');
    }
  );

  it(
    'SECURITY [A03]: rejects unauthenticated and invalid ffmpegPath execution in POST /api/cameras/test',
    async () => {
      const unauthRes = await request(srv.baseUrl)
        .post('/api/cameras/test')
        .send({
          url: 'rtsp://127.0.0.1:554/stream',
          ffmpegPath: 'nonexistent-test-binary-check',
        });
      expect([401, 403]).toContain(unauthRes.status);

      const badBinRes = await request(srv.baseUrl)
        .post('/api/cameras/test')
        .set('Cookie', await adminLogin())
        .send({
          url: 'rtsp://127.0.0.1:554/stream',
          ffmpegPath: '/bin/sh',
        });
      expect(badBinRes.status).toBe(400);
    }
  );

  it(
    'SECURITY [A10]: blocks unauthenticated and loopback SSRF via /api/lan-proxy/*',
    async () => {
      const encodedOrigin = Buffer.from(srv.baseUrl).toString('base64url');
      const unauthRes = await request(srv.baseUrl).get(`/api/lan-proxy/${encodedOrigin}/api/health`);
      expect([401, 403]).toContain(unauthRes.status);

      const authLoopbackRes = await request(srv.baseUrl)
        .get(`/api/lan-proxy/${encodedOrigin}/api/health`)
        .set('Cookie', await adminLogin());
      expect([400, 403]).toContain(authLoopbackRes.status);
    }
  );

  it(
    'PERSISTENCE [server/index.ts:3623]: uploading and deleting a profile background preserves existing avatar file and URLs',
    async () => {
      // 1. Upload avatar
      const avatarRes = await request(srv.baseUrl)
        .post('/api/profiles/profile-admin/avatar')
        .set('Cookie', await loginAsProfile(srv, 'profile-admin'))
        .send({ dataUrl: TINY_PNG_DATA_URL });
      expect(avatarRes.status).toBe(200);
      expect(avatarRes.body.profile.avatarImageUrl).toContain('/api/profile-avatars/');

      const avatarDir = path.join(srv.dataDir, 'profile-avatars');
      const beforeFiles = await fs.readdir(avatarDir);
      expect(beforeFiles.some((f) => f.includes('profile-admin'))).toBe(true);

      // 2. Upload background
      const bgRes = await request(srv.baseUrl)
        .post('/api/profiles/profile-admin/background')
        .set('Cookie', await loginAsProfile(srv, 'profile-admin'))
        .send({ dataUrl: TINY_PNG_DATA_URL });
      expect(bgRes.status).toBe(200);
      expect(bgRes.body.profile.backgroundImageUrl).toContain('/api/profile-backgrounds/');
      expect(bgRes.body.profile.avatarImageUrl).toContain('/api/profile-avatars/');

      // 3. Avatar file must still exist on disk after background upload
      const afterUploadFiles = await fs.readdir(avatarDir);
      expect(afterUploadFiles.some((f) => f.includes('profile-admin'))).toBe(true);

      // 4. Delete background — avatar file and avatarImageUrl must remain intact
      const delBgRes = await request(srv.baseUrl)
        .delete('/api/profiles/profile-admin/background')
        .set('Cookie', await loginAsProfile(srv, 'profile-admin'));
      expect(delBgRes.status).toBe(200);
      expect(delBgRes.body.profile.avatarImageUrl).toContain('/api/profile-avatars/');

      const afterDeleteFiles = await fs.readdir(avatarDir);
      expect(afterDeleteFiles.some((f) => f.includes('profile-admin'))).toBe(true);
    }
  );

  it(
    'PERSISTENCE [server/index.ts:2030-2041]: PUT /api/hub preserves manualDevices in hub.json',
    async () => {
      const cookie = await adminLogin();
      const addRes = await request(srv.baseUrl)
        .post('/api/devices/manual')
        .set('Cookie', cookie)
        .send({ name: 'Test Printer', ip: '192.168.178.222', category: 'printer' });
      expect([200, 201]).toContain(addRes.status);

      const hubBefore = await request(srv.baseUrl)
        .get('/api/hub')
        .set('Cookie', cookie);
      expect(hubBefore.status).toBe(200);

      // Save hub (e.g. shopping list update)
      const putRes = await request(srv.baseUrl)
        .put('/api/hub')
        .set('Cookie', cookie)
        .send({ ...hubBefore.body, shoppingList: [] });
      expect(putRes.status).toBe(200);

      const rawHub = JSON.parse(await fs.readFile(path.join(srv.dataDir, 'hub.json'), 'utf8'));
      expect(Array.isArray(rawHub.manualDevices)).toBe(true);
      expect(rawHub.manualDevices.some((d: any) => d.ip === '192.168.178.222')).toBe(true);
    }
  );

  it(
    'SECURITY [P1/XSS]: OAuth callbacks escape error HTML and restrict postMessage to window.location.origin',
    async () => {
      const xssPayload = '<img src=x onerror=alert(1)>';
      for (const route of [
        `/api/google/oauth/callback?error=${encodeURIComponent(xssPayload)}`,
        `/api/spotify/callback?error=${encodeURIComponent(xssPayload)}`,
      ]) {
        const res = await request(srv.baseUrl).get(route);
        expect(res.status).toBe(200);
        expect(res.text).not.toContain(xssPayload);
        expect(res.text).toContain('&lt;img src=x onerror=alert(1)&gt;');
        expect(res.text).toContain('window.location.origin');
        expect(res.text).not.toContain(", '*')");
      }
      // Orphaned YouTube OAuth callback has been removed
      const removedRes = await request(srv.baseUrl).get('/api/youtube/oauth/callback');
      expect(removedRes.status).toBe(404);
    }
  );

  it(
    'SECURITY [P1/Crypto]: legacy SHA-256 admin password and profile PIN verify and lazy-upgrade to salted scrypt',
    async () => {
      // Fixture starts with legacy unsalted SHA-256 hashes
      const unlockRes = await request(srv.baseUrl)
        .post('/api/admin/auth/unlock')
        .send({ password: 'StrongPassword!2026' });
      expect(unlockRes.status).toBe(200);

      const settingsDisk = JSON.parse(
        await fs.readFile(path.join(srv.dataDir, 'settings.json'), 'utf8')
      );
      expect(settingsDisk.dashboardPrefs.adminPasswordHash).toMatch(/^scrypt\$v1\$/);

      // Forged static cookie `oh_admin_session=1` must NOT grant admin even while a real session is active
      const forgedRes = await request(srv.baseUrl)
        .get('/api/admin/todo-lists')
        .set('Cookie', 'oh_admin_session=1');
      expect(forgedRes.status).toBe(403);

      // Logout cleanly
      await request(srv.baseUrl).post('/api/admin/auth/logout');

      // Verify legacy SHA-256 PIN upgrades to scrypt
      const pinRes = await request(srv.baseUrl)
        .post('/api/profiles/profile-kid/verify-pin')
        .send({ pin: '1234' });
      expect(pinRes.status).toBe(200);

      const profilesDisk = JSON.parse(
        await fs.readFile(path.join(srv.dataDir, 'profiles.json'), 'utf8')
      );
      const kid = profilesDisk.profiles.find((p: any) => p.id === 'profile-kid');
      expect(kid.pinHash).toMatch(/^scrypt\$v1\$/);
    }
  );

  it(
    'SECURITY [A01/A07]: POST /api/session/profile never hands the admin session to a client without the admin cookie',
    async () => {
      const unlock = await request(srv.baseUrl)
        .post('/api/admin/auth/unlock')
        .send({ password: 'StrongPassword!2026' });
      expect(unlock.status).toBe(200);
      const setCookies = (res: request.Response): string[] =>
        ([] as string[]).concat(res.headers['set-cookie'] ?? []);
      const adminCookie = setCookies(unlock)
        .find((c) => c.startsWith('oh_admin_session='))!
        .split(';')[0];
      const select = (body: object, cookie?: string) => {
        const req = request(srv.baseUrl).post('/api/session/profile');
        if (cookie) req.set('Cookie', cookie);
        return req.send(body);
      };
      const adminStatus = async () =>
        (await request(srv.baseUrl).get('/api/admin/todo-lists').set('Cookie', adminCookie)).status;

      // A second client without (or with a forged) admin cookie, while the admin is logged in elsewhere
      for (const cookie of [undefined, 'oh_admin_session=1']) {
        for (const body of [{}, { profileId: '' }, { profileId: 'profile-admin' }, { profileId: 'profile-kid', pin: '1234' }]) {
          const res = await select(body, cookie);
          expect(res.status).toBe(200);
          expect(res.body.isAdmin).toBe(false);
          expect(setCookies(res).filter((c) => /^oh_admin_session=[^;]/.test(c))).toEqual([]);
        }
      }
      // ... and it must not log the real admin out either
      expect(await adminStatus()).toBe(200);

      // The client owning the session keeps it for guest and admin-capable profiles
      for (const body of [{}, { profileId: 'profile-admin' }]) {
        const res = await select(body, adminCookie);
        expect(res.body.isAdmin).toBe(true);
        expect(setCookies(res).some((c) => c.startsWith(`${adminCookie};`))).toBe(true);
      }

      // Switching that client to a profile without admin access ends the session
      const toKid = await select({ profileId: 'profile-kid', pin: '1234' }, adminCookie);
      expect(toKid.body.isAdmin).toBe(false);
      expect(await adminStatus()).toBe(403);
    }
  );

  it(
    'SECURITY [P1/RBAC]: blocks unauthenticated control/admin endpoints and cross-profile personal edits',
    async () => {
      expect((await request(srv.baseUrl).post('/api/scan')).status).toBe(403);
      expect((await request(srv.baseUrl).post('/api/smarthome/ent-1/toggle')).status).toBe(403);
      expect((await request(srv.baseUrl).post('/api/devices/dev-1/wol')).status).toBe(403);
      expect((await request(srv.baseUrl).post('/api/automations/rule-1/run')).status).toBe(403);
      expect(
        (await request(srv.baseUrl).post('/api/profiles').send({ name: 'Rogue', role: 'admin' }))
          .status
      ).toBe(403);
      expect((await request(srv.baseUrl).delete('/api/profiles/profile-kid')).status).toBe(403);
      expect(
        (
          await request(srv.baseUrl)
            .patch('/api/profiles/profile-admin/personal')
            .set('Cookie', await loginAsProfile(srv, 'profile-kid', '1234'))
            .send({ mealWishes: ['hacked'] })
        ).status
      ).toBe(403);
    }
  );

  it(
    'SECURITY [P1/SSE]: /api/events filters initial snapshot for unauthenticated guest clients',
    async () => {
      const controller = new AbortController();
      const res = await fetch(`${srv.baseUrl}/api/events`, { signal: controller.signal });
      expect(res.status).toBe(200);
      const reader = res.body!.getReader();
      const { value } = await reader.read();
      controller.abort();
      const text = new TextDecoder().decode(value);
      expect(text).toContain('event: snapshot');
      const dataLine = text.split('\n').find((l) => l.startsWith('data: '));
      expect(dataLine).toBeTruthy();
      const parsed = JSON.parse(dataLine!.slice('data: '.length));
      // Guest SSE must not receive private calendar sources or devices
      expect(parsed.calendarSources).toEqual([]);
      expect(parsed.devices).toEqual([]);
    }
  );

  it(
    'PERSISTENCE [Dashboard Grid]: non-admin profile can save its own overview widget sizes via PUT /api/overview-layout without admin rights',
    async () => {
      // Unauthenticated guest cannot overwrite server settings
      const guestRes = await request(srv.baseUrl)
        .put('/api/overview-layout')
        .send({ layout: { order: ['weather'], hidden: [], sizes: { weather: 'sm' } } });
      expect(guestRes.status).toBe(403);

      // Non-admin member profile saves its own widget size (cannot spoof another profileKey)
      const memberRes = await request(srv.baseUrl)
        .put('/api/overview-layout')
        .set('Cookie', await loginAsProfile(srv, 'profile-kid', '1234'))
        .send({
          profileKey: 'profile-admin',
          layout: {
            order: ['weather', 'calendars'],
            hidden: [],
            sizes: { weather: 'sm', calendars: 'lg' },
          },
        });
      expect(memberRes.status).toBe(200);
      expect(memberRes.body.profileKey).toBe('profile-kid');
      expect(memberRes.body.layout.sizes).toEqual({ weather: 'sm', calendars: 'lg' });

      // Persisted cleanly in GET /api/settings under profile-kid (and profile-admin untouched)
      const settingsRes = await request(srv.baseUrl).get('/api/settings');
      expect(settingsRes.status).toBe(200);
      expect(settingsRes.body.dashboardPrefs.profileOverviewLayouts['profile-kid']?.sizes).toEqual({
        weather: 'sm',
        calendars: 'lg',
      });
      expect(settingsRes.body.dashboardPrefs.profileOverviewLayouts['profile-admin']).toBeUndefined();
    }
  );

  it(
    'PERSISTENCE [Secret Preservation]: PUT /api/settings with redacted/empty or placeholder secrets never overwrites existing hue.apiKey, boschSmartHome.clientKeyPem, or other secrets',
    async () => {
      // 1. Fetch redacted settings (as unauthenticated client) — secrets are "" while configuredSecrets flags are true
      const redactedRes = await request(srv.baseUrl).get('/api/settings');
      expect(redactedRes.status).toBe(200);
      expect(redactedRes.body.hue.apiKey).toBe('');
      expect(redactedRes.body.boschSmartHome.clientKeyPem).toBe('');
      expect(redactedRes.body.boschSmartHome.systemPassword).toBe('');
      expect(redactedRes.body.homeAssistant.token).toBe('');
      expect(redactedRes.body.configuredSecrets?.hueApiKey).toBe(true);
      expect(redactedRes.body.configuredSecrets?.boschClientKeyPem).toBe(true);

      // 2. Admin modifies a harmless field on the redacted payload (plus sends '***' placeholder) and saves via PUT /api/settings
      const modifiedPayload = {
        ...redactedRes.body,
        dashboardPrefs: {
          ...redactedRes.body.dashboardPrefs,
          language: 'en',
        },
        homeAssistant: {
          ...redactedRes.body.homeAssistant,
          token: '***',
        },
      };

      const putRes = await request(srv.baseUrl)
        .put('/api/settings')
        .set('Cookie', await adminLogin())
        .send(modifiedPayload);
      expect(putRes.status).toBe(200);
      expect(putRes.body.settings.dashboardPrefs.language).toBe('en');
      // adminPasswordHash is never echoed back to clients
      expect(putRes.body.settings.dashboardPrefs.adminPasswordHash).toBe('');

      // 3. Verify on-disk settings.json preserved ALL existing secrets intact
      const diskSettings = JSON.parse(
        await fs.readFile(path.join(srv.dataDir, 'settings.json'), 'utf8')
      );
      expect(diskSettings.dashboardPrefs.language).toBe('en');
      expect(diskSettings.hue.apiKey).toBe('TEST_HUE_SECRET_KEY_999');
      expect(diskSettings.boschSmartHome.clientKeyPem).toContain('TEST_BOSCH_KEY_PEM');
      expect(diskSettings.boschSmartHome.systemPassword).toBe('TEST_BOSCH_SYS_PW_777');
      expect(diskSettings.homeAssistant.token).toBe('TEST_SUPER_SECRET_HA_TOKEN_12345');
      expect(diskSettings.dashboardPrefs.adminPasswordHash).toBeTruthy();
      const webUntisCal = diskSettings.calendars.find((c: any) => c.id === 'wu-test-1');
      expect(webUntisCal?.password).toBe('TEST_WEBUNTIS_PW');
      expect(diskSettings.configuredSecrets).toBeUndefined();
    }
  );

  it(
    'PERSISTENCE [Profile Ordering]: PUT /api/profiles/reorder requires admin, persists order in profiles.json, and reflects in GET /api/profiles',
    async () => {
      // Guest and non-admin cannot reorder
      const guestRes = await request(srv.baseUrl)
        .put('/api/profiles/reorder')
        .send({ orderedIds: ['profile-kid', 'profile-admin'] });
      expect(guestRes.status).toBe(403);

      const kidRes = await request(srv.baseUrl)
        .put('/api/profiles/reorder')
        .set('Cookie', await loginAsProfile(srv, 'profile-kid', '1234'))
        .send({ orderedIds: ['profile-kid', 'profile-admin'] });
      expect(kidRes.status).toBe(403);

      // Admin reorders profiles
      const cookie = await adminLogin();
      const reorderRes = await request(srv.baseUrl)
        .put('/api/profiles/reorder')
        .set('Cookie', cookie)
        .send({ orderedIds: ['profile-kid', 'profile-admin'] });
      expect(reorderRes.status).toBe(200);
      expect(reorderRes.body.profiles.map((p: any) => p.id)).toEqual([
        'profile-kid',
        'profile-admin',
      ]);

      // Verify GET /api/profiles and disk profiles.json preserve exact order
      const listRes = await request(srv.baseUrl).get('/api/profiles');
      expect(listRes.body.profiles.map((p: any) => p.id)).toEqual([
        'profile-kid',
        'profile-admin',
      ]);
      const profilesDisk = JSON.parse(
        await fs.readFile(path.join(srv.dataDir, 'profiles.json'), 'utf8')
      );
      expect(profilesDisk.profiles.map((p: any) => p.id)).toEqual([
        'profile-kid',
        'profile-admin',
      ]);

      // Restore original order
      await request(srv.baseUrl)
        .put('/api/profiles/reorder')
        .set('Cookie', cookie)
        .send({ orderedIds: ['profile-admin', 'profile-kid'] });
    }
  );

  it(
    'UX [Chefkoch Search Pagination]: defaults to limit=24 and clamps limit/offset safely',
    async () => {
      const defRes = await request(srv.baseUrl).get('/api/recipes/chefkoch/search?q=');
      expect(defRes.status).toBe(200);
      expect(defRes.body.limit).toBe(24);
      expect(defRes.body.offset).toBe(0);
      expect(defRes.body.hasMore).toBe(false);

      const clampedRes = await request(srv.baseUrl).get(
        '/api/recipes/chefkoch/search?q=&limit=999&offset=24'
      );
      expect(clampedRes.status).toBe(200);
      expect(clampedRes.body.limit).toBe(48);
      expect(clampedRes.body.offset).toBe(24);
    }
  );
});
