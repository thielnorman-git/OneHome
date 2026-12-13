import { test, expect } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import {
  createMockBringSettings,
  createParentShoppingProfile,
  startMockBringServer,
  type MockBringServer,
} from '../helpers/mockBringServer.js';

/**
 * P1 regression (UI): a non-admin profile with `canEditShopping` must see the Bring! sync
 * controls and the synced list — not the Bring! sign-in prompt — when Bring! is configured
 * by an admin. Uses an isolated server + local Bring! mock; never the real Bring! API.
 */
test.describe.serial('Bring! sync for non-admin profiles (E2E)', () => {
  let srv: IsolatedServer;
  let bring: MockBringServer;
  const INITIAL_REFRESH = 'mock-refresh-initial-e2e';

  test.beforeAll(async () => {
    bring = await startMockBringServer({
      initialRefreshToken: INITIAL_REFRESH,
      purchase: [{ name: 'Hafermilch', specification: '2 L' }],
    });
    const profiles = createTestProfilesFixture();
    profiles.profiles.push(createParentShoppingProfile() as (typeof profiles.profiles)[number]);
    srv = await startIsolatedServer({
      serveDist: true,
      env: { ONEHOME_BRING_API_BASE: bring.baseUrl },
      fixtures: {
        settings: {
          ...createTestSettingsFixture({ adminPassword: 'OneHomeE2E!2026' }),
          bring: createMockBringSettings(INITIAL_REFRESH),
        },
        profiles,
      },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
    await bring?.stop();
  });

  test('10. Bring! — non-admin profile sees sync controls and the synced Bring! list', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/api/weather**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, weather: null }),
      })
    );

    // Select the non-admin "Paula Eltern" profile via the session API (same flow as the profile gate)
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    const sess = await page.evaluate(async () => {
      const res = await fetch('/api/session/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId: 'profile-parent', isAdmin: false }),
      });
      return res.status;
    });
    expect(sess).toBe(200);
    await page.reload({ waitUntil: 'domcontentloaded' });

    // If the profile gate still shows, pick Paula explicitly
    const gateDialog = page.getByRole('dialog').first();
    const gateVisible = await gateDialog
      .waitFor({ state: 'visible', timeout: 5_000 })
      .then(() => true)
      .catch(() => false);
    if (gateVisible) {
      await gateDialog.getByRole('button', { name: /Paula Eltern/i }).first().click();
      await expect(gateDialog).toBeHidden({ timeout: 5_000 });
    }

    const shoppingTab = page.getByRole('tab', { name: /Vorräte & Einkauf|Pantry & Shopping/i }).first();
    await expect(shoppingTab).toBeVisible();
    await shoppingTab.click();

    // Sync controls are visible, sign-in prompt is not (this was the P1 bug)
    await expect(page.getByRole('button', { name: /^Laden$|^Pull$/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Konto & Liste|Account/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Mit Bring! anmelden|Sign in to Bring!/ })).toHaveCount(0);

    // The automatic sync pulled the open Bring! item into the visible list
    await expect(page.getByText('Hafermilch').first()).toBeVisible({ timeout: 10_000 });

    // Secrets never reach this non-admin browser session
    const settingsBody = await page.evaluate(async () => (await fetch('/api/settings')).text());
    expect(settingsBody).not.toContain('mock-access');
    expect(settingsBody).not.toContain('mock-refresh');

    expect(pageErrors).toEqual([]);
  });
});
