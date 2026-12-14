import { test, expect, type Page } from '@playwright/test';
import { loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import {
  createParentShoppingProfile,
  createTestProfilesFixture,
  createTestSettingsFixture,
} from '../helpers/fixtures.js';
import { createMockBringSettings, startMockBringServer, type MockBringServer } from '../helpers/mockBringServer.js';

/**
 * #21/#22: a child suggests items and can withdraw them; a parent edits, approves and rejects.
 * #21-#23 also cover the reviewer's counter on the navigation and the overview.
 * #24/#25: a tap on a catalog tile is a suggestion for a child and reaches Bring! only after approval.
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

  const shoppingTab = (page: Page) => page.getByRole('tab', { name: /Vorräte & Einkauf|Pantry & Shopping/i }).first();
  const badges = (page: Page) => page.locator('[data-suggestion-badge]');
  const notice = (page: Page) => page.locator('[data-suggestion-notice]');
  const badgeNumber = (page: Page) => shoppingTab(page).locator('[data-suggestion-badge] [aria-hidden]');

  async function open(page: Page) {
    await page.route('**/api/weather**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
    );
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
  }

  async function signInAs(page: Page, profileName: string, pin: string) {
    await open(page);
    await page.getByRole('dialog').getByRole('button', { name: new RegExp(profileName) }).click();
    const pinPad = page.getByRole('dialog', { name: new RegExp(profileName) });
    for (const digit of pin) await pinPad.getByRole('button', { name: digit, exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  }

  async function openShoppingAs(page: Page, profileName: string, pin: string) {
    await signInAs(page, profileName, pin);
    await shoppingTab(page).click();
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

    // The approval counter is for parents and admins, not for the child
    await expect(badges(page)).toHaveCount(0);
    await page.getByRole('tab', { name: /Übersicht|Dashboard|Hub/i }).first().click();
    await expect(shoppingTab(page)).toBeVisible();
    await expect(notice(page)).toHaveCount(0);
    await expect(badges(page)).toHaveCount(0);
  });

  test('22. parent edits and approves one suggestion and rejects the other', async ({ page }) => {
    // Counted on the overview, before the shopping list was ever opened
    await signInAs(page, 'Paula Eltern', '4321');
    await expect(notice(page)).toContainText('2 Vorschläge warten auf Freigabe');
    await expect(badgeNumber(page)).toHaveText('2');
    await notice(page).click();
    const box = page.locator('[data-shopping-suggestions]');
    await expect(box).toContainText('Vorschläge der Kinder (2)');

    const sweets = box.locator('[data-suggestion="Gummibärchen"]');
    await expect(sweets).toContainText('Lina Kind');
    await sweets.getByLabel('Artikel').fill('Fruchtgummi');
    await sweets.getByLabel('Menge').fill('1 Tüte');
    await sweets.getByRole('button', { name: 'Freigeben' }).click();

    await expect(page.locator('[data-shopping-item]').filter({ hasText: 'Fruchtgummi' })).toContainText('Lina Kind');
    // Updated right away, not only with the next poll (30 s)
    await expect(badgeNumber(page)).toHaveText('1');
    await box.locator('[data-suggestion="Limo"]').getByRole('button', { name: 'Ablehnen' }).click();
    await expect(box).toHaveCount(0);
    await expect(badges(page)).toHaveCount(0);
    expect(bring.state.purchase).toEqual([{ name: 'Fruchtgummi', specification: '1 Tüte' }]);
  });

  test('23. admin session sees the counter, also in the iPhone drawer; none without suggestions', async ({ page }) => {
    await open(page);
    const gate = page.getByRole('dialog');
    await gate.getByRole('button', { name: /Verwaltung/ }).click();
    await gate.getByLabel('Administrator-Passwort').fill('OneHomeE2E!2026');
    await gate.getByRole('button', { name: 'Entsperren' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('tab', { name: /Übersicht|Dashboard|Hub/i }).first().click();
    await expect(shoppingTab(page)).toBeVisible();
    await expect(notice(page)).toHaveCount(0);
    await expect(badges(page)).toHaveCount(0);

    // A child suggests something on another device; returning to the tab picks it up
    const cookie = await loginAsProfile(srv, 'profile-kid', '1234');
    const created = await fetch(`${srv.baseUrl}/api/shopping-suggestions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-Active-Profile-Id': 'profile-kid' },
      body: JSON.stringify({ name: 'Kakao' }),
    });
    expect(created.status).toBe(200);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(notice(page)).toContainText('1 Vorschlag wartet auf Freigabe');
    await expect(badgeNumber(page)).toHaveText('1');

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(notice(page)).toBeVisible();
    await page.getByRole('button', { name: 'Menü öffnen' }).click();
    const drawerEntry = page.getByRole('button', { name: /Vorräte & Einkauf/ });
    await expect(drawerEntry.locator('[data-suggestion-badge]')).toBeVisible();
  });

  test('24. child taps a catalog tile: a suggestion, nothing on the list or in Bring!', async ({ page }) => {
    const directWrites: string[] = [];
    page.on('request', (req) => {
      if (req.method() !== 'GET' && /\/api\/(hub|inventory|catalog|bring|shopping-list)/.test(req.url())) {
        directWrites.push(`${req.method()} ${req.url()}`);
      }
    });
    await openShoppingAs(page, 'Lina Kind', '1234');
    const box = page.locator('[data-shopping-suggestions]');
    await page.getByRole('button', { name: '„Bananen“ vorschlagen' }).click();

    await expect(page.getByRole('status').filter({ hasText: 'als Vorschlag eingereicht' })).toBeVisible();
    await expect(box.locator('[data-suggestion="Bananen"]')).toContainText('1 Bund');
    await expect(page.locator('[data-shopping-item]').filter({ hasText: 'Bananen' })).toHaveCount(0);
    expect(bring.state.purchase.map((i) => i.name)).not.toContain('Bananen');
    expect(directWrites).toEqual([]);
  });

  test('25. parent approves the catalog suggestion; a second tap by the child adds nothing', async ({ page, browser }) => {
    await openShoppingAs(page, 'Paula Eltern', '4321');
    const box = page.locator('[data-shopping-suggestions]');
    await box.locator('[data-suggestion="Bananen"]').getByRole('button', { name: 'Freigeben' }).click();
    await expect(page.locator('[data-shopping-item]').filter({ hasText: 'Bananen' })).toContainText('Lina Kind');
    expect(bring.state.purchase).toContainEqual({ name: 'Bananen', specification: '1 Bund' });
    // The parent's tiles still add directly
    await expect(page.getByRole('button', { name: /vorschlagen$/ })).toHaveCount(0);

    const kidContext = await browser.newContext({ locale: 'de-DE' });
    const kidPage = await kidContext.newPage();
    await openShoppingAs(kidPage, 'Lina Kind', '1234');
    await expect(kidPage.locator('[data-shopping-item]').filter({ hasText: 'Bananen' })).toHaveCount(1);
    await kidPage.getByRole('button', { name: '„Bananen“ vorschlagen' }).click();
    await expect(kidPage.getByRole('status').filter({ hasText: 'steht schon auf der Liste' })).toBeVisible();
    await expect(kidPage.locator('[data-suggestion="Bananen"]')).toHaveCount(0);
    await kidContext.close();
  });
});
