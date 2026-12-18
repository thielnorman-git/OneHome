import { test, expect, type Browser, type Page } from '@playwright/test';
import { startIsolatedServer, loginAsAdmin, loginAsProfile, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createRewardsHub, createRewardsProfiles } from '../helpers/rewardsFixtures.js';

const PASSWORD = 'RewardsE2E!2026';

/**
 * #39-#41: rewards are only deleted after a confirmation, and tasks reach and pay the assignee.
 * #45/#46: a task pays once, and parents manage rewards from the task view.
 */
test.describe.serial('Rewards and task assignment (E2E)', () => {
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
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  async function open(browser: Browser) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.route('**/api/weather**', (route) => route.fulfill({ json: { ok: true, weather: null } }));
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    return { context, page, errors };
  }

  async function signIn(page: Page, profileName: string, pin: string) {
    await page.getByRole('dialog').getByRole('button', { name: new RegExp(profileName) }).click();
    const pinPad = page.getByRole('dialog', { name: new RegExp(profileName) });
    for (const digit of pin) await pinPad.getByRole('button', { name: digit, exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('tab', { name: /^Aufgaben/ }).first().click();
  }

  const rewardIds = async () => {
    const cookie = await loginAsAdmin(srv, PASSWORD);
    const res = await fetch(`${srv.baseUrl}/api/rewards`, { headers: { Cookie: cookie } });
    const body = (await res.json()) as { rewards: { rewards: Array<{ id: string }> } };
    return body.rewards.rewards.map((r) => r.id);
  };

  test('39. the admin deletes a reward only after confirming', async ({ browser }) => {
    const { context, page, errors } = await open(browser);
    const gate = page.getByRole('dialog', { name: /Profil auswählen/ });
    await gate.getByRole('button', { name: /Verwaltung/ }).first().click();
    await page.getByLabel(/Administrator-Passwort/).fill(PASSWORD);
    await page.getByRole('button', { name: /Entsperren/ }).click();
    await expect(gate).toBeHidden();
    // Belohnungen verwaltet man unter Aufgaben › Verwalten (kein eigener Admin-Reiter mehr)
    await page.getByRole('tab', { name: /^Aufgaben/ }).first().click();
    await page.getByRole('button', { name: /^Verwalten/ }).first().click();
    await page.getByRole('button', { name: /^Belohnungs-Pool/ }).click();

    const trash = page.getByRole('button', { name: /extra Bildschirm.*löschen/ });
    const dialog = page.getByRole('alertdialog', { name: 'Belohnung löschen?' });
    await trash.click();
    await dialog.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(trash).toBeVisible();
    expect(await rewardIds()).toContain('rew-screen-30');

    await trash.click();
    // A click beside the dialog must neither close it nor delete
    await page.mouse.click(5, 5);
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Endgültig löschen' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(trash).toHaveCount(0);
    expect(await rewardIds()).not.toContain('rew-screen-30');

    expect(errors).toEqual([]);
    await context.close();
  });

  test('40. a child sees a task from a list that is not assigned, without write controls there', async ({ browser }) => {
    const { context, page, errors } = await open(browser);
    await signIn(page, 'Lina Kind', '1234');
    const quickAdd = page.getByPlaceholder(/Eigene Notiz-Aufgabe/);
    await expect(page.locator('[data-task="Aufgabe kid"]')).toBeVisible();
    await expect(quickAdd).toBeVisible();

    await page.getByRole('main').getByText('Haushalt', { exact: true }).first().click();
    await expect(page.locator('[data-task="Aufgabe elsewhere"]')).toBeVisible();
    await expect(page.locator('[data-task="Aufgabe sibling"]')).toHaveCount(0);
    await expect(quickAdd).toHaveCount(0);

    expect(errors).toEqual([]);
    await context.close();
  });

  test("41. a parent ticks off a child's task and the child gets the points", async ({ browser }) => {
    const { context, page, errors } = await open(browser);
    await signIn(page, 'Paula Eltern', '4321');
    const task = page.locator('[data-task="Aufgabe kid"]');
    await task.getByTitle('Abhaken').click();
    await page.getByRole('dialog', { name: 'Wer hat es erledigt?' }).getByRole('button', { name: 'Lina Kind' }).click();
    await expect(page.getByText('+5 Pkt. an Lina Kind')).toBeVisible();

    const account = page.getByLabel('Mitglied wählen').locator('option');
    await expect(account.filter({ hasText: 'Lina Kind' })).toContainText('5 Pkt.');
    await expect(account.filter({ hasText: 'Paula Eltern' })).toContainText('0 Pkt.');

    expect(errors).toEqual([]);
    await context.close();
  });

  test('45. ticking a reopened task off again pays nothing', async ({ browser }) => {
    const { context, page, errors } = await open(browser);
    await signIn(page, 'Paula Eltern', '4321');
    await page.getByRole('button', { name: 'Alle', exact: true }).first().click();
    const task = page.locator('[data-task="Aufgabe kid"]');
    await task.getByTitle('Wieder öffnen').click();
    await task.getByTitle('Abhaken').click();
    await page.getByRole('dialog', { name: 'Wer hat es erledigt?' }).getByRole('button', { name: 'Lina Kind' }).click();
    await expect(page.getByText('Die Punkte dafür wurden schon gutgeschrieben.')).toBeVisible();

    const account = page.getByLabel('Mitglied wählen').locator('option');
    await expect(account.filter({ hasText: 'Lina Kind' })).toContainText('5 Pkt.');
    expect(errors).toEqual([]);
    await context.close();
  });

  test('46. a parent manages rewards from the task view, a child cannot', async ({ browser }) => {
    const parent = await open(browser);
    const { page } = parent;
    await signIn(page, 'Paula Eltern', '4321');
    await page.getByRole('button', { name: 'Verwalten' }).click();

    // Correct a balance by hand
    const row = page.locator('div.rounded-2xl').filter({ has: page.getByPlaceholder('+/- Pkt.') });
    const kidRow = row.filter({ hasText: 'Lina Kind' }).last();
    await kidRow.getByPlaceholder('+/- Pkt.').fill('100');
    await kidRow.getByRole('button', { name: 'Buchen' }).click();
    await expect(page.getByText('Punkte angepasst.')).toBeVisible();
    await expect(kidRow).toContainText('105 Pkt.');

    await page.getByRole('button', { name: /^Belohnungs-Pool/ }).click();
    await expect(page.getByRole('button', { name: 'Neue Belohnung' })).toBeVisible();
    await page.getByRole('button', { name: 'Aufgaben-Verknüpfung' }).click();
    await expect(page.getByRole('button', { name: /Alltags-Aufgaben/ })).toHaveCount(1);

    // Fulfill a voucher the child has bought
    const cookie = await loginAsProfile(srv, 'profile-kid', '1234');
    const bought = await fetch(`${srv.baseUrl}/api/rewards/direct/redeem`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ rewardId: 'rew-dinner-choice' }),
    });
    expect(bought.ok).toBe(true);
    await page.getByRole('button', { name: 'Aufgaben', exact: true }).last().click();
    await page.getByRole('button', { name: 'Verwalten' }).click();
    await page.getByRole('button', { name: 'Gutscheine & Verlauf' }).click();
    await page.getByRole('button', { name: '✓ Eingelöst' }).click();
    await expect(page.getByText('✓ Abgehakt')).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    ).toBeLessThanOrEqual(0);
    expect(parent.errors).toEqual([]);
    await parent.context.close();

    const kid = await open(browser);
    await signIn(kid.page, 'Lina Kind', '1234');
    await expect(kid.page.getByRole('button', { name: /Schatztruhen/ }).first()).toBeVisible();
    await expect(kid.page.getByRole('button', { name: 'Verwalten' })).toHaveCount(0);
    expect(kid.errors).toEqual([]);
    await kid.context.close();
  });
});
