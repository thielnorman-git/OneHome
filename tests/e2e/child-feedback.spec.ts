import { test, expect, type Browser, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createFeedbackProfiles, feedbackTask } from '../helpers/feedbackFixtures.js';

/**
 * #29/#30: two devices. A parent decides on a task and a shopping suggestion, the child's screen
 * shows the answer without a reload.
 */
test.describe.serial('Feedback for children (E2E)', () => {
  let srv: IsolatedServer;
  const title = 'Aufgabe Zimmer';

  test.beforeAll(async () => {
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: 'ChildFeedbackE2E!2026' }),
        profiles: createFeedbackProfiles(),
        hub: {
          shoppingList: [],
          todoLists: [
            { id: 'list', name: 'Familie', color: '#0ea5e9', items: [feedbackTask('Zimmer', ['profile-kid'])] },
          ],
        },
      },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  async function device(browser: Browser, profileName: string, pin: string, tab: RegExp) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    await page.route('**/api/weather**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
    );
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('dialog').getByRole('button', { name: new RegExp(profileName) }).click();
    const pinPad = page.getByRole('dialog', { name: new RegExp(profileName) });
    for (const digit of pin) await pinPad.getByRole('button', { name: digit, exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('tab', { name: tab }).first().click();
    return { context, page, errors };
  }

  /** Survives only as long as the page is not reloaded. */
  const mark = (page: Page) => page.evaluate(() => ((window as unknown as { sameDocument: boolean }).sameDocument = true));
  const marked = (page: Page) => page.evaluate(() => (window as unknown as { sameDocument?: boolean }).sameDocument);

  test('29. a rejected and then approved task shows up on the child\'s screen', async ({ browser }) => {
    const kid = await device(browser, 'Lina Kind', '1234', /^Aufgaben/);
    const row = kid.page.locator(`[data-task="${title}"]`);
    await mark(kid.page);
    await row.getByTitle('Abhaken').click();
    await expect(row).toContainText('Wartet auf Freigabe');

    const parent = await device(browser, 'Paula Eltern', '4321', /^Aufgaben/);
    const parentRow = parent.page.locator(`[data-task="${title}"]`);
    await parentRow.getByRole('button', { name: 'Zurück', exact: true }).click();

    const feedback = kid.page.locator('[data-task-feedback]');
    await expect(feedback.locator('[data-task-review="rejected"]')).toContainText('Bitte nochmal');
    await expect(feedback).toContainText('Paula Eltern');
    await expect(row).toContainText('Bitte nochmal');

    await row.getByTitle('Abhaken').click();
    await expect(feedback).toHaveCount(0);
    await parentRow.getByRole('button', { name: /Bestätigen/ }).click();
    await parent.page.getByRole('dialog', { name: 'Wer hat es erledigt?' }).getByRole('button', { name: 'Freigeben' }).click();
    await expect(feedback.locator('[data-task-review="approved"]')).toContainText('Genehmigt');

    expect(await marked(kid.page)).toBe(true);
    expect([...kid.errors, ...parent.errors]).toEqual([]);
    await kid.context.close();
    await parent.context.close();
  });

  test('30. a rejected and an approved suggestion show up on the child\'s screen', async ({ browser }) => {
    const shopping = /Vorräte & Einkauf/;
    const kid = await device(browser, 'Lina Kind', '1234', shopping);
    const box = kid.page.locator('[data-shopping-suggestions]');
    await mark(kid.page);
    for (const name of ['Chips', 'Kakao']) {
      await box.getByLabel('Artikel vorschlagen').fill(name);
      await box.getByLabel('Artikel vorschlagen').press('Enter');
      await expect(box.locator(`[data-suggestion="${name}"]`)).toBeVisible();
    }

    const parent = await device(browser, 'Paula Eltern', '4321', shopping);
    const decide = (name: string, button: string) =>
      parent.page.locator(`[data-suggestion="${name}"]`).getByRole('button', { name: button }).click();
    await decide('Chips', 'Ablehnen');
    await decide('Kakao', 'Freigeben');

    // Sooner than the 30 s refresh of the box: the server signal did it
    await expect(box.locator('[data-decision="Chips"]')).toContainText('Abgelehnt');
    await expect(box.locator('[data-decision="Kakao"]')).toContainText('Genehmigt');
    await expect(box.locator('[data-suggestion]')).toHaveCount(0);

    expect(await marked(kid.page)).toBe(true);
    expect([...kid.errors, ...parent.errors]).toEqual([]);
    await kid.context.close();
    await parent.context.close();
  });
});
