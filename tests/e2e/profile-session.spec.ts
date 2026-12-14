import { test, expect, type Page } from '@playwright/test';
import { loginAsAdmin, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';

const PASSWORD = 'ProfileSessionE2E!2026';

/** The UI signs in to a server session with the PIN and notices when that session ends. */
test.describe.serial('Profile sessions (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: PASSWORD }),
        profiles: createTestProfilesFixture(),
      },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  const gate = (page: Page) => page.getByRole('dialog', { name: /Profil auswählen|Select profile/i });
  const sessionProfile = (page: Page) =>
    page.evaluate(async () => (await (await fetch('/api/session/profile')).json()).profileId as string);

  async function signInAsLina(page: Page) {
    await page.route('**/api/weather**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
    );
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await expect(gate(page)).toBeVisible({ timeout: 10_000 });
    await gate(page).getByRole('button', { name: /Lina Kind/ }).click();
    const pinPad = page.getByRole('dialog', { name: /Lina Kind/ });
    for (const digit of '1234') await pinPad.getByRole('button', { name: digit, exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10_000 });
    await expect.poll(() => sessionProfile(page)).toBe('profile-kid');
  }

  test('16. PIN sign-in creates a server session that survives a reload', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    // The admin profile has no PIN and says what that means
    await expect(gate(page).getByRole('button', { name: /Norman Admin/ })).toContainText(/Ohne PIN|No PIN/);

    await signInAsLina(page);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-widget-id]').first()).toBeAttached();
    await expect(gate(page)).toBeHidden();
    expect(await sessionProfile(page)).toBe('profile-kid');
    expect(pageErrors).toEqual([]);
  });

  test('17. a PIN change elsewhere sends this device back to the profile selection', async ({ page }) => {
    await signInAsLina(page);
    const admin = await loginAsAdmin(srv, PASSWORD);
    const change = await fetch(`${srv.baseUrl}/api/profiles/profile-kid`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: admin },
      body: JSON.stringify({ pin: '8642' }),
    });
    expect(change.ok).toBe(true);

    // The wall display notices on its next check (timer or becoming visible)
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(gate(page)).toBeVisible({ timeout: 10_000 });
    await expect(gate(page)).toContainText(/erneut an|sign in again/);
    expect(await sessionProfile(page)).toBe('');
  });
});
