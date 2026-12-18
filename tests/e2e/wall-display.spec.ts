import { test, expect, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import { startMockFullyKiosk, type MockFullyKiosk } from '../helpers/mockFullyKiosk.js';

/**
 * Wall display control (Fully Kiosk): the compact on/off switch only appears where the configured
 * visibility mode says so, only for a signed-in session that may control it, and always says "Wanddisplay".
 */
const ADMIN_PASSWORD = 'WallDisplayE2E!2026';
const FULLY_PASSWORD = 'fully-e2e-pw';
const toggle = (page: Page) => page.getByTestId('wall-display-toggle');

let srv: IsolatedServer;
let mock: MockFullyKiosk;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  mock = await startMockFullyKiosk(FULLY_PASSWORD);
  srv = await startIsolatedServer({
    serveDist: true,
    env: { ONEHOME_FULLY_KIOSK_ALLOW_LOOPBACK: '1' },
    fixtures: {
      settings: createTestSettingsFixture({ adminPassword: ADMIN_PASSWORD }),
      profiles: createTestProfilesFixture(),
    },
  });
});

test.afterAll(async () => {
  await srv?.stop();
  await mock?.stop();
});

async function prepare(page: Page) {
  await page.route('**/api/weather**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
  );
}

async function signInAsAdmin(page: Page) {
  await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
  const gate = page.getByRole('dialog', { name: /Profil auswählen|Select profile/i });
  await expect(gate).toBeVisible({ timeout: 10_000 });
  await gate.getByRole('button', { name: /Verwaltung|Administration/ }).first().click();
  await page.getByLabel(/Administrator-Passwort|Administrator password/).fill(ADMIN_PASSWORD);
  const unlocked = page.waitForResponse((r) => r.url().endsWith('/api/admin/auth/unlock') && r.request().method() === 'POST');
  await page.getByRole('button', { name: /Entsperren|Unlock/ }).click();
  expect((await unlocked).status()).toBe(200);
  await expect(gate).toBeHidden({ timeout: 10_000 });
}

async function configure(page: Page, body: object) {
  const res = await page.request.put(`${srv.baseUrl}/api/display/config`, { data: body });
  expect(res.status()).toBe(200);
}

test('desktop browser, mode "only wall display": no control for the admin', async ({ page }) => {
  await prepare(page);
  await signInAsAdmin(page);
  await configure(page, { enabled: true, host: '127.0.0.1', port: mock.port, password: FULLY_PASSWORD, visibility: 'wall_only' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByTestId('design-settings-section')).toHaveCount(0);
  await page.waitForTimeout(1_500);
  await expect(toggle(page)).toHaveCount(0);
});

test('desktop browser, mode "remote on all devices": control is labelled wall display and switches the display', async ({ page }) => {
  await prepare(page);
  await signInAsAdmin(page);
  await configure(page, { visibility: 'remote_all' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(toggle(page)).toBeVisible({ timeout: 10_000 });
  await expect(toggle(page)).toHaveAttribute('aria-label', /Wanddisplay/);
  const box = await toggle(page).boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);

  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute('aria-label', /einschalten/);
  expect(mock.calls.at(-1)).toMatchObject({ cmd: 'screenOff' });
  await toggle(page).click();
  await expect(toggle(page)).toHaveAttribute('aria-label', /ausschalten/);
  expect(mock.calls.at(-1)).toMatchObject({ cmd: 'screenOn' });
});

test('wall display (kiosk mode) shows the control even in mode "only wall display"', async ({ page }) => {
  await prepare(page);
  await signInAsAdmin(page);
  await configure(page, { visibility: 'wall_only' });
  await page.evaluate(() => sessionStorage.setItem('oh-kiosk-mode', '1'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(toggle(page)).toBeAttached({ timeout: 10_000 });
  await expect(toggle(page)).toHaveAttribute('aria-label', /Wanddisplay/);
});

test('a guest sees nothing about the wall display, not even in kiosk mode', async ({ page }) => {
  await prepare(page);
  // Guest: no session at all
  await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => sessionStorage.setItem('oh-kiosk-mode', '1'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2_000);
  await expect(toggle(page)).toHaveCount(0);
  const html = await page.content();
  expect(html).not.toMatch(/Wanddisplay|Fully/i);

  const settings = await page.request.get(`${srv.baseUrl}/api/settings`);
  expect(JSON.stringify(await settings.json())).not.toContain(FULLY_PASSWORD);
});

test('settings never expose the password, not even to the admin session', async ({ page }) => {
  await prepare(page);
  await signInAsAdmin(page);
  await configure(page, { visibility: 'wall_only' });
  const settings = await page.request.get(`${srv.baseUrl}/api/settings`);
  const body = await settings.json();
  expect(body.wallDisplay.password).toBe('');
  expect(body.configuredSecrets.wallDisplayPassword).toBe(true);
  expect(JSON.stringify(body)).not.toContain(FULLY_PASSWORD);
});
