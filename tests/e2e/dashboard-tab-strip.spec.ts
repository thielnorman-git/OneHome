import { test, expect, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';

/**
 * The dashboard quick-access strip is a tablet control (768px-1199px). Regression: the unlayered
 * `.oh-tab-strip { display: flex }` overrode `hidden`, so it also showed on the wall display.
 */
test.describe.serial('Dashboard quick-access strip (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    const settings = createTestSettingsFixture({ adminPassword: 'TabStripE2E!2026' });
    Object.assign(settings.dashboardPrefs, {
      designPreset: 'swiss_grid',
      navLayout: 'top',
      colorMode: 'dark',
    });
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings,
        profiles: createTestProfilesFixture(),
      },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  async function openDashboard(page: Page, width: number, height: number) {
    await page.setViewportSize({ width, height });
    await page.route('**/api/weather**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
    );
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    const gate = page.getByRole('dialog', { name: /Profil auswählen|Select profile/i });
    await expect(gate).toBeVisible({ timeout: 10_000 });
    await gate.getByRole('button', { name: /Norman Admin/ }).first().click();
    await expect(gate).toBeHidden({ timeout: 10_000 });
    await expect(page.locator('[data-widget-id]').first()).toBeAttached();
  }

  const strip = (page: Page) => page.getByRole('tablist', { name: /Dashboard-Bereiche|Dashboard Sections/ });
  const visibleWidgets = (page: Page) =>
    page.locator('[data-widget-id]:visible').evaluateAll((els) => els.map((el) => el.getAttribute('data-widget-id')));

  test('14. wall display (1920px): no quick-access strip, all widgets visible', async ({ page }) => {
    await openDashboard(page, 1920, 1080);
    // The strip is in the DOM; it must be hidden by CSS
    await expect(page.locator('.oh-tab-strip[role="tablist"]')).toHaveCount(1);
    await expect(strip(page)).toBeHidden();
    expect((await visibleWidgets(page)).length).toBeGreaterThan(1);

    // Boundary: desktop starts at 1200px
    await page.setViewportSize({ width: 1200, height: 900 });
    await expect(strip(page)).toBeHidden();
    await page.setViewportSize({ width: 1199, height: 900 });
    await expect(strip(page)).toBeVisible();
  });

  test('15. tablet (1024px): tapping a strip entry switches the visible widget', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await openDashboard(page, 1024, 768);

    await expect(strip(page)).toBeVisible();
    const tabs = strip(page).getByRole('tab');
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
    const before = await visibleWidgets(page);
    expect(before).toHaveLength(1);

    await tabs.nth(1).click();
    await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => visibleWidgets(page)).not.toEqual(before);
    expect(await visibleWidgets(page)).toHaveLength(1);
    expect(pageErrors).toEqual([]);
  });
});
