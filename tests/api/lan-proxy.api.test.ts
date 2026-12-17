import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';

const PASSWORD = 'StrongPassword!2026';

function encodeOrigin(origin: string): string {
  return Buffer.from(origin, 'utf8').toString('base64url');
}

describe('LAN / Embedded Web Proxy API authorization & SSRF guardrails', () => {
  let srv: IsolatedServer;

  beforeAll(async () => {
    const settings = createTestSettingsFixture({ adminPassword: PASSWORD });
    settings.network = {
      ...settings.network,
      customServices: [
        {
          id: 'svc-lan-router',
          name: 'Test Router',
          url: 'http://192.168.1.1',
          category: 'Netzwerk',
          icon: 'router',
          description: 'Test LAN service',
        },
      ],
    };
    srv = await startIsolatedServer({
      fixtures: {
        settings,
        profiles: createTestProfilesFixture(),
      },
    });
  });

  afterAll(async () => {
    await srv?.stop();
  });

  it('blocks unauthenticated guests from both private LAN and public external proxy targets', async () => {
    const lanRes = await request(srv.baseUrl).get(`/api/lan-proxy/${encodeOrigin('http://192.168.1.1')}/`);
    expect(lanRes.status).toBe(403);

    const extRes = await request(srv.baseUrl).get(`/api/lan-proxy/${encodeOrigin('https://example.com')}/`);
    expect(extRes.status).toBe(403);
  });

  it('blocks signed-in profiles without canViewServices from configured and unconfigured LAN targets', async () => {
    const kidCookie = await loginAsProfile(srv, 'profile-kid', '1234');

    const configuredLanRes = await request(srv.baseUrl)
      .get(`/api/lan-proxy/${encodeOrigin('http://192.168.1.1')}/`)
      .set('Cookie', kidCookie);
    expect(configuredLanRes.status).toBe(403);

    const unconfiguredLanRes = await request(srv.baseUrl)
      .get(`/api/lan-proxy/${encodeOrigin('http://192.168.99.99')}/`)
      .set('Cookie', kidCookie);
    expect(unconfiguredLanRes.status).toBe(403);
  });

  it('blocks loopback, cloud metadata, unconfigured private LAN, and non-HTTP protocols even for admins', async () => {
    const adminCookie = await loginAsAdmin(srv, PASSWORD);
    const blockedOrigins = [
      srv.baseUrl,
      'http://127.0.0.1:3100',
      'http://localhost:3100',
      'http://[::1]:3100',
      'http://169.254.169.254',
      'http://192.168.99.99',
      'http://unconfigured.local',
      'file:///etc/passwd',
      'ftp://example.com',
    ];

    for (const origin of blockedOrigins) {
      const res = await request(srv.baseUrl)
        .get(`/api/lan-proxy/${encodeOrigin(origin)}/`)
        .set('Cookie', adminCookie);
      expect(res.status, `expected 403 for ${origin}`).toBe(403);
    }
  });
});
