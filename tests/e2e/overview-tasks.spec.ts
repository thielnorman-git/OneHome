import { test, expect, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createFeedbackProfiles, feedbackTask } from '../helpers/feedbackFixtures.js';

/** Overview widget "Aufgaben": who, until when, and in which order. */
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString('sv', { timeZone: 'Europe/Berlin' });
const LONG = 'SmartButtons finden!!.. das sind die kleinen runden Lichtschalter ;)';

test.describe.serial('Overview tasks widget (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    const items = [
      feedbackTask('undated', []),
      feedbackTask('later', ['profile-parent'], { dueDate: day(3), title: LONG }),
      feedbackTask('yesterday', ['profile-parent', 'profile-kid'], { dueDate: day(-1), assignmentMode: 'first_wins' }),
      feedbackTask('routine', ['profile-parent'], { recurrence: 'daily', points: 0, requiresApproval: false }),
      feedbackTask('oldest', ['profile-parent'], { dueDate: day(-4) }),
    ];
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: 'Overview!2026' }),
        profiles: createFeedbackProfiles(),
        hub: { shoppingList: [], todoLists: [{ id: 'list', name: 'Haushalt', color: '#14b8a6', items }] },
      },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  async function open(page: Page) {
    await page.route('**/api/weather**', (route) => route.fulfill({ json: { ok: true, weather: null } }));
    await page.route('**/api/hue/refresh', (route) => route.fulfill({ json: { ok: true } }));
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    const gate = page.getByRole('dialog', { name: /Profil auswählen|Select profile/i });
    const session = page.waitForResponse((r) => r.url().endsWith('/api/session/profile') && r.request().method() === 'POST');
    await gate.getByRole('button', { name: /Paula Eltern/ }).first().click();
    const pad = page.getByRole('dialog', { name: /Paula Eltern/ }).first();
    for (const digit of '4321') await pad.getByRole('button', { name: digit, exact: true }).click();
    expect((await session).status()).toBe(200);
    await expect(gate).toBeHidden({ timeout: 10_000 });
    const saved = await page.request.put(`${srv.baseUrl}/api/overview-layout`, {
      data: { order: ['todos'], hidden: ['meals'], sizes: { todos: 'md' } },
    });
    expect(saved.status()).toBe(200);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('overview-todo-row').first()).toBeVisible();
  }

  for (const viewport of [
    { width: 1920, height: 1080 },
    { width: 390, height: 844 },
  ]) {
    test(`who and until when, sorted, at ${viewport.width}px`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await open(page);
      // The signed-in parent sees the list as before; only the order and the details changed
      const rows = page.getByTestId('overview-todo-row');
      await expect(rows).toHaveCount(5);
      await expect(rows.locator('span[title]')).toHaveText([
        'Aufgabe oldest',
        'Aufgabe yesterday',
        'Aufgabe routine',
        LONG,
        'Aufgabe undated',
      ]);
      const due = rows.getByTestId('overview-todo-due');
      await expect(due.nth(0)).toHaveText(/^Überfällig · \S+ \d{2}\.\d{2}\./);
      await expect(due.nth(1)).toHaveText('Überfällig · Gestern');
      await expect(due.nth(2)).toHaveText('Heute · Täglich');
      await expect(due.nth(4)).toHaveText('Ohne Termin');
      await expect(rows.nth(1).getByTestId('overview-task-who')).toContainText('Paula');
      await expect(rows.nth(1).getByTestId('overview-task-who')).toContainText('Lina');
      await expect(rows.nth(4).getByTestId('overview-task-who')).toHaveText('Alle');
      // One list only: its name is noise; no raw ISO dates
      await expect(rows.first()).not.toContainText(/haushalt/i);
      for (const row of await rows.all()) await expect(row).not.toContainText(/\d{4}-\d{2}-\d{2}/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `test-results/overview-tasks-${viewport.width}.png`, fullPage: true });
    });
  }
});
