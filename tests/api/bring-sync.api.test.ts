import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import {
  createMockBringSettings,
  createParentShoppingProfile,
  startMockBringServer,
  type MockBringServer,
} from '../helpers/mockBringServer.js';

/**
 * P1 regression: Bring! list did not load for non-admin profiles although settings.json
 * held valid credentials. Runs against an isolated server + local Bring! mock (never the real API).
 */
describe('Bring! sync (isolated server + local Bring! mock)', () => {
  let srv: IsolatedServer;
  let bring: MockBringServer;
  const INITIAL_REFRESH = 'mock-refresh-initial';

  const readDiskBring = async () => {
    const raw = await fs.readFile(path.join(srv.dataDir, 'settings.json'), 'utf8');
    return (JSON.parse(raw) as { bring: Record<string, string> }).bring;
  };

  let kidCookie: string;
  let parentCookie: string;

  beforeAll(async () => {
    bring = await startMockBringServer({
      initialRefreshToken: INITIAL_REFRESH,
      purchase: [{ name: 'Milch', specification: '1 L' }],
    });
    const profiles = createTestProfilesFixture();
    profiles.profiles.push(createParentShoppingProfile() as (typeof profiles.profiles)[number]);
    srv = await startIsolatedServer({
      env: { ONEHOME_BRING_API_BASE: bring.baseUrl },
      fixtures: {
        settings: {
          ...createTestSettingsFixture({ adminPassword: 'StrongPassword!2026' }),
          bring: createMockBringSettings(INITIAL_REFRESH),
        },
        profiles,
      },
    });
    kidCookie = await loginAsProfile(srv, 'profile-kid', '1234');
    parentCookie = await loginAsProfile(srv, 'profile-parent', '4321');
  });

  afterAll(async () => {
    await srv?.stop();
    await bring?.stop();
  });

  it('exposes bringConnected to non-admin profiles without leaking Bring! secrets', async () => {
    const res = await request(srv.baseUrl).get('/api/settings').set('Cookie', parentCookie);
    expect(res.status).toBe(200);
    expect(res.body.configuredSecrets?.bringConnected).toBe(true);
    expect(res.body.bring.accessToken).toBe('');
    expect(res.body.bring.refreshToken).toBe('');
    const bodyStr = JSON.stringify(res.body);
    expect(bodyStr).not.toContain('mock-access-stale');
    expect(bodyStr).not.toContain(INITIAL_REFRESH);
  });

  it('denies Bring! sync endpoints to guests and profiles without canEditShopping (403)', async () => {
    const guestReconcile = await request(srv.baseUrl).post('/api/bring/reconcile').send({});
    expect(guestReconcile.status).toBe(403);
    const guestSync = await request(srv.baseUrl)
      .post('/api/bring/sync')
      .send({ items: [{ name: 'Brot' }] });
    expect(guestSync.status).toBe(403);

    const kidReconcile = await request(srv.baseUrl)
      .post('/api/bring/reconcile')
      .set('Cookie', kidCookie)
      .send({});
    expect(kidReconcile.status).toBe(403);

    // Listing lists accepts raw credentials and persists tokens -> admin only
    const parentLists = await request(srv.baseUrl)
      .post('/api/bring/lists')
      .set('Cookie', parentCookie)
      .send({});
    expect(parentLists.status).toBe(403);

    // Denied calls must not have touched Bring!
    expect(bring.state.refreshCalls).toBe(0);
  });

  it('reconciles for a non-admin profile with canEditShopping and persists the refreshed token', async () => {
    const res = await request(srv.baseUrl)
      .post('/api/bring/reconcile')
      .set('Cookie', parentCookie)
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    const names = (res.body.shoppingList as Array<{ name: string }>).map((i) => i.name);
    expect(names).toContain('Milch');

    const disk = await readDiskBring();
    expect(disk.accessToken).toMatch(/^mock-access-\d+$/);
    expect(bring.state.validAccessTokens.has(disk.accessToken)).toBe(true);
    expect(bring.state.validRefreshTokens.has(disk.refreshToken)).toBe(true);
  });

  it('persists a rotated refresh token even when the list fetch fails afterwards, and logs the failure', async () => {
    bring.revokeAllAccessTokens();
    bring.state.failListFetch = true;

    const failed = await request(srv.baseUrl)
      .post('/api/bring/reconcile')
      .set('Cookie', parentCookie)
      .send({});
    expect(failed.status).toBe(200);
    expect(failed.body.ok).toBe(false);
    expect(failed.body.error).toContain('HTTP 500');

    // The single-use refresh token was consumed by Bring!; the new one must be on disk
    const disk = await readDiskBring();
    expect(bring.state.validRefreshTokens.has(disk.refreshToken)).toBe(true);
    expect(bring.state.validAccessTokens.has(disk.accessToken)).toBe(true);

    // Failure is visible in stdout (docker logs) without leaking tokens
    expect(srv.getLogs()).toContain('[bring] sync failed');
    expect(srv.getLogs()).not.toContain(disk.refreshToken);

    // Recovery: next sync works with the persisted tokens (no re-login needed)
    bring.state.failListFetch = false;
    const recovered = await request(srv.baseUrl)
      .post('/api/bring/reconcile')
      .set('Cookie', parentCookie)
      .send({});
    expect(recovered.body.ok).toBe(true);
    expect(srv.getLogs()).toContain('[bring] sync recovered');
  });
});
