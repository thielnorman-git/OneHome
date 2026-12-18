import { test, expect, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import { startMockFullyKiosk, type MockFullyKiosk } from '../helpers/mockFullyKiosk.js';

/**
 * The merged admin card "Wanddisplay & Ruhemodus": one card for the sleep schedule, the "now" button and the
 * Fully Kiosk connection. Without Fully Kiosk the black sleep mode works unchanged; with it the wall display is
 * switched too; if the display is unreachable the sleep mode stays active and only the admin status shows the error.
 */
const ADMIN_PASSWORD = 'WallSleepE2E!2026';
const FULLY_PASSWORD = 'fully-sleep-e2e';

let srv: IsolatedServer;
let mock: MockFullyKiosk;
const pageErrors: string[] = [];

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  mock = await startMockFullyKiosk(FULLY_PASSWORD);
  srv = await startIsolatedServer({
    serveDist: true,
    env: { ONEHOME_FULLY_KIOSK_ALLOW_LOOPBACK: '1' },
    fixtures: { settings: createTestSettingsFixture({ adminPassword: ADMIN_PASSWORD }), profiles: createTestProfilesFixture() },
  });
});

test.afterAll(async () => {
  await srv?.stop();
  await mock?.stop();
});

async function openCard(page: Page) {
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await page.route('**/api/weather**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
  );
  await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
  const gate = page.getByRole('dialog', { name: /Profil auswählen|Select profile/i });
  await expect(gate).toBeVisible({ timeout: 10_000 });
  await gate.getByRole('button', { name: /Verwaltung|Administration/ }).first().click();
  await page.getByLabel(/Administrator-Passwort|Administrator password/).fill(ADMIN_PASSWORD);
  const unlocked = page.waitForResponse((r) => r.url().endsWith('/api/admin/auth/unlock') && r.request().method() === 'POST');
  await page.getByRole('button', { name: /Entsperren|Unlock/ }).click();
  expect((await unlocked).status()).toBe(200);
  await expect(gate).toBeHidden({ timeout: 10_000 });
  await page.getByTestId('admin-tab-integrations').click();
  await page.getByTestId('system-group-kiosk').click();
  await expect(page.getByTestId('wall-display-settings')).toBeVisible();
}

const asleep = (page: Page) => page.locator('html[data-sleep-mode="true"]');

test('one card holds schedule, button and Fully Kiosk; the old separate sleep card is gone', async ({ page }) => {
  await openCard(page);
  const card = page.getByTestId('wall-display-settings');
  await expect(page.getByRole('heading', { name: /Wanddisplay & Ruhemodus/ })).toHaveCount(1);
  await expect(page.getByText(/Ruhemodus \(Nachtmodus/)).toHaveCount(0);
  await expect(page.getByTestId('sleep-mode-settings')).toHaveCount(1);
  await expect(card.getByTestId('sleep-mode-toggle')).toBeVisible();
  await expect(card.getByTestId('sleep-mode-activate-now')).toBeVisible();
  await expect(card.getByTestId('sleep-weekend-toggle')).toBeVisible();
  await expect(card.getByTestId('wall-display-fully')).toBeVisible();
  for (const id of ['wall-display-host', 'wall-display-port', 'wall-display-password', 'wall-display-save', 'wall-display-test', 'wall-display-visibility-wall_only', 'wall-display-visibility-remote_all']) {
    await expect(card.getByTestId(id)).toBeVisible();
  }
  // No Fully Kiosk yet: no status line, no brightness slider
  await expect(card.getByTestId('wall-display-status')).toHaveCount(0);
  await expect(card.getByTestId('wall-display-brightness')).toHaveCount(0);
  for (const id of ['sleep-mode-toggle', 'sleep-mode-activate-now', 'wall-display-save', 'wall-display-test']) {
    const box = await card.getByTestId(id).boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
});

test('without Fully Kiosk the button starts the black sleep mode and no display is touched', async ({ page }) => {
  await openCard(page);
  await page.getByTestId('sleep-mode-activate-now').click();
  await expect(asleep(page)).toBeAttached();
  await page.waitForTimeout(800);
  expect(mock.calls).toHaveLength(0);
  expect(pageErrors).toEqual([]);
});

test('configure Fully Kiosk in the card: status line shows the display, the button also sends screenOff once', async ({ page }) => {
  await openCard(page);
  const card = page.getByTestId('wall-display-settings');
  await card.getByTestId('wall-display-enabled').click();
  await card.getByTestId('wall-display-host').fill('127.0.0.1');
  await card.getByTestId('wall-display-port').fill(String(mock.port));
  await card.getByTestId('wall-display-password').fill(FULLY_PASSWORD);
  await card.getByTestId('wall-display-test').click();
  await expect(card.getByTestId('wall-display-note')).toContainText(/Verbunden: Bildschirm an · Helligkeit 120\/255 · Akku 87 %/);
  await card.getByTestId('wall-display-save').click();
  await expect(card.getByTestId('wall-display-note')).toContainText(/Gespeichert/);
  await expect(card.getByTestId('wall-display-status')).toContainText(/Verbunden: Bildschirm an · Helligkeit 120\/255 · Akku 87 %/);
  await expect(card.getByTestId('wall-display-brightness')).toBeVisible();
  await expect(card.getByText(/gesetzt/).first()).toBeVisible();
  // The password is never shown again
  await expect(card.getByTestId('wall-display-password')).toHaveValue('');
  expect(await page.content()).not.toContain(FULLY_PASSWORD);

  const offBefore = mock.calls.filter((c) => c.cmd === 'screenOff').length;
  await card.getByTestId('sleep-mode-activate-now').click();
  await expect(asleep(page)).toBeAttached();
  await expect.poll(() => mock.calls.filter((c) => c.cmd === 'screenOff').length).toBe(offBefore + 1);
  await expect(card.getByTestId('wall-display-status')).toContainText(/Bildschirm aus/, { timeout: 8_000 });
});

test('display unreachable: sleep mode stays active, only the admin status shows the connection error', async ({ page }) => {
  await openCard(page);
  const card = page.getByTestId('wall-display-settings');
  const res = await page.request.put(`${srv.baseUrl}/api/display/config`, { data: { port: 1 } });
  expect(res.status()).toBe(200);
  await card.getByTestId('sleep-mode-activate-now').click();
  await expect(asleep(page)).toBeAttached();
  // The status line re-reads the display after the button and shows the connection error
  await expect(card.getByTestId('wall-display-status')).toContainText(/nicht erreichbar|Zeitüberschreitung/, { timeout: 10_000 });
  await expect(asleep(page)).toBeAttached();
  expect(pageErrors).toEqual([]);
  await page.request.put(`${srv.baseUrl}/api/display/config`, { data: { port: mock.port } });
});
