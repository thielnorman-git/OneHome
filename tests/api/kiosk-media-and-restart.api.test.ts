import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createParentShoppingProfile, createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import { fakeJpeg } from '../helpers/mediaFixtures.js';

const PASSWORD = 'KioskMediaRestart!2026';

function fakePng(size = 64): Buffer {
  const buf = Buffer.alloc(Math.max(16, size), 0x11);
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return buf;
}

function fakeWebp(size = 64): Buffer {
  const buf = Buffer.alloc(Math.max(16, size), 0x22);
  buf.write('RIFF', 0, 'ascii');
  buf.write('WEBP', 8, 'ascii');
  return buf;
}

describe('kiosk media library and system restart API', () => {
  let srv: IsolatedServer;
  let adminCookie: string;
  let parentCookie: string;

  beforeAll(async () => {
    const profiles = createTestProfilesFixture();
    profiles.profiles.push(createParentShoppingProfile() as (typeof profiles.profiles)[number]);
    srv = await startIsolatedServer({
      env: { ONEHOME_DISABLE_PROCESS_EXIT: '1' },
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: PASSWORD }),
        profiles,
      },
    });
    adminCookie = await loginAsAdmin(srv, PASSWORD);
    parentCookie = await loginAsProfile(srv, 'profile-parent', '4321');
  });

  afterAll(async () => {
    await srv?.stop();
  });

  const call = (url: string, cookie: string, method = 'GET', body?: unknown) =>
    fetch(`${srv.baseUrl}${url}`, {
      method,
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  it('rejects kiosk media mutations for guests and non-admin profiles', async () => {
    const payload = { dataUrl: `data:image/jpeg;base64,${fakeJpeg(128).toString('base64')}`, name: 'Test' };
    for (const cookie of ['', parentCookie]) {
      expect((await call('/api/kiosk/media', cookie, 'POST', payload)).status).toBe(403);
      expect((await call('/api/kiosk/media/reorder', cookie, 'PUT', { orderedIds: [] })).status).toBe(403);
      expect((await call('/api/kiosk/media/nope', cookie, 'PATCH', { frameEnabled: false })).status).toBe(403);
      expect((await call('/api/kiosk/media/nope', cookie, 'DELETE')).status).toBe(403);
    }
  });

  it('validates upload format, magic bytes, and size limits', async () => {
    // Disallowed SVG
    const svg = await call('/api/kiosk/media', adminCookie, 'POST', {
      dataUrl: `data:image/svg+xml;base64,${Buffer.from('<svg></svg>').toString('base64')}`,
    });
    expect(svg.status).toBe(400);

    // Spoofed MIME (PNG header declared as JPEG)
    const spoofed = await call('/api/kiosk/media', adminCookie, 'POST', {
      dataUrl: `data:image/jpeg;base64,${fakePng(64).toString('base64')}`,
    });
    expect(spoofed.status).toBe(400);

    // Oversized image (> 10 MB) returns JSON error (never an HTML page)
    const huge = await call('/api/kiosk/media', adminCookie, 'POST', {
      dataUrl: `data:image/jpeg;base64,${fakeJpeg(10 * 1024 * 1024 + 32).toString('base64')}`,
    });
    expect([400, 413]).toContain(huge.status);
    expect(huge.headers.get('content-type') ?? '').toContain('application/json');
    const hugeJson = (await huge.json()) as { ok: boolean; error?: string };
    expect(hugeJson.ok).toBe(false);
    expect(hugeJson.error).toBeTruthy();
  });

  it('supports upload, serve, path-traversal protection, frame toggle, rename, reorder and delete', async () => {
    const up1 = await call('/api/kiosk/media', adminCookie, 'POST', {
      dataUrl: `data:image/jpeg;base64,${fakeJpeg(256).toString('base64')}`,
      name: '../../Urlaub.jpg',
    });
    expect(up1.status).toBe(201);
    const j1 = (await up1.json()) as { ok: boolean; item: { id: string; filename: string; name: string; frameEnabled: boolean; url: string } };
    expect(j1.ok).toBe(true);
    expect(j1.item.frameEnabled).toBe(true);
    expect(j1.item.filename).toMatch(/^kiosk-[a-zA-Z0-9_-]+\.jpg$/);
    expect(j1.item.name).not.toContain('/');

    const up2 = await call('/api/kiosk/media', adminCookie, 'POST', {
      dataUrl: `data:image/png;base64,${fakePng(128).toString('base64')}`,
      name: 'Berge',
    });
    expect(up2.status).toBe(201);
    const j2 = (await up2.json()) as { item: { id: string } };

    const up3 = await call('/api/kiosk/media', adminCookie, 'POST', {
      dataUrl: `data:image/webp;base64,${fakeWebp(128).toString('base64')}`,
      name: 'Strand',
    });
    expect(up3.status).toBe(201);
    const j3 = (await up3.json()) as { item: { id: string } };

    // Serve file publicly for screensaver
    const fileRes = await call(j1.item.url, '');
    expect(fileRes.status).toBe(200);
    expect(fileRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(fileRes.headers.get('content-type')).toBe('image/jpeg');

    // Path traversal & invalid filename rejection
    expect((await call('/api/kiosk/media/files/..%2Fonehome.db', '')).status).toBe(400);
    expect((await call('/api/kiosk/media/files/not-valid.jpg', '')).status).toBe(400);
    expect((await call('/api/kiosk/media/files/kiosk-missing.jpg', '')).status).toBe(404);

    // Toggle "Rahmen aus" on item 2 and rename
    const patchRes = await call(`/api/kiosk/media/${j2.item.id}`, adminCookie, 'PATCH', {
      frameEnabled: false,
      name: 'Alpen Winter',
    });
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as { item: { frameEnabled: boolean; name: string } };
    expect(patchJson.item.frameEnabled).toBe(false);
    expect(patchJson.item.name).toBe('Alpen Winter');

    // activeOnly filters out "Rahmen aus"
    const allRes = (await (await call('/api/kiosk/media', '')).json()) as { items: Array<{ id: string }> };
    const activeRes = (await (await call('/api/kiosk/media?activeOnly=1', '')).json()) as { items: Array<{ id: string }> };
    expect(allRes.items).toHaveLength(3);
    expect(activeRes.items.map((i) => i.id)).toEqual([j1.item.id, j3.item.id]);

    // Reorder
    const reorderRes = await call('/api/kiosk/media/reorder', adminCookie, 'PUT', {
      orderedIds: [j3.item.id, j1.item.id, j2.item.id],
    });
    expect(reorderRes.status).toBe(200);
    const reorderJson = (await reorderRes.json()) as { items: Array<{ id: string }> };
    expect(reorderJson.items.map((i) => i.id)).toEqual([j3.item.id, j1.item.id, j2.item.id]);

    // Delete removes metadata and file on disk
    const delRes = await call(`/api/kiosk/media/${j1.item.id}`, adminCookie, 'DELETE');
    expect(delRes.status).toBe(200);
    expect((await call(j1.item.url, '')).status).toBe(404);
  });

  it('enforces admin session and confirmation on POST /api/system/restart and exposes startedAt in /api/health', async () => {
    const health = (await (await call('/api/health', '')).json()) as { ok: boolean; startedAt?: string };
    expect(health.ok).toBe(true);
    expect(typeof health.startedAt).toBe('string');

    expect((await call('/api/system/restart', '', 'POST', { confirm: true })).status).toBe(403);
    expect((await call('/api/system/restart', parentCookie, 'POST', { confirm: true })).status).toBe(403);
    expect((await call('/api/system/restart', adminCookie, 'POST', {})).status).toBe(400);

    const okRes = await call('/api/system/restart', adminCookie, 'POST', { confirm: true });
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as { ok: boolean; restarting: boolean; startedAt: string };
    expect(okJson.ok).toBe(true);
    expect(okJson.restarting).toBe(true);
    expect(okJson.startedAt).toBe(health.startedAt);
  });
});
