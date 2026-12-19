import { test, expect, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createFeedbackProfiles, feedbackTask } from '../helpers/feedbackFixtures.js';

/**
 * The wall display shows the whole family for an admin/parent profile (tasks of all profiles),
 * while a child in the kiosk keeps its own view.
 */
const PASSWORD = 'KioskFamily!2026';
const today = new Date().toLocaleDateString('sv');
const due = { dueDate: today, points: 0, requiresApproval: false };

test.describe.serial('Kiosk family view (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: PASSWORD }),
        profiles: createFeedbackProfiles(),
        hub: {
          shoppingList: [],
          todoLists: [
            {
              id: 'list',
              name: 'Familie',
              color: '#0ea5e9',
              items: [
                feedbackTask('lina', ['profile-kid'], due),
                feedbackTask('ben', ['profile-sibling'], due),
                feedbackTask('alle', [], due),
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

  async function kioskAs(page: Page, name: string, pin: string, profileId: string) {
    await page.route('**/api/weather**', (route) => route.fulfill({ json: { ok: true, weather: null } }));
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    const gate = page.getByRole('dialog', { name: /Profil auswählen|Select profile/i });
    await expect(gate).toBeVisible({ timeout: 10_000 });
    const saved = page.waitForResponse((r) => r.url().endsWith('/api/session/profile') && r.request().method() === 'POST');
    await gate.getByRole('button', { name: new RegExp(name) }).first().click();
    const pad = page.getByRole('dialog', { name: new RegExp(name) }).first();
    for (const digit of pin) await pad.getByRole('button', { name: digit, exact: true }).click();
    await saved;
    await expect(gate).toBeHidden({ timeout: 10_000 });
    await page.evaluate(() => sessionStorage.setItem('oh-kiosk-mode', '1'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect
      .poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('oh-session-v2') ?? '{}').profileId))
      .toBe(profileId);
  }

  test.use({ viewport: { width: 1920, height: 1080 } });

  test('parent: the kiosk tile lists the tasks of all profiles', async ({ page }) => {
    await kioskAs(page, 'Paula Eltern', '4321', 'profile-parent');
    const tasks = page.getByTestId('kiosk-task-entry');
    await expect(tasks.filter({ hasText: 'Aufgabe lina' })).toHaveCount(1);
    await expect(tasks.filter({ hasText: 'Aufgabe ben' })).toHaveCount(1);
    await expect(tasks.filter({ hasText: 'Aufgabe alle' })).toHaveCount(1);
  });

  test('child: the kiosk tile keeps the own view (no tasks of the sibling)', async ({ page }) => {
    await kioskAs(page, 'Lina Kind', '1234', 'profile-kid');
    const tasks = page.getByTestId('kiosk-task-entry');
    await expect(tasks.filter({ hasText: 'Aufgabe lina' })).toHaveCount(1);
    await expect(tasks.filter({ hasText: 'Aufgabe ben' })).toHaveCount(0);
  });
});
