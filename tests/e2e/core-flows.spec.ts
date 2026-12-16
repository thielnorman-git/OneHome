import { test, expect, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import {
  createTestProfilesFixture,
  createTestSettingsFixture,
  createTestWebUntisCacheFixture,
} from '../helpers/fixtures.js';

/**
 * Playwright E2E Suite for OneHome's 7 Core Flows.
 * Manages an isolated OneHome subprocess in `beforeAll`/`afterAll` with a fresh
 * temp `data/` directory (only `dist/` is copied, never `node_modules`) so
 * production `data/*.json` is never touched and Windows teardown exits cleanly.
 */

const ADMIN_PW = 'OneHomeE2E!2026';

async function selectAdminFromGateIfVisible(page: Page) {
  const gateDialog = page.getByRole('dialog').first();
  const visible = await gateDialog
    .waitFor({ state: 'visible', timeout: 5_000 })
    .then(() => true)
    .catch(() => false);
  if (visible) {
    const adminCard = gateDialog.getByRole('button', { name: /Norman Admin/i }).first();
    await adminCard.waitFor({ state: 'visible', timeout: 3_000 });
    await adminCard.click();
    await expect(gateDialog).toBeHidden({ timeout: 5_000 });
  }
}

test.describe.serial('OneHome 7 Core Flows (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: '' }),
        profiles: createTestProfilesFixture(),
        webuntisCache: createTestWebUntisCacheFixture(),
      },
    });
  });

  test.afterAll(async () => {
    if (srv) {
      await srv.stop();
    }
  });

  test('1. Initial Setup — app boots cleanly and configures initial admin password', async ({
    page,
    request,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const statusBefore = await request.get(`${srv.baseUrl}/api/admin/auth/status`);
    expect(statusBefore.ok()).toBe(true);
    expect((await statusBefore.json()).configured).toBe(false);

    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await selectAdminFromGateIfVisible(page);
    await expect(page.getByRole('banner')).toBeVisible();

    // Open Admin/Settings via Card Board right ToolbarDrawer
    const gearBtn = page.getByTestId('shell-toolbar-trigger');
    await expect(gearBtn).toBeVisible();
    await gearBtn.click();
    await page.getByTestId('toolbar-drawer-settings').click();

    // Set the initial admin password in the modal (password + confirmation)
    const fields = page.locator('input[type="password"]');
    await expect(fields).toHaveCount(2);
    await fields.nth(0).fill(ADMIN_PW);
    await fields.nth(1).fill(ADMIN_PW);
    const unlocked = page.waitForResponse(
      (r) => r.url().endsWith('/api/admin/auth/unlock') && r.request().method() === 'POST'
    );
    await page.getByRole('button', { name: /Festlegen|entsperren|Unlock|Set/i }).first().click();
    expect((await unlocked).status()).toBe(200);

    const statusAfter = await request.get(`${srv.baseUrl}/api/admin/auth/status`);
    expect((await statusAfter.json()).configured).toBe(true);
    expect(pageErrors).toEqual([]);
  });

  test('2. Admin Login & 3. Logout — unlock admin session and log out cleanly', async ({
    page,
    request,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await request.post(`${srv.baseUrl}/api/admin/auth/logout`);
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await selectAdminFromGateIfVisible(page);

    const loginResult = await page.evaluate(async (pw) => {
      const bad = await fetch('/api/admin/auth/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'invalid-password' }),
      });
      const good = await fetch('/api/admin/auth/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: pw }),
      });
      return { badStatus: bad.status, goodStatus: good.status };
    }, ADMIN_PW);

    expect(loginResult.badStatus).toBe(401);
    expect(loginResult.goodStatus).toBe(200);

    const logoutStatus = await page.evaluate(async () => {
      const res = await fetch('/api/admin/auth/logout', { method: 'POST' });
      return res.status;
    });
    expect(logoutStatus).toBe(200);
    expect(pageErrors).toEqual([]);
  });

  test('4. Profile Switching — switch between Norman Admin and PIN-protected Lina Kind', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await selectAdminFromGateIfVisible(page);

    const switchResult = await page.evaluate(async () => {
      const badPin = await fetch('/api/profiles/profile-kid/verify-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '0000' }),
      });
      const okPin = await fetch('/api/profiles/profile-kid/verify-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '1234' }),
      });
      const sess = await fetch('/api/session/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId: 'profile-kid', pin: '1234' }),
      });
      return { badPin: badPin.status, okPin: okPin.status, sess: sess.status };
    });

    expect(switchResult.badPin).toBe(401);
    expect(switchResult.okPin).toBe(200);
    expect(switchResult.sess).toBe(200);

    await page.evaluate(async () => {
      await fetch('/api/session/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId: 'profile-admin', isAdmin: true }),
      });
    });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await selectAdminFromGateIfVisible(page);
    expect(pageErrors).toEqual([]);
  });

  test('5. Dashboard Loading — Overview renders cleanly without runtime errors', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/api/weather**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          locationName: 'Berlin',
          temperatureC: 12,
          conditionLabel: 'Klar',
          hourly: [],
          daily: [],
        }),
      })
    );

    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await selectAdminFromGateIfVisible(page);

    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.getByRole('tab', { name: /bersicht|Overview/i }).first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('6. Calendar Loading — Calendars tab renders without errors', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await selectAdminFromGateIfVisible(page);

    const calTab = page.getByRole('tab', { name: /Kalender|Calendar/i }).first();
    await expect(calTab).toBeVisible();
    await calTab.click();

    await expect(page.getByText(/Kalender|Monat|Woche|Heute|Today/i).first()).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('7. Timetable Loading — Timetables tab renders seeded WebUntis schedule', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await selectAdminFromGateIfVisible(page);

    const ttTab = page.getByRole('tab', { name: /Stundenpl|Timetable|Schule/i }).first();
    await expect(ttTab).toBeVisible();
    await ttTab.click();

    await expect(
      page.getByText(/Stundenpl|Mathematik|WebUntis|Klassenbuch|Hausaufgaben/i).first()
    ).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('8. Dashboard Grid Sizing — toggling S/M/L updates widget grid size immediately and persists across reload', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/api/weather**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, weather: null }),
      })
    );

    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await selectAdminFromGateIfVisible(page);

    // Enter Dashboard Layout Customize mode via Card Board right ToolbarDrawer
    await page.getByTestId('shell-toolbar-trigger').click();
    const customizeBtn = page.getByTestId('drawer-overview-customize');
    await expect(customizeBtn).toBeVisible();
    await customizeBtn.click();

    const calendarsWidget = page.locator('[data-widget-id="calendars"]');
    await expect(calendarsWidget).toBeVisible();

    // Switch calendars widget to Small (S) and verify immediate DOM & aria-pressed update + persistence response
    const smBtn = page.locator('[data-widget-size-btn="calendars-sm"]');
    await expect(smBtn).toBeVisible();
    const saveSmPromise = page.waitForResponse(
      (r) => r.url().includes('/api/overview-layout') && r.request().method() === 'PUT'
    );
    await smBtn.click();
    expect((await saveSmPromise).status()).toBe(200);
    await expect(calendarsWidget).toHaveAttribute('data-widget-size', 'sm');
    await expect(smBtn).toHaveAttribute('aria-pressed', 'true');

    // Switch calendars widget to Large (L) and verify immediate update + persistence across page reload
    const lgBtn = page.locator('[data-widget-size-btn="calendars-lg"]');
    const saveLgPromise = page.waitForResponse(
      (r) => r.url().includes('/api/overview-layout') && r.request().method() === 'PUT'
    );
    await lgBtn.click();
    expect((await saveLgPromise).status()).toBe(200);
    await expect(calendarsWidget).toHaveAttribute('data-widget-size', 'lg');
    await expect(lgBtn).toHaveAttribute('aria-pressed', 'true');

    // Reload and confirm persisted size 'lg'
    await page.reload({ waitUntil: 'domcontentloaded' });
    await selectAdminFromGateIfVisible(page);
    await expect(page.locator('[data-widget-id="calendars"]')).toHaveAttribute('data-widget-size', 'lg');
    expect(pageErrors).toEqual([]);
  });

  test('9. Chefkoch Search Pagination & Recipe Preview Dialog — renders 24+ results, loads more, and previews ingredients before scheduling', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/api/recipes/chefkoch/search**', (route) => {
      const url = new URL(route.request().url());
      const offset = Number(url.searchParams.get('offset') ?? '0');
      const count = offset === 0 ? 24 : 6;
      const recipes = Array.from({ length: count }, (_, idx) => {
        const num = offset + idx + 1;
        return {
          id: `ck-mock-${num}`,
          title: `Pasta Spezial #${num}`,
          url: `https://www.chefkoch.de/rezepte/${10000 + num}/`,
          prepTime: '25 min',
          servings: '4',
          rating: 4.8,
          ingredients: [],
        };
      });
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          recipes,
          totalCount: 30,
          limit: 24,
          offset,
          hasMore: offset === 0,
        }),
      });
    });

    await page.route('**/api/recipes/chefkoch/preview**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          recipe: {
            id: 'ck-mock-1',
            title: 'Pasta Spezial #1',
            url: 'https://www.chefkoch.de/rezepte/10001/',
            prepTime: '25 min',
            servings: '4',
            rating: 4.8,
            ingredients: ['500 g Spaghetti', '200 g Kirschtomaten', '2 Knoblauchzehen'],
            instructions: '1. Nudeln al dente kochen.\n2. Tomaten mit Knoblauch anbraten und mischen.',
          },
        }),
      })
    );

    // Editing the meal plan needs real rights: a PIN-less admin profile only has member rights,
    // so sign in with the admin password
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    const gate = page.getByRole('dialog').first();
    await gate.getByRole('button', { name: /Verwaltung|Administration/ }).first().click();
    await page.getByLabel(/Administrator-Passwort|Administrator password/).fill(ADMIN_PW);
    await page.getByRole('button', { name: /Entsperren|Unlock/ }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Navigate to Meals tab
    const mealsTab = page.getByRole('tab', { name: /Essen|Meals|Rezepte/i }).first();
    await expect(mealsTab).toBeVisible();
    await mealsTab.click();

    // Open Recipes sub-tab
    const recipesSubTab = page
      .getByRole('button', { name: /Rezepte|Recipes/i })
      .first();
    await expect(recipesSubTab).toBeVisible();
    await recipesSubTab.click();

    // Search for "Pasta"
    const searchInput = page.locator('input[placeholder*="Chefkoch"], input[placeholder*="Pasta"], input[placeholder*="Rezept"]').first();
    await searchInput.fill('Pasta');
    await searchInput.press('Enter');

    // Verify 24 cards rendered
    await expect(page.locator('[data-chefkoch-card]')).toHaveCount(24);

    // Click "Mehr laden" and verify 30 cards rendered
    const loadMoreBtn = page.locator('[data-chefkoch-load-more]');
    await expect(loadMoreBtn).toBeVisible();
    await loadMoreBtn.click();
    await expect(page.locator('[data-chefkoch-card]')).toHaveCount(30);

    // Click first recipe card to open the central Dialog preview
    await page.locator('[data-chefkoch-card="ck-mock-1"]').getByRole('button').first().click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('Pasta Spezial #1');
    await expect(dialog).toContainText('500 g Spaghetti');
    await expect(dialog).toContainText('200 g Kirschtomaten');
    await expect(dialog).toContainText('Nudeln al dente kochen.');
    await expect(
      dialog.getByRole('button', { name: /In Essensplan übernehmen|Add to meal plan/i })
    ).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: /Als eigenes Rezept speichern|Save as own recipe/i })
    ).toBeVisible();

    expect(pageErrors).toEqual([]);
  });
});
