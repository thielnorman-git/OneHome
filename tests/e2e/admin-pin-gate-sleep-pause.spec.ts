import { test, expect, type Page } from '@playwright/test';
import { startIsolatedServer, loginAsAdmin, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';

/**
 * (1) The "Verwaltung" dialog of the profile gate offers the 4-digit admin PIN (with a switch to the password)
 * once an admin PIN is set. (2) The "Ruhemodus" tile in "Ansicht & Steuerung" carries a play/pause toggle for the
 * automatic sleep schedule ("3 Stunden Ruhe").
 */
const ADMIN_PASSWORD = 'GatePinE2E!2026';
const ADMIN_PIN = '2468';

test.describe.serial('Admin PIN in the Verwaltung dialog and sleep pause (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    const settings = createTestSettingsFixture({ adminPassword: ADMIN_PASSWORD }) as Record<string, any>;
    // A schedule far from "now" (03:00-03:01) so the black overlay never covers the test
    settings.dashboardPrefs = {
      ...settings.dashboardPrefs,
      kioskSleepSchedule: { enabled: true, startTime: '03:00', endTime: '03:01', wakeGraceMinutes: 5 },
    };
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: { settings, profiles: createTestProfilesFixture() },
    });
    const admin = await loginAsAdmin(srv, ADMIN_PASSWORD);
    const set = await fetch(`${srv.baseUrl}/api/admin/auth/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: admin },
      body: JSON.stringify({ currentPassword: ADMIN_PASSWORD, pin: ADMIN_PIN }),
    });
    expect(set.status).toBe(200);
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  async function openGate(page: Page) {
    await page.route('**/api/weather**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
    );
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    const gate = page.getByRole('dialog', { name: /Profil auswählen|Select profile/i });
    await expect(gate).toBeVisible({ timeout: 10_000 });
    await gate.getByRole('button', { name: /Verwaltung|Administration/ }).first().click();
    return page.getByRole('dialog', { name: /Verwaltung entsperren|Unlock Administration/i });
  }

  const typePin = async (dialog: ReturnType<Page['getByRole']>, pin: string) => {
    for (const d of pin) await dialog.getByTestId(`pin-key-${d}`).click();
    await dialog.getByTestId('pin-key-ok').click();
  };

  test('the Verwaltung dialog shows the PIN pad, rejects a wrong PIN, switches to the password', async ({ page }) => {
    const dialog = await openGate(page);
    await expect(dialog.getByTestId('gate-admin-pin')).toBeVisible();
    await expect(dialog.locator('input[type="password"]:visible')).toHaveCount(0);

    await typePin(dialog, '1357');
    await expect(dialog.getByRole('alert')).toBeVisible();
    await expect(dialog.getByTestId('gate-admin-pin')).toBeVisible();

    await dialog.getByTestId('gate-admin-mode-toggle').click();
    await expect(dialog.locator('input[type="password"]:visible')).toHaveCount(1);
    await dialog.getByTestId('gate-admin-mode-toggle').click();
    await expect(dialog.getByTestId('gate-admin-pin')).toBeVisible();
  });

  test('the correct 4-digit admin PIN unlocks, then play/pause on the Ruhemodus tile toggles with a 44 px target', async ({ page }) => {
    const dialog = await openGate(page);
    await typePin(dialog, ADMIN_PIN);
    await expect(dialog).toBeHidden({ timeout: 10_000 });
    const status = await page.evaluate(async () => (await fetch('/api/admin/logs')).status);
    expect(status).toBe(200);

    await page.getByTestId('shell-toolbar-trigger').click();
    await expect(page.getByTestId('shell-toolbar-drawer')).toHaveAttribute('data-open', 'true');
    await expect(page.getByTestId('toolbar-drawer-sleep')).toBeVisible();

    const toggle = page.getByTestId('sleep-pause-toggle');
    await expect(toggle).toHaveAttribute('data-paused', 'false'); // schedule active: Play
    const box = await toggle.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);

    await toggle.click();
    await expect(toggle).toHaveAttribute('data-paused', 'true'); // paused: Pause icon, remaining time shown
    await expect(page.getByTestId('sleep-pause-remaining')).toHaveText(/^2h 5\dm$|^3h 0m$/);
    const pausedUntil = await page.evaluate(async () => ((await (await fetch('/api/display/sleep')).json()) as { pausedUntil: number | null }).pausedUntil);
    expect(pausedUntil).toBeGreaterThan(Date.now() + 2.9 * 3_600_000);

    await toggle.click();
    await expect(toggle).toHaveAttribute('data-paused', 'false');
    await expect(page.getByTestId('sleep-pause-remaining')).toHaveCount(0);
  });
});
