import { test, expect, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';

/**
 * Play/Pause (QuickPauseToggle) on the "Bildschirmschoner" tile: 3 h pause of the idle automation, per device
 * in localStorage `onehome_screensaver_pause_until`, remaining time on the tile, 44 px target.
 */
const KEY = 'onehome_screensaver_pause_until';

test.describe.serial('Screensaver pause on the tile (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: { settings: createTestSettingsFixture({ adminPassword: 'SaverPause!2026' }), profiles: createTestProfilesFixture() },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  async function openDrawer(page: Page) {
    await page.route('**/api/weather**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
    );
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    const gate = page.getByRole('dialog', { name: /Profil auswählen|Select profile/i });
    await expect(gate).toBeVisible({ timeout: 10_000 });
    await gate.getByRole('button', { name: /Norman Admin/ }).first().click();
    await expect(gate).toBeHidden({ timeout: 10_000 });
    await page.getByTestId('shell-toolbar-trigger').click();
    await expect(page.getByTestId('shell-toolbar-drawer')).toHaveAttribute('data-open', 'true');
  }

  test('pauses for 3 hours with remaining time, survives a reload, and resumes on the next tap', async ({ page }) => {
    await openDrawer(page);
    const toggle = page.getByTestId('screensaver-pause-toggle');
    await expect(toggle).toHaveAttribute('data-paused', 'false'); // automation active: Play
    const box = (await toggle.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    // The tile itself stays the screensaver button
    await expect(page.getByTestId('toolbar-drawer-kiosk')).toBeVisible();
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBeNull();

    const before = Date.now();
    await toggle.click();
    await expect(toggle).toHaveAttribute('data-paused', 'true'); // Pause icon
    await expect(page.getByTestId('screensaver-pause-remaining')).toHaveText(/^2h 5\dm$|^3h 0m$/);
    const stored = Number(await page.evaluate((k) => localStorage.getItem(k), KEY));
    expect(stored).toBeGreaterThanOrEqual(before + 3 * 3_600_000 - 1000);
    expect(stored).toBeLessThanOrEqual(Date.now() + 3 * 3_600_000 + 1000);

    // The sleep schedule is a separate thing: without a schedule there is no sleep toggle
    await expect(page.getByTestId('sleep-pause-toggle')).toHaveCount(0);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByTestId('shell-toolbar-trigger').click();
    await expect(page.getByTestId('screensaver-pause-toggle')).toHaveAttribute('data-paused', 'true');

    await page.getByTestId('screensaver-pause-toggle').click();
    await expect(page.getByTestId('screensaver-pause-toggle')).toHaveAttribute('data-paused', 'false');
    await expect(page.getByTestId('screensaver-pause-remaining')).toHaveCount(0);
    expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBeNull();
  });
});
