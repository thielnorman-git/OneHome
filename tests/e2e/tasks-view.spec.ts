import { test, expect, type Browser } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture, hashTestPin } from '../helpers/fixtures.js';
import { createFeedbackProfiles, feedbackTask } from '../helpers/feedbackFixtures.js';

/**
 * #31-#33: "Aufgaben" renders for every role without browser errors, also with stored values this
 * release does not know (the server keeps tasks as the clients sent them).
 */
test.describe.serial('Task view (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    const now = new Date().toISOString();
    const profiles = createFeedbackProfiles();
    (profiles.profiles[0] as Record<string, unknown>).pinHash = hashTestPin('1111');
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: 'TasksViewE2E!2026' }),
        profiles,
        hub: {
          shoppingList: [],
          todoLists: [
            {
              id: 'list',
              name: 'Familie',
              color: '#0ea5e9',
              items: [
                feedbackTask('plain', ['profile-kid']),
                feedbackTask('rejected', ['profile-kid'], {
                  reviews: { 'profile-kid': { status: 'rejected', at: now, byName: 'Paula Eltern' } },
                }),
                feedbackTask('each', ['profile-kid', 'profile-sibling'], {
                  assignmentMode: 'individual',
                  completionsByUser: { 'profile-kid': { status: 'pending_approval', completedAt: now } },
                }),
                feedbackTask('odd', ['profile-kid'], { recurrence: 'none', category: 'garden' }),
                feedbackTask('hw', ['profile-kid'], {
                  category: 'school',
                  points: 0,
                  dueDate: '2026-12-20',
                  origin: {
                    kind: 'webuntis-homework',
                    sourceId: 'wu-test-1',
                    sourceName: 'Stundenplan Lina',
                    homeworkId: 'hw-e2e-1',
                    subject: 'Mathematik',
                    title: 'Aufgabe hw',
                    notes: 'Seite 42 Nr. 3',
                    dueDate: '2026-12-20',
                    completed: false,
                    assignedIds: ['profile-kid'],
                  },
                }),
              ],
            },
          ],
        },
        files: {
          'rewards.json': {
            vouchers: [
              { id: 'v-1', profileId: 'profile-kid', rewardId: 'r-x', title: 'Kino', rarity: 'mythic', wonAt: now, redeemed: false },
            ],
          },
        },
      },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  async function openTasks(browser: Browser, profileName: string, pin: string) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors: string[] = [];
    await page.route('**/api/weather**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
    );
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('dialog').getByRole('button', { name: new RegExp(profileName) }).click();
    const pinPad = page.getByRole('dialog', { name: new RegExp(profileName) });
    for (const digit of pin) await pinPad.getByRole('button', { name: digit, exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // From here on; before the sign-in the guest view is refused some data with 403
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
    await page.getByRole('tab', { name: /^Aufgaben/ }).first().click();
    return { context, page, errors };
  }

  const cases: Array<[number, string, string, string[]]> = [
    [31, 'Norman Admin', '1111', ['plain', 'rejected', 'each', 'odd', 'hw']],
    [32, 'Paula Eltern', '4321', ['plain', 'rejected', 'each', 'odd', 'hw']],
    [33, 'Lina Kind', '1234', ['plain', 'rejected', 'odd', 'hw']],
  ];

  for (const [number, name, pin, tasks] of cases) {
    test(`${number}. ${name} opens tasks and treasure chests without browser errors`, async ({ browser }) => {
      const { context, page, errors } = await openTasks(browser, name, pin);
      for (const id of tasks) await expect(page.locator(`[data-task="Aufgabe ${id}"]`)).toBeVisible();
      const hwBadge = page.locator('[data-task="Aufgabe hw"]').getByTestId('todo-webuntis-badge');
      await expect(hwBadge).toBeVisible();
      await expect(hwBadge).toContainText('WebUntis');
      await expect(hwBadge).toContainText('Mathematik');

      await page.getByRole('button', { name: /Schatztruhen/ }).first().click();
      await expect(page.getByText('Kino').filter({ visible: true }).first()).toBeVisible();

      expect(errors).toEqual([]);
      await context.close();
    });
  }
});
