import { test, expect, type Browser, type Page } from '@playwright/test';
import { startIsolatedServer, loginAsAdmin, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { feedbackTask } from '../helpers/feedbackFixtures.js';
import { createRewardsProfiles } from '../helpers/rewardsFixtures.js';

const PASSWORD = 'ApprovalE2E!2026';
const unset = { requiresApproval: undefined };

/** #49-#52: approval is set per task and on by default; parents say who gets the points. */
test.describe.serial('Task approval and recipient (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: PASSWORD }),
        profiles: createRewardsProfiles(),
        hub: {
          shoppingList: [],
          todoLists: [
            {
              id: 'list',
              name: 'Familie',
              color: '#0ea5e9',
              items: [
                feedbackTask('pruefen', ['profile-kid'], unset),
                feedbackTask('sofort', ['profile-kid'], { requiresApproval: false }),
                feedbackTask('eltern', ['profile-kid'], unset),
              ],
            },
          ],
        },
      },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  async function open(browser: Browser, width = 1440) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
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

  const task = (page: Page, name: string) => page.locator(`[data-task="${name}"]`);
  const picker = (page: Page) => page.getByRole('dialog', { name: 'Wer hat es erledigt?' });

  const points = async () => {
    const cookie = await loginAsAdmin(srv, PASSWORD);
    const res = await fetch(`${srv.baseUrl}/api/rewards`, { headers: { Cookie: cookie } });
    const { rewards } = (await res.json()) as { rewards: { accounts: Record<string, { points: number }> } };
    return (id: string) => rewards.accounts[id]?.points ?? 0;
  };

  test("49. a child's task waits for approval unless it was switched off", async ({ browser }) => {
    const { context, page, errors } = await open(browser);
    await signIn(page, 'Lina Kind', '1234');

    await task(page, 'Aufgabe pruefen').getByTitle('Abhaken').click();
    await expect(page.getByText('wartet auf Freigabe durch Eltern')).toBeVisible();
    await expect(picker(page)).toHaveCount(0);
    await task(page, 'Aufgabe sofort').getByTitle('Abhaken').click();
    await expect(page.getByText('+5 Punkte gutgeschrieben!')).toBeVisible();
    expect((await points())('profile-kid')).toBe(5);

    expect(errors).toEqual([]);
    await context.close();
  });

  test('50. a parent releases the hand-in and can name somebody else', async ({ browser }) => {
    const { context, page, errors } = await open(browser);
    await signIn(page, 'Paula Eltern', '4321');

    await task(page, 'Aufgabe pruefen').getByRole('button', { name: /Bestätigen/ }).click();
    const dialog = picker(page);
    await expect(dialog).toContainText('Abgehakt von Lina Kind');
    await expect(dialog.getByRole('button', { name: 'Lina Kind' })).toHaveAttribute('aria-pressed', 'true');
    // A click beside the dialog neither closes nor pays
    await page.mouse.click(5, 5);
    await dialog.getByRole('button', { name: 'Ben Kind' }).click();
    expect((await points())('profile-sibling')).toBe(0);

    await dialog.getByRole('button', { name: 'Freigeben' }).click();
    await expect(page.getByTestId('confetti')).toHaveCount(1);
    await expect(page.getByText('+5 Pkt. an Ben Kind')).toBeVisible();
    await expect(page.getByTestId('confetti')).toHaveCount(0, { timeout: 6000 });
    const now = await points();
    expect([now('profile-kid'), now('profile-sibling')]).toEqual([5, 5]);

    expect(errors).toEqual([]);
    await context.close();
  });

  test('51. a parent ticks a task off and picks who did it, also on a phone width', async ({ browser }) => {
    const { context, page, errors } = await open(browser);
    await signIn(page, 'Paula Eltern', '4321');
    await page.setViewportSize({ width: 390, height: 844 });

    // On a phone the tasks come before the family card, and the tick box is big enough for a finger
    const card = page.locator('[data-member-progress="profile-kid"]');
    const tick = task(page, 'Aufgabe eltern').getByTitle('Abhaken');
    expect((await tick.boundingBox())!.y).toBeLessThan((await card.boundingBox())!.y);
    expect((await tick.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect((await tick.boundingBox())!.width).toBeGreaterThanOrEqual(44);

    await task(page, 'Aufgabe eltern').getByTitle('Abhaken').click();
    const dialog = picker(page);
    await dialog.getByRole('button', { name: 'Abbrechen' }).click();
    await expect(dialog).toHaveCount(0);
    await task(page, 'Aufgabe eltern').getByTitle('Abhaken').click();
    await expect(dialog.getByRole('button', { name: 'Ohne Punkte' })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    ).toBeLessThanOrEqual(0);
    // The assignee is listed first, and the dialog fits the screen
    await expect(dialog.getByRole('button').first()).toHaveAccessibleName('Lina Kind');
    await expect(dialog).toContainText('Zugewiesen');
    const size = (await dialog.boundingBox())!;
    expect(size.y).toBeGreaterThanOrEqual(0);
    expect(size.y + size.height).toBeLessThanOrEqual(844);

    await dialog.getByRole('button', { name: 'Paula Eltern' }).click();
    await expect(page.getByText('+5 Pkt. an Paula Eltern')).toBeVisible();
    const now = await points();
    expect([now('profile-kid'), now('profile-parent')]).toEqual([5, 5]);

    expect(errors).toEqual([]);
    await context.close();
  });

  test('52. approval is on by default for new tasks and can be switched off', async ({ browser }) => {
    const { context, page, errors } = await open(browser);
    const gate = page.getByRole('dialog', { name: /Profil auswählen/ });
    await gate.getByRole('button', { name: /Verwaltung/ }).first().click();
    await page.getByLabel(/Administrator-Passwort/).fill(PASSWORD);
    await page.getByRole('button', { name: /Entsperren/ }).click();
    await expect(gate).toBeHidden();
    await page.getByRole('tab', { name: /^Aufgaben/ }).first().click();
    // The quick-add bar belongs to the list view; the week is the default
    await page.getByTestId('todo-view-list').click();

    const title = page.getByPlaceholder('Neue Aufgabe eintippen…');
    const quickApproval = page.getByRole('checkbox', { name: 'Freigabe nötig' });
    await expect(quickApproval).toBeChecked();
    await title.fill('Mit Kontrolle');
    await title.press('Enter');
    await expect(task(page, 'Mit Kontrolle')).toContainText('Freigabe');

    await quickApproval.uncheck();
    await title.fill('Ohne Kontrolle');
    await title.press('Enter');
    await expect(task(page, 'Ohne Kontrolle')).not.toContainText('Freigabe');
    await expect(quickApproval).toBeChecked();

    await task(page, 'Ohne Kontrolle').getByTitle('Bearbeiten').click();
    const editorBox = page.getByRole('checkbox', { name: /Vor der Punktevergabe/ });
    await expect(editorBox).not.toBeChecked();
    await editorBox.check();
    await page.getByRole('button', { name: 'Speichern' }).click();
    await expect(task(page, 'Ohne Kontrolle')).toContainText('Freigabe');

    expect(errors).toEqual([]);
    await context.close();
  });
});
