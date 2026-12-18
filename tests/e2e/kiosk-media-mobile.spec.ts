import { expect, test } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';

const ADMIN_PASSWORD = 'KioskMobile!2026';

// Minimal valid 1x1 PNG
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0ioAAAAASUVORK5CYII=',
  'base64'
);

test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  locale: 'de-DE',
});

let srv: IsolatedServer;

test.beforeAll(async () => {
  srv = await startIsolatedServer({
    serveDist: true,
    fixtures: {
      settings: createTestSettingsFixture({ adminPassword: ADMIN_PASSWORD }),
      profiles: createTestProfilesFixture(),
    },
  });
});

test.afterAll(async () => {
  await srv?.stop();
});

test('iPhone viewport: kiosk media upload button is accessible, unobstructed, and uploads images cleanly', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await page.route('**/api/weather**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
  );

  await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });

  // Unlock admin via profile gate
  const gate = page.getByRole('dialog', { name: /Profil auswählen|Select profile/i });
  await expect(gate).toBeVisible({ timeout: 10_000 });
  await gate.getByRole('button', { name: /Verwaltung|Administration/ }).first().click();
  await page.getByLabel(/Administrator-Passwort|Administrator password/).fill(ADMIN_PASSWORD);
  const unlocked = page.waitForResponse(
    (r) => r.url().endsWith('/api/admin/auth/unlock') && r.request().method() === 'POST'
  );
  await page.getByRole('button', { name: /Entsperren|Unlock/ }).click();
  expect((await unlocked).status()).toBe(200);
  await expect(gate).toBeHidden({ timeout: 10_000 });

  // Open the Display & Kiosk card of the system area via Card Board toolbar drawer or mobile menu
  const toolbarBtn = page.getByTestId('shell-toolbar-trigger');
  if (await toolbarBtn.isVisible()) {
    await toolbarBtn.click();
    await page.getByTestId('toolbar-drawer-settings').click();
  } else {
    await page.getByRole('button', { name: /Menü öffnen|Open navigation menu/i }).click();
    await page.getByRole('button', { name: /Einstellungen|Settings/i }).first().click();
  }

  await page.getByTestId('system-group-kiosk').click();
  const manager = page.getByTestId('kiosk-media-manager');
  await expect(manager).toBeVisible({ timeout: 10_000 });

  const label = page.getByTestId('kiosk-media-upload-label');
  const input = page.getByTestId('kiosk-media-upload-input');
  await label.scrollIntoViewIfNeeded();
  await expect(label).toBeVisible();

  // iOS Safari safety checks: >= 44x44px touch target, not display:none, htmlFor wired, accept="image/*", unobstructed
  const checks = await page.evaluate(() => {
    const lbl = document.querySelector('[data-testid="kiosk-media-upload-label"]') as HTMLLabelElement | null;
    const inp = document.querySelector('[data-testid="kiosk-media-upload-input"]') as HTMLInputElement | null;
    if (!lbl || !inp) return null;
    const rect = lbl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const hit = document.elementFromPoint(cx, cy);
    return {
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      inputDisplay: getComputedStyle(inp).display,
      accept: inp.getAttribute('accept'),
      htmlForMatches: Boolean(lbl.htmlFor && lbl.htmlFor === inp.id),
      unobstructed: Boolean(hit && (hit === lbl || lbl.contains(hit))),
      horizontalOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });

  expect(checks).not.toBeNull();
  expect(checks!.width).toBeGreaterThanOrEqual(44);
  expect(checks!.height).toBeGreaterThanOrEqual(44);
  expect(checks!.inputDisplay).not.toBe('none');
  expect(checks!.accept).toContain('image/*');
  expect(checks!.htmlForMatches).toBe(true);
  expect(checks!.unobstructed).toBe(true);
  expect(checks!.horizontalOverflow).toBeLessThanOrEqual(1);

  // Upload a valid PNG with empty mimeType (simulates iOS Files/iCloud quirk)
  const uploadDone = page.waitForResponse(
    (r) => r.url().endsWith('/api/kiosk/media') && r.request().method() === 'POST'
  );
  await input.setInputFiles({
    name: 'IMG_4242.PNG',
    mimeType: '',
    buffer: TINY_PNG,
  });
  expect((await uploadDone).status()).toBe(201);
  await expect(page.getByTestId('kiosk-media-card')).toHaveCount(1);
  await expect(manager).toContainText('IMG_4242');

  // Upload an unsupported file -> clear visible error banner
  await input.setInputFiles({
    name: 'notiz.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('hello'),
  });
  await expect(manager.getByRole('alert')).toContainText('notiz.txt');
  expect(pageErrors).toEqual([]);
});
