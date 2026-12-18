import { test, expect, type Browser } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createParentShoppingProfile, createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';

/**
 * "Neuer Google-Kalender-Termin": the target dropdown only offers calendars the profile may write to.
 * A child sees only the own calendar (never the family calendar), a parent the family and the own one;
 * holiday, read-only and other people's calendars are never offered.
 */
const source = (id: string, name: string, googleCalendarId: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  type: 'google_oauth',
  enabled: true,
  color: '#06b6d4',
  googleCalendarId,
  accessToken: 'test-token',
  tokenExpiry: Date.now() + 3_600_000,
  ...extra,
});

test.describe.serial('Calendar write targets (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    const settings = createTestSettingsFixture({ adminPassword: 'CalTargets!2026' }) as Record<string, any>;
    settings.calendars = [
      source('cal-fam', 'Familie', 'family@group.calendar.google.com'),
      source('cal-kid', 'Lina privat', 'lina@gmail.com', { ownerProfileId: 'profile-kid' }),
      source('cal-parent', 'Paula privat', 'paula@gmail.com', { ownerProfileId: 'profile-parent' }),
      source('cal-holiday', 'Feiertage in Deutschland', 'de.german#holiday@group.v.calendar.google.com'),
    ];
    const profiles = createTestProfilesFixture();
    profiles.profiles.push(createParentShoppingProfile() as (typeof profiles.profiles)[number]);
    srv = await startIsolatedServer({ serveDist: true, fixtures: { settings, profiles } });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  async function targetOptions(browser: Browser, profileName: string, pin: string): Promise<string[]> {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.route('**/api/weather**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
    );
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('dialog').getByRole('button', { name: new RegExp(profileName) }).click();
    const pinPad = page.getByRole('dialog', { name: new RegExp(profileName) });
    for (const digit of pin) await pinPad.getByRole('button', { name: digit, exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByTestId('shell-nav-calendars').click();
    const fab = page.getByTestId('shell-fab');
    await expect(fab).toHaveAttribute('data-fab-action', 'calendar-new-event');
    await fab.click();
    const select = page.getByLabel(/Ziel-Kalender|Target Calendar/);
    await expect(select).toBeVisible();
    const options = await select.locator('option').allTextContents();
    await context.close();
    return options.map((o) => o.trim());
  }

  test('a child may only pick the own calendar, no error text, no family calendar', async ({ browser }) => {
    const options = await targetOptions(browser, 'Lina Kind', '1234');
    expect(options).toEqual(['Lina privat (eigener Kalender)']);
  });

  test('a parent may pick the family calendar and the own one, but no holiday or foreign calendar', async ({ browser }) => {
    const options = await targetOptions(browser, 'Paula Eltern', '4321');
    expect(options.sort()).toEqual(['Familie (Familienkalender)', 'Paula privat (eigener Kalender)']);
  });
});
