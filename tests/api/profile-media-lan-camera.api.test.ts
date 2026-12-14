import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createCameraProfiles, createTestCameraSettings, fakeJpeg, TEST_SUBNET } from '../helpers/mediaFixtures.js';

const PASSWORD = 'MediaLanCamera!2026';
const MB = 1024 * 1024;

describe('profile media, manual devices and shared cameras', () => {
  let srv: IsolatedServer;
  let admin: string;
  const cookies: Record<string, string> = {};

  beforeAll(async () => {
    srv = await startIsolatedServer({
      fixtures: {
        settings: {
          ...createTestSettingsFixture({ adminPassword: PASSWORD }),
          customSubnet: TEST_SUBNET,
          cameras: createTestCameraSettings(),
        },
        profiles: createCameraProfiles(),
      },
    });
    admin = await loginAsAdmin(srv, PASSWORD);
    cookies.kid = await loginAsProfile(srv, 'profile-kid', '1234');
    cookies.parent = await loginAsProfile(srv, 'profile-parent', '4321');
    cookies.parentlock = await loginAsProfile(srv, 'profile-kid-parentlock', '1234');
    cookies.adminlock = await loginAsProfile(srv, 'profile-kid-adminlock', '1234');
  });

  afterAll(async () => {
    await srv?.stop();
  });

  const call = (url: string, cookie: string, method = 'GET', body?: unknown) =>
    fetch(`${srv.baseUrl}${url}`, {
      method,
      headers: { Cookie: cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });

  const image = (size: number) => ({ dataUrl: `data:image/jpeg;base64,${fakeJpeg(size).toString('base64')}` });

  describe.each(['avatar', 'background'])('%s upload', (kind) => {
    it('accepts an image above 1 MB for the own profile and serves it', async () => {
      const res = await call(`/api/profiles/profile-kid/${kind}`, cookies.kid, 'POST', image(2 * MB));
      expect(res.status).toBe(200);
      const body = (await res.json()) as { profile: { avatarImageUrl?: string; backgroundImageUrl?: string } };
      const url = kind === 'avatar' ? body.profile.avatarImageUrl! : body.profile.backgroundImageUrl!;
      const served = await fetch(`${srv.baseUrl}${url}`);
      expect((await served.arrayBuffer()).byteLength).toBe(2 * MB);
    });

    it("refuses another profile's image and guests", async () => {
      expect((await call(`/api/profiles/profile-parent/${kind}`, cookies.kid, 'POST', image(2 * MB))).status).toBe(403);
      expect((await call(`/api/profiles/profile-kid/${kind}`, '', 'POST', image(2 * MB))).status).toBe(403);
    });

    it('still enforces the 3 MB limit', async () => {
      const res = await call(`/api/profiles/profile-kid/${kind}`, cookies.kid, 'POST', image(3 * MB + 10));
      expect(res.status).toBe(400);
    });
  });

  it('keeps the 1 MB body limit on other routes', async () => {
    const res = await call('/api/session/profile', '', 'POST', { profileId: 'x'.repeat(2 * MB) });
    expect(res.status).toBe(413);
  });

  it('refuses a manual device outside the subnet with a clear message', async () => {
    const res = await call('/api/devices/manual', admin, 'POST', { name: 'Fremd', ip: '10.0.0.5' });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain(`außerhalb des gescannten Subnetzes ${TEST_SUBNET}`);
    const snapshot = (await (await call('/api/snapshot', admin)).json()) as { devices: Array<{ ip: string }> };
    expect(snapshot.devices.some((d) => d.ip === '10.0.0.5')).toBe(false);
  });

  it('lists a manual device inside the subnet', async () => {
    const res = await call('/api/devices/manual', admin, 'POST', { name: 'Drucker', ip: '192.168.50.20' });
    expect(res.status).toBe(200);
    const snapshot = (await (await call('/api/snapshot', admin)).json()) as { devices: Array<{ ip: string }> };
    expect(snapshot.devices.map((d) => d.ip)).toContain('192.168.50.20');
  });

  describe('camera access', () => {
    const ALL = ['cam-shared', 'cam-parents', 'cam-family', 'cam-admin'];

    /** Every route that shows pictures of a camera. */
    const viewRoutes = (id: string) => [
      `/api/cameras/${id}/live.mp4`,
      `/api/cameras/${id}/stream`,
      `/api/cameras/${id}/snapshot`,
      `/api/cameras/${id}/recordings`,
      `/api/cameras/${id}/recordings/none.mp4`,
      `/api/cameras/${id}/motion/snapshots`,
      `/api/cameras/${id}/motion/snapshots/none.jpg`,
    ];
    /** The same without the routes that would start ffmpeg when access is granted. */
    const harmlessRoutes = (id: string) => viewRoutes(id).slice(3);

    const listed = async (cookie: string) => {
      const res = await call('/api/cameras', cookie);
      if (res.status !== 200) return res.status;
      return ((await res.json()) as { cameras: Array<{ config: { id: string; mainStreamUrl: string } }> }).cameras.map(
        (c) => {
          expect(c.config.mainStreamUrl).toBe('');
          return c.config.id;
        }
      );
    };

    it.each([
      ['kid', ['cam-shared']],
      ['parent', ['cam-parents']],
    ])('%s sees exactly the camera that names the profile', async (who, expected) => {
      expect(await listed(cookies[who])).toEqual(expected);
      for (const id of expected) {
        for (const route of harmlessRoutes(id)) {
          expect([200, 404], route).toContain((await call(route, cookies[who])).status);
        }
      }
      for (const id of ALL.filter((c) => !expected.includes(c))) {
        for (const route of viewRoutes(id)) expect((await call(route, cookies[who])).status, route).toBe(403);
      }
    });

    it.each(['parentlock', 'adminlock', 'guest'])('%s gets no camera, neither in the list nor by route', async (who) => {
      const cookie = cookies[who] ?? '';
      expect(await listed(cookie)).toBe(403);
      for (const id of ALL) {
        for (const route of viewRoutes(id)) expect((await call(route, cookie)).status, route).toBe(403);
      }
    });

    it('grants watching only, not recording or deleting', async () => {
      expect((await call('/api/cameras/cam-shared/recording/start', cookies.kid, 'POST')).status).toBe(403);
      expect((await call('/api/cameras/cam-shared/recording/stop', cookies.kid, 'POST')).status).toBe(403);
      expect((await call('/api/cameras/cam-shared/motion/snapshots', cookies.kid, 'DELETE')).status).toBe(403);
    });
  });
});
