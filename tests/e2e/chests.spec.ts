import { test, expect, type Browser, type Page } from '@playwright/test';
import { startIsolatedServer, loginAsAdmin, loginAsProfile, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createRewardsHub, createRewardsProfiles } from '../helpers/rewardsFixtures.js';
import { feedbackTask } from '../helpers/feedbackFixtures.js';

const PASSWORD = 'ChestE2E!2026';
const OPEN = '**/api/rewards/chests/open';

/** Treasure chests: failed opening, double tap, the streak bonus chest and the pool preview. */
test.describe.serial('Treasure chests (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    const hub = createRewardsHub();
    hub.todoLists[0].items.push(
      feedbackTask('streakbonus', ['profile-kid'], { requiresApproval: false, unlocksBonusChestId: 'chest-streak' })
    );
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: PASSWORD }),
        profiles: createRewardsProfiles(),
        hub,
      },
    });
    const admin = await loginAsAdmin(srv, PASSWORD);
    const post = async (path: string, cookie: string, body: object) => {
      const res = await fetch(`${srv.baseUrl}${path}`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(res.ok, path).toBe(true);
    };
    await post('/api/rewards/points/adjust', admin, { profileId: 'profile-kid', delta: 130 });
    await post('/api/rewards/streak/adjust', admin, { profileId: 'profile-kid', currentStreak: 5 });
    const kid = await loginAsProfile(srv, 'profile-kid', '1234');
    await post('/api/todos/list-kids/items/streakbonus/complete', kid, {});
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  async function openChests(browser: Browser, viewport = { width: 1920, height: 1080 }) {
    const context = await browser.newContext({ viewport, reducedMotion: 'no-preference' });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.route('**/api/weather**', (route) => route.fulfill({ json: { ok: true, weather: null } }));
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('dialog').getByRole('button', { name: /Lina Kind/ }).click();
    const pinPad = page.getByRole('dialog', { name: /Lina Kind/ });
    for (const digit of '1234') await pinPad.getByRole('button', { name: digit, exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button', { name: /^Aufgaben/ }).filter({ visible: true }).first().click();
    await page.getByRole('button', { name: /Schatztruhen/ }).first().click();
    await expect(page.getByTestId('chest-card-chest-bronze')).toBeVisible();
    return { context, page, errors };
  }

  const art = (page: Page, id: string) => page.getByTestId(`chest-card-${id}`).getByTestId('chest-art');

  test('states, unique gradient ids, streak pill, pool preview and sound toggle', async ({ browser }) => {
    for (const viewport of [{ width: 1920, height: 1080 }, { width: 1280, height: 720 }]) {
      const { context, page, errors } = await openChests(browser, viewport);
      await expect(art(page, 'chest-bronze')).toHaveAttribute('data-state', 'ready');
      await expect(art(page, 'chest-gold')).toHaveAttribute('data-state', 'locked');
      await expect(art(page, 'chest-gold')).toHaveCSS('animation-name', 'none');
      await expect(page.getByTestId('bonus-chest').getByTestId('chest-art')).toHaveAttribute('data-tier', 'streak');
      await expect(page.getByTestId('streak-pill-chest')).toHaveAttribute('data-tier', 'streak');
      const ids = await page.evaluate(() => [...document.querySelectorAll('.oh-chest-art [id]')].map((e) => e.id));
      expect(new Set(ids).size).toBe(ids.length);
      const heights = await Promise.all(
        ['chest-bronze', 'chest-silver', 'chest-gold'].map(
          async (id) => (await page.getByTestId(`chest-card-${id}`).boundingBox())!.height
        )
      );
      expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      ).toBeLessThanOrEqual(0);

      const sound = page.getByRole('button', { name: 'Truhen-Ton' });
      expect((await sound.boundingBox())!.width).toBeGreaterThanOrEqual(44);
      await expect(sound).toHaveAttribute('aria-pressed', 'false');

      await page.getByTestId('chest-card-chest-bronze').getByRole('button', { name: /mögliche Belohnungen/ }).click();
      const pool = page.getByRole('dialog', { name: /Bronze-Truhe: mögliche Belohnungen/ });
      await expect(pool.getByRole('listitem').first()).toBeVisible();
      await pool.getByRole('button', { name: 'Schließen' }).click();
      await expect(pool).toHaveCount(0);
      expect(errors).toEqual([]);
      await context.close();
    }
  });

  test('a failed opening returns to ready and shows no prize', async ({ browser }) => {
    const { context, page, errors } = await openChests(browser);
    await page.route(OPEN, (route) =>
      route.fulfill({ status: 500, json: { ok: false, error: 'Truhe klemmt.' } })
    );
    await page.getByRole('button', { name: /Truhe öffnen \(50 Pkt\.\)/ }).click();
    await expect(page.getByText('Truhe klemmt.')).toBeVisible();
    await expect(art(page, 'chest-bronze')).toHaveAttribute('data-state', 'ready');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByTestId('chest-particles')).toHaveCount(0);
    // A lost connection ends the same way
    await page.unroute(OPEN);
    await page.route(OPEN, (route) => route.abort());
    await page.getByRole('button', { name: /Truhe öffnen \(50 Pkt\.\)/ }).click();
    await expect(art(page, 'chest-bronze')).toHaveAttribute('data-state', 'ready');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(errors).toEqual([]);
    await context.close();
  });

  test('a double tap sends one request', async ({ browser }) => {
    const { context, page, errors } = await openChests(browser);
    let requests = 0;
    page.on('request', (req) => {
      if (req.url().includes('/api/rewards/chests/open')) requests += 1;
    });
    // Both clicks in one task, before React has disabled the button
    await page
      .getByRole('button', { name: /Truhe öffnen \(50 Pkt\.\)/ })
      .evaluate((button: HTMLButtonElement) => {
        button.click();
        button.click();
      });
    const dialog = page.getByRole('dialog', { name: 'Bronze-Truhe' });
    await expect(dialog).toBeVisible();
    expect(requests).toBe(1);
    await dialog.getByRole('button', { name: /Ins Inventar/ }).click();
    expect(errors).toEqual([]);
    await context.close();
  });

  test('the streak bonus chest opens in its own row', async ({ browser }) => {
    const { context, page, errors } = await openChests(browser);
    let release = () => {};
    const answered = new Promise<void>((resolve) => (release = resolve));
    await page.route(OPEN, async (route) => {
      await answered;
      await route.continue();
    });
    const row = page.getByTestId('bonus-chest');
    await row.getByRole('button', { name: 'Öffnen' }).click();
    await expect(row.getByTestId('chest-art')).toHaveAttribute('data-state', 'opening');
    release();
    await expect(row.getByTestId('chest-art')).toHaveAttribute('data-state', 'open');
    const dialog = page.getByRole('dialog', { name: /Truhe/ });
    await expect(dialog.getByTestId('treasure-chest')).toHaveAttribute('data-tier', 'streak');
    await dialog.getByRole('button', { name: /Ins Inventar/ }).click();
    await expect(row).toHaveCount(0);
    expect(errors).toEqual([]);
    await context.close();
  });
});
