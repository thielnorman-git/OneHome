import { test, expect, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';

/**
 * Selecting an admin profile grants no admin rights: the admin area asks for the password, a lost
 * session (server restart, password change on another device) is noticed, and a rejected write is
 * reported instead of being swallowed.
 */
const ADMIN_PASSWORD = 'AdminSessionE2E!2026';

test.describe.serial('Admin session on this device (E2E)', () => {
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

  async function openAsAdminProfile(page: Page) {
    await page.route('**/api/weather**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
    );
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    const gate = page.getByRole('dialog', { name: /Profil auswählen|Select profile/i });
    await expect(gate).toBeVisible({ timeout: 10_000 });
    await gate.getByRole('button', { name: /Norman Admin/ }).first().click();
    await expect(gate).toBeHidden({ timeout: 10_000 });
  }

  /** In Card Board the header gear opens the right ToolbarDrawer with color-mode & settings trigger. */
  const gear = (page: Page) => page.getByTestId('shell-toolbar-trigger');
  const passwordField = (page: Page) => page.locator('input[type="password"]:visible').first();
  const canReadAdminLogs = (page: Page) => page.evaluate(async () => (await fetch('/api/admin/logs')).status);

  async function unlock(page: Page) {
    const drawer = page.getByTestId('shell-toolbar-drawer');
    if ((await drawer.getAttribute('data-open')) !== 'true') {
      await gear(page).click();
      await expect(drawer).toHaveAttribute('data-open', 'true');
    }
    await page.getByTestId('toolbar-drawer-settings').click();
    await passwordField(page).fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: /entsperren|unlock/i }).first().click();
    await expect(page.locator('input[type="password"]:visible')).toHaveCount(0);
  }

  test('12. admin profile without session: rejected write is shown, admin area asks for the password', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await openAsAdminProfile(page);
    expect(await canReadAdminLogs(page)).toBe(403);

    // Changing color mode in the ToolbarDrawer writes global settings -> 403 without admin session
    await gear(page).click();
    await expect(page.getByTestId('shell-toolbar-drawer')).toHaveAttribute('data-open', 'true');
    const rejected = page.waitForResponse((r) => r.url().endsWith('/api/settings') && r.request().method() === 'PUT');
    await page.getByTestId('shell-toolbar-drawer').getByRole('button', { name: /^(Dunkel|Dark)$/ }).first().click();
    expect((await rejected).status()).toBe(403);
    await expect(page.getByText(/Anmeldung mit dem Admin-Passwort nötig|admin password first/).first()).toBeVisible();

    await unlock(page);
    expect(await canReadAdminLogs(page)).toBe(200);
    expect(pageErrors).toEqual([]);
  });

  test('13. a session ended on another device is noticed when the tab comes back', async ({ page, request }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await openAsAdminProfile(page);
    await unlock(page);
    await expect(page.locator('input[type="password"]:visible')).toHaveCount(0);

    // Changing the password on another device ends all other sessions
    const changed = await request.post(`${srv.baseUrl}/api/admin/auth/password`, {
      data: { currentPassword: ADMIN_PASSWORD, newPassword: ADMIN_PASSWORD },
    });
    expect(changed.status()).toBe(200);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

    await expect(passwordField(page)).toBeVisible({ timeout: 10_000 });
    expect(pageErrors).toEqual([]);
  });
});
