import { test, expect, type Browser, type Page } from '@playwright/test';
import { startIsolatedServer, loginAsAdmin, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createRewardsHub, createRewardsProfiles } from '../helpers/rewardsFixtures.js';

const PASSWORD = 'PartyE2E!2026';

/** #42-#44: confetti on a finished task, the chest opening with its particles, cleaned up afterwards. */
test.describe.serial('Celebrations (E2E)', () => {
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
    const cookie = await loginAsAdmin(srv, PASSWORD);
    for (const profileId of ['profile-kid', 'profile-sibling']) {
      const res = await fetch(`${srv.baseUrl}/api/rewards/points/adjust`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId, delta: 200 }),
      });
      expect(res.ok).toBe(true);
    }
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  async function openTasks(browser: Browser, name: string, pin: string, reducedMotion: 'reduce' | 'no-preference') {
    // iPhone size: the dialog has to fit and nothing may widen the page
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.route('**/api/weather**', (route) => route.fulfill({ json: { ok: true, weather: null } }));
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('dialog').getByRole('button', { name: new RegExp(name) }).click();
    const pinPad = page.getByRole('dialog', { name: new RegExp(name) });
    for (const digit of pin) await pinPad.getByRole('button', { name: digit, exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // The profile switch closes open menus; wait for it before opening one
    await expect(page.getByTestId('shell-header')).toContainText(name);
    await page.getByTestId('shell-hamburger').click();
    await page.getByTestId('shell-drawer').getByRole('button', { name: /^Aufgaben/ }).first().click();
    await expect(page.getByTestId('shell-drawer')).toHaveAttribute('data-open', 'false');
    return { context, page, errors };
  }

  const overflowX = (page: Page) =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const confetti = (page: Page) => page.getByTestId('confetti');

  async function openBronzeChest(page: Page) {
    await page.getByRole('button', { name: /Truhe öffnen \(50 Pkt\.\)/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Bronze-Truhe' });
    await expect(dialog.getByTestId('treasure-chest')).toHaveAttribute('data-state', 'open');
    return dialog;
  }

  test('42. finishing a task rains confetti that is removed again', async ({ browser }) => {
    const { context, page, errors } = await openTasks(browser, 'Lina Kind', '1234', 'no-preference');
    await expect(confetti(page)).toHaveCount(0);
    await page.locator('[data-task="Aufgabe kid"]').getByTitle('Abhaken').click();
    await expect(confetti(page)).toHaveCount(1);
    await expect(confetti(page).locator('span')).toHaveCount(90);
    await expect(confetti(page)).toHaveCSS('pointer-events', 'none');
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    // Really visible: pieces fall through the screen, above every dialog layer
    await expect(confetti(page)).toHaveCSS('z-index', '70');
    const tops = () =>
      confetti(page).evaluate((el) => [...el.children].map((piece) => piece.getBoundingClientRect().top));
    const before = await tops();
    await expect.poll(async () => (await tops()).filter((top, i) => top > before[i] + 40).length).toBeGreaterThan(20);
    expect((await tops()).some((top) => top > 0 && top < 844)).toBe(true);
    await expect(confetti(page)).toHaveCount(0, { timeout: 6000 });
    expect(errors).toEqual([]);
    await context.close();
  });

  test('43. a chest shakes until the server answers, opens with particles and closes by itself', async ({ browser }) => {
    test.setTimeout(60_000);
    const { context, page, errors } = await openTasks(browser, 'Lina Kind', '1234', 'no-preference');
    await page.getByRole('button', { name: /Schatztruhen/ }).first().click();
    const chest = page.getByTestId('chest-card-chest-bronze').getByTestId('chest-art');
    await expect(chest).toHaveAttribute('data-state', 'ready');

    // Hold the answer back to look at the shaking chest
    let release = () => {};
    const answered = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/rewards/chests/open', async (route) => {
      await answered;
      await route.continue();
    });
    await page.getByRole('button', { name: /Truhe öffnen \(50 Pkt\.\)/ }).click();
    await expect(chest).toHaveAttribute('data-state', 'opening');
    await expect(chest).toHaveCSS('animation-name', 'oh-chest-anticipate');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    release();
    await expect(chest).toHaveAttribute('data-state', 'open');
    await expect(chest.locator('.chest-lid')).not.toHaveCSS('transform', 'none');
    await expect(page.getByTestId('chest-particles')).toHaveCount(1);
    await expect(page.getByTestId('chest-particles')).toHaveCSS('pointer-events', 'none');

    const first = page.getByRole('dialog', { name: 'Bronze-Truhe' });
    await expect(first.getByTestId('treasure-chest')).toHaveAttribute('data-state', 'open');
    await expect(first).toContainText('Lina Kind');
    await expect(first.getByTestId('chest-countdown')).toHaveCSS('animation-name', 'oh-chest-countdown');
    const box = await first.getByTestId('treasure-chest').boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(160);
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    await page.unroute('**/api/rewards/chests/open');
    await expect(page.getByTestId('chest-particles')).toHaveCount(0, { timeout: 6000 });
    // Closes by itself, not before ten seconds
    await page.waitForTimeout(6000);
    await expect(first).toBeVisible();
    await expect(first).toHaveCount(0, { timeout: 8000 });
    // The new voucher and booking light up shortly
    await expect(page.locator('.oh-new-entry[data-highlight]')).toHaveCount(2);
    await expect(page.locator('.oh-new-entry[data-highlight]')).toHaveCount(0, { timeout: 4000 });

    const second = await openBronzeChest(page);
    await second.getByRole('button', { name: /Ins Inventar/ }).click();
    await expect(second).toHaveCount(0);
    expect(errors).toEqual([]);
    await context.close();
  });

  test('44. with reduced motion the chest opens without shaking or particles', async ({ browser }) => {
    const { context, page, errors } = await openTasks(browser, 'Ben Kind', '2222', 'reduce');
    await page.getByRole('button', { name: /Schatztruhen/ }).first().click();
    const card = page.getByTestId('chest-card-chest-bronze').getByTestId('chest-art');
    await expect(card).toHaveCSS('animation-name', 'none');
    const dialog = await openBronzeChest(page);
    await expect(page.getByTestId('chest-particles')).toHaveCount(0);
    await expect(confetti(page)).toHaveCount(0);
    await expect(dialog.getByTestId('chest-countdown')).toBeHidden();
    await dialog.getByRole('button', { name: /Ins Inventar/ }).click();
    expect(errors).toEqual([]);
    await context.close();
  });
});
