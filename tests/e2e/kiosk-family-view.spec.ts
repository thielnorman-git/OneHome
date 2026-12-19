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

  async function kioskAs(page: Page, name: string, pin: string, profileId: string, kiosk = true) {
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
    if (kiosk) await page.evaluate(() => sessionStorage.setItem('oh-kiosk-mode', '1'));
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

  async function openScreensaver(page: Page) {
    await expect(async () => {
      if (!(await page.getByTestId('palette-kiosk-action').isVisible())) await page.keyboard.press('Control+k');
      await page.getByTestId('palette-kiosk-action').click({ timeout: 2_000 });
    }).toPass({ timeout: 10_000 });
    await expect(page.getByTestId('screensaver-kiosk')).toBeVisible();
  }

  test('parent: the screensaver lists the open tasks of all profiles', async ({ page }) => {
    await kioskAs(page, 'Paula Eltern', '4321', 'profile-parent', false);
    await openScreensaver(page);
    const tasks = page.getByTestId('screensaver-task-item');
    await expect(tasks.filter({ hasText: 'Aufgabe lina' })).toHaveCount(1);
    await expect(tasks.filter({ hasText: 'Aufgabe ben' })).toHaveCount(1);
    await expect(tasks.filter({ hasText: 'Aufgabe alle' })).toHaveCount(1);
  });

  test('child: the screensaver shows only the own tasks', async ({ page }) => {
    await kioskAs(page, 'Lina Kind', '1234', 'profile-kid', false);
    await openScreensaver(page);
    const tasks = page.getByTestId('screensaver-task-item');
    await expect(tasks.filter({ hasText: 'Aufgabe lina' })).toHaveCount(1);
    await expect(tasks.filter({ hasText: 'Aufgabe ben' })).toHaveCount(0);
    await expect(tasks.filter({ hasText: 'Aufgabe alle' })).toHaveCount(0);
  });

  /** Kiosk as guest (no profile, no admin), after the admin may have paired this browser. */
  async function guestKiosk(page: Page) {
    await page.route('**/api/weather**', (route) => route.fulfill({ json: { ok: true, weather: null } }));
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      sessionStorage.setItem('oh-session-v2', JSON.stringify({ profileId: '', isAdmin: false, chosen: true }));
      sessionStorage.setItem('oh-kiosk-mode', '1');
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
  }

  test('guest without pairing: no task or calendar tab, the kiosk shows no tasks at all', async ({ page }) => {
    await page.route('**/api/weather**', (route) => route.fulfill({ json: { ok: true, weather: null } }));
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() =>
      sessionStorage.setItem('oh-session-v2', JSON.stringify({ profileId: '', isAdmin: false, chosen: true }))
    );
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('tab', { name: /^Übersicht/ }).first()).toBeVisible();
    await expect(page.getByRole('tab', { name: /^Aufgaben/ })).toHaveCount(0);
    await expect(page.getByRole('tab', { name: /^Kalender/ })).toHaveCount(0);
    await guestKiosk(page);
    await expect(page.getByTestId('kiosk-network-stat')).toHaveCount(0);
    await page.waitForTimeout(1_500);
    await expect(page.getByTestId('kiosk-task-entry')).toHaveCount(0);
  });

  test('paired wall display ("Familie"): all tasks read-only, nothing sensitive', async ({ page }) => {
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    // The admin pairs this browser once, then signs out again: only the display token stays
    // (page.request shares the cookies of the browser but skips the app's guest header)
    const unlock = await page.request.post(`${srv.baseUrl}/api/admin/auth/unlock`, { data: { password: PASSWORD } });
    const pair = await page.request.post(`${srv.baseUrl}/api/display/pairing`);
    await page.request.post(`${srv.baseUrl}/api/admin/auth/logout`);
    const paired = [unlock.status(), pair.status()];
    expect(paired).toEqual([200, 200]);

    // The normal views of the Familie also show the household data (read-only), not only the kiosk
    await page.route('**/api/weather**', (route) => route.fulfill({ json: { ok: true, weather: null } }));
    await page.evaluate(() => {
      sessionStorage.setItem('oh-session-v2', JSON.stringify({ profileId: '', isAdmin: false, chosen: true }));
      sessionStorage.removeItem('oh-kiosk-mode');
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('tab', { name: /^Aufgaben/ }).first()).toBeVisible();
    await expect(page.getByRole('tab', { name: /^Kalender/ }).first()).toBeVisible();
    await expect(page.getByText('Aufgabe lina').first()).toBeVisible();

    await guestKiosk(page);
    const tasks = page.getByTestId('kiosk-task-entry');
    await expect(tasks.filter({ hasText: 'Aufgabe lina' })).toHaveCount(1);
    await expect(tasks.filter({ hasText: 'Aufgabe ben' })).toHaveCount(1);
    await expect(tasks.filter({ hasText: 'Aufgabe alle' })).toHaveCount(1);
    // Still no network or energy readings, and tasks are not editable here
    await expect(page.getByTestId('kiosk-network-stat')).toHaveCount(0);
    const write = await page.evaluate(async () => {
      const res = await fetch('/api/todos/list/items/lina/complete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      return res.status;
    });
    expect(write).toBe(403);
  });

  test('child: the kiosk tile keeps the own view (no tasks of the sibling)', async ({ page }) => {
    await kioskAs(page, 'Lina Kind', '1234', 'profile-kid');
    const tasks = page.getByTestId('kiosk-task-entry');
    await expect(tasks.filter({ hasText: 'Aufgabe lina' })).toHaveCount(1);
    await expect(tasks.filter({ hasText: 'Aufgabe ben' })).toHaveCount(0);
  });
});


