import { expect, test } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';

const PASSWORD = 'Needle-Test-2026!';

/** The current-time line must never make the time grid scroll, also at the very end of the shown hours. */
test.describe('Calendar current-time line', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    const settings = createTestSettingsFixture({ adminPassword: PASSWORD });
    Object.assign(settings.dashboardPrefs, { designPreset: 'card_board', navLayout: 'left' });
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: { settings, profiles: createTestProfilesFixture() },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  // A Tuesday: the grid shows 07:00 to 20:00 without later entries
  for (const time of ['12:00', '19:58', '20:00']) {
    test(`at ${time} the five day view does not scroll inside the page`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        locale: 'de-DE',
        timezoneId: 'Europe/Berlin',
      });
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date(`2026-12-22T${time}:00+01:00`));
      await page.goto(srv.baseUrl);
      const gate = page.getByRole('dialog', { name: /Profil auswählen/ });
      await gate.getByRole('button', { name: /Verwaltung/ }).first().click();
      await page.getByLabel(/Administrator-Passwort/).fill(PASSWORD);
      await page.getByRole('button', { name: /Entsperren/ }).click();
      await expect(gate).toBeHidden();

      await page.getByTestId('shell-hamburger').click();
      await page.getByTestId('shell-drawer').getByTestId('shell-nav-calendars').click();
      await page.getByTestId('calendar-view-dropdown-trigger').filter({ visible: true }).first().click();
      await page.getByTestId('calendar-mode-five_day').click();

      const grid = page.locator('#onehome-main div.overflow-x-auto').filter({ hasText: 'Time' });
      await expect(grid).toBeVisible();
      expect(await grid.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
      await context.close();
    });
  }
});
