import { test, expect, type Browser, type Page } from '@playwright/test';
import { startIsolatedServer, loginAsAdmin, loginAsProfile, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createRewardsHub, createRewardsProfiles } from '../helpers/rewardsFixtures.js';

const PASSWORD = 'VisibilityE2E!2026';

/** #47/#48: others show points, opened chests and a running streak; vouchers and history stay private. */
test.describe.serial('Rewards visibility (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: PASSWORD }),
        profiles: createRewardsProfiles(),
        hub: createRewardsHub(),
      },
    });
    const admin = await loginAsAdmin(srv, PASSWORD);
    const post = async (url: string, cookie: string, body: object) => {
      const res = await fetch(`${srv.baseUrl}${url}`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(res.ok).toBe(true);
    };
    await post('/api/rewards/points/adjust', admin, { profileId: 'profile-sibling', delta: 200, reason: 'Bens Buchung' });
    const sibling = await loginAsProfile(srv, 'profile-sibling', '2222');
    await post('/api/rewards/direct/redeem', sibling, { rewardId: 'rew-dinner-choice' });
    await post('/api/rewards/chests/open', sibling, { chestId: 'chest-bronze' });
    await post('/api/rewards/streak/adjust', admin, { profileId: 'profile-sibling', currentStreak: 3 });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  async function open(browser: Browser, profileName: string, pin: string) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.route('**/api/weather**', (route) => route.fulfill({ json: { ok: true, weather: null } }));
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('dialog').getByRole('button', { name: new RegExp(profileName) }).click();
    const pinPad = page.getByRole('dialog', { name: new RegExp(profileName) });
    for (const digit of pin) await pinPad.getByRole('button', { name: digit, exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByText(`Dashboard · ${profileName}`).first()).toBeVisible();
    return { context, page, errors };
  }

  async function openTasks(page: Page) {
    await page.getByRole('button', { name: 'Menü öffnen' }).click();
    await page.locator('.oh-mobile-drawer-root').getByRole('button', { name: /^Aufgaben/ }).click();
  }

  const row = (page: Page, id: string) => page.locator(`[data-member-progress="${id}"]`);
  const overflow = (page: Page) =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

  test("47. a child sees others' progress and streak, but not their vouchers or history", async ({ browser }) => {
    const { context, page, errors } = await open(browser, 'Lina Kind', '1234');
    await openTasks(page);

    await expect(row(page, 'profile-sibling')).toContainText('1 Truhe');
    await expect(page.getByText('Familien-Streaks & Punkte')).toBeVisible();
    await expect(row(page, 'profile-sibling')).toContainText('🔥 3');
    await expect(row(page, 'profile-sibling')).not.toContainText('/5');
    // No streak, no marker; nothing earned yet reads like any other value
    await expect(row(page, 'profile-parent')).not.toContainText('🔥');
    await expect(row(page, 'profile-parent')).toHaveText(/0 Truhen\s*0 Pkt\./);
    await expect(row(page, 'profile-kid')).toContainText('🔥 0/5');
    expect(await overflow(page)).toBeLessThanOrEqual(0);

    await page.getByRole('button', { name: /Schatztruhen/ }).first().click();
    await expect(page.getByText(/Noch keine Gutscheine gewonnen/)).toBeVisible();
    await expect(page.getByText('Noch keine Punkte-Buchungen.')).toBeVisible();
    await expect(page.getByText('Bens Buchung')).toHaveCount(0);
    await expect(page.getByText('Alle offenen Familien-Gutscheine')).toHaveCount(0);

    expect(errors).toEqual([]);
    await context.close();
  });

  test('48. a parent sees every vault', async ({ browser }) => {
    const { context, page, errors } = await open(browser, 'Paula Eltern', '4321');
    await openTasks(page);

    await expect(row(page, 'profile-sibling')).toContainText('🔥 3');
    await expect(row(page, 'profile-sibling')).toContainText('1 Truhe');
    await expect(row(page, 'profile-kid')).not.toContainText('🔥');
    await page.getByRole('button', { name: /Schatztruhen/ }).first().click();
    await expect(page.getByText(/Alle offenen Familien-Gutscheine \(2\)/)).toBeVisible();
    await page.getByLabel('Mitglied wählen').selectOption('profile-sibling');
    await expect(page.getByText('Bens Buchung')).toBeVisible();

    expect(errors).toEqual([]);
    await context.close();
  });
});
