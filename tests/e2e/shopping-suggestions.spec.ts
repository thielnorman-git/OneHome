import { test, expect, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import {
  createParentShoppingProfile,
  createTestProfilesFixture,
  createTestSettingsFixture,
} from '../helpers/fixtures.js';
import { createMockBringSettings, startMockBringServer, type MockBringServer } from '../helpers/mockBringServer.js';

/**
 * #21/#22: a child suggests items and can withdraw them; a parent edits, approves and rejects.
 */
test.describe.serial('Children shopping suggestions (E2E)', () => {
  let srv: IsolatedServer;
  let bring: MockBringServer;

  test.beforeAll(async () => {
    bring = await startMockBringServer({ initialRefreshToken: 'mock-refresh-suggest-e2e' });
    const profiles = createTestProfilesFixture();
    profiles.profiles.push(createParentShoppingProfile() as (typeof profiles.profiles)[number]);
    srv = await startIsolatedServer({
      serveDist: true,
      env: { ONEHOME_BRING_API_BASE: bring.baseUrl },
      fixtures: {
        settings: {
          ...createTestSettingsFixture({ adminPassword: 'OneHomeE2E!2026' }),
          bring: createMockBringSettings('mock-refresh-suggest-e2e'),
        },
        profiles,
        hub: { shoppingList: [] },
      },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
    await bring?.stop();
  });

  async function openShoppingAs(page: Page, profileName: string, pin: string) {
    await page.route('**/api/weather**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
    );
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('dialog').getByRole('button', { name: new RegExp(profileName) }).click();
    const pinPad = page.getByRole('dialog', { name: new RegExp(profileName) });
    for (const digit of pin) await pinPad.getByRole('button', { name: digit, exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('tab', { name: /Vorräte & Einkauf|Pantry & Shopping/i }).first().click();
  }

  test('21. child suggests items, sees them marked and withdraws one', async ({ page }) => {
    await openShoppingAs(page, 'Lina Kind', '1234');
    const box = page.locator('[data-shopping-suggestions]');
    const input = box.getByLabel('Artikel vorschlagen');
    for (const name of ['Gummibärchen', 'Chips', 'Limo']) {
      await input.fill(name);
      await input.press('Enter');
      await expect(box.locator(`[data-suggestion="${name}"]`)).toContainText('Vorschlag');
    }
    await box.getByRole('button', { name: 'Vorschlag „Chips“ zurückziehen' }).click();
    await expect(box.locator('[data-suggestion]')).toHaveCount(2);
    await expect(box.getByRole('button', { name: /Freigeben|Ablehnen/ })).toHaveCount(0);
    // Nothing reached the household list
    await expect(page.locator('[data-shopping-item]')).toHaveCount(0);
    expect(bring.state.purchase).toEqual([]);
  });

  test('22. parent edits and approves one suggestion and rejects the other', async ({ page }) => {
    await openShoppingAs(page, 'Paula Eltern', '4321');
    const box = page.locator('[data-shopping-suggestions]');
    await expect(box).toContainText('Vorschläge der Kinder (2)');

    const sweets = box.locator('[data-suggestion="Gummibärchen"]');
    await expect(sweets).toContainText('Lina Kind');
    await sweets.getByLabel('Artikel').fill('Fruchtgummi');
    await sweets.getByLabel('Menge').fill('1 Tüte');
    await sweets.getByRole('button', { name: 'Freigeben' }).click();

    await expect(page.locator('[data-shopping-item]').filter({ hasText: 'Fruchtgummi' })).toContainText('Lina Kind');
    await box.locator('[data-suggestion="Limo"]').getByRole('button', { name: 'Ablehnen' }).click();
    await expect(box).toHaveCount(0);
    expect(bring.state.purchase).toEqual([{ name: 'Fruchtgummi', specification: '1 Tüte' }]);
  });
});
