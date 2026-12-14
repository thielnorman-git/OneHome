import { test, expect, type Browser, type Page } from '@playwright/test';
import { startIsolatedServer, loginAsAdmin, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createRewardsHub, createRewardsProfiles } from '../helpers/rewardsFixtures.js';

const PASSWORD = 'PartyE2E!2026';

/** #42-#44: confetti on a finished task and on an opened chest, cleaned up afterwards. */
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
    await expect(page.getByText(`Dashboard ${String.fromCharCode(183)} ${name}`)).toBeVisible();
    await page.locator('.oh-mobile-trigger').filter({ visible: true }).first().click();
    await page.locator('.oh-mobile-drawer-root').getByRole('button', { name: /^Aufgaben/ }).first().click();
    await expect(page.locator('.oh-mobile-drawer-root')).toHaveCSS('opacity', '0');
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

  test('43. a chest opens large with confetti, closes by itself and can be opened again', async ({ browser }) => {
    test.setTimeout(60_000);
    const { context, page, errors } = await openTasks(browser, 'Lina Kind', '1234', 'no-preference');
    await page.getByRole('button', { name: /Schatztruhen/ }).first().click();

    // Hold the answer back to look at the closed chest
    let release = () => {};
    const answered = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/api/rewards/chests/open', async (route) => {
      await answered;
      await route.continue();
    });
    await page.getByRole('button', { name: /Truhe öffnen \(50 Pkt\.\)/ }).click();
    const first = page.getByRole('dialog', { name: 'Bronze-Truhe' });
    const chest = first.getByTestId('treasure-chest');
    await expect(chest).toHaveAttribute('data-state', 'closed');
    await expect(chest).toHaveCSS('animation-name', 'oh-chest-shake');
    release();
    await expect(chest).toHaveAttribute('data-state', 'open');
    await expect(chest.locator('.oh-chest-lid')).not.toHaveCSS('transform', 'none');
    await expect(chest.locator('.oh-chest-prize')).toHaveCSS('opacity', '1');
    await page.unroute('**/api/rewards/chests/open');
    await expect(confetti(page)).toHaveCount(1);
    const box = await first.getByTestId('treasure-chest').boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(160);
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    await expect(confetti(page)).toHaveCount(0, { timeout: 6000 });
    await expect(first).toHaveCount(0, { timeout: 12_000 });

    const second = await openBronzeChest(page);
    await expect(confetti(page)).toHaveCount(1);
    await second.getByRole('button', { name: 'Schließen' }).click();
    await expect(second).toHaveCount(0);
    expect(errors).toEqual([]);
    await context.close();
  });

  test('44. with reduced motion the chest opens without shaking or confetti', async ({ browser }) => {
    const { context, page, errors } = await openTasks(browser, 'Ben Kind', '2222', 'reduce');
    await page.getByRole('button', { name: /Schatztruhen/ }).first().click();
    const dialog = await openBronzeChest(page);
    await expect(dialog.getByTestId('treasure-chest')).toHaveCSS('animation-name', 'none');
    await expect(confetti(page)).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Schließen' }).click();
    expect(errors).toEqual([]);
    await context.close();
  });
});