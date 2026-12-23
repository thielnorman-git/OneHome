import { test, expect, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createFeedbackProfiles, feedbackTask } from '../helpers/feedbackFixtures.js';

/** Overview widgets: tasks per profile and for "All", and one common widget head. */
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
      feedbackTask('foreign', ['profile-kid'], { dueDate: day(0) }),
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

  async function open(page: Page, familyView = false) {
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
      data: {
        order: ['todos', 'calendars', 'timetables', 'transit', 'meals', 'shopping'],
        hidden: ['rooms', 'stats', 'dashboards', 'cameras'],
        sizes: { todos: 'md', calendars: 'md', timetables: 'md', transit: 'md', meals: 'md', shopping: 'md' },
      },
    });
    expect(saved.status()).toBe(200);
    await page.evaluate((all) => {
      if (all) sessionStorage.setItem('oh-family-all-view', '1');
      else sessionStorage.removeItem('oh-family-all-view');
    }, familyView);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('overview-todo-row').first()).toBeVisible();
  }

  const titles = (page: Page) => page.getByTestId('overview-todo-row').locator('span[title]');

  for (const viewport of [
    { width: 1920, height: 1080 },
    { width: 390, height: 844 },
  ]) {
    test(`"All": every task with who and until when, sorted, at ${viewport.width}px`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await open(page, true);
      const rows = page.getByTestId('overview-todo-row');
      await expect(titles(page)).toHaveText([
        'Aufgabe oldest',
        'Aufgabe yesterday',
        'Aufgabe routine',
        'Aufgabe foreign',
        LONG,
        'Aufgabe undated',
      ]);
      const due = rows.getByTestId('overview-todo-due');
      await expect(due.nth(0)).toHaveText(/^Überfällig · \S+ \d{2}\.\d{2}\./);
      await expect(due.nth(1)).toHaveText('Überfällig · Gestern');
      await expect(due.nth(2)).toHaveText('Heute · Täglich');
      await expect(due.nth(5)).toHaveText('Ohne Termin');
      await expect(rows.nth(1).getByTestId('overview-task-who')).toContainText('Paula');
      await expect(rows.nth(1).getByTestId('overview-task-who')).toContainText('Lina');
      await expect(rows.nth(3).getByTestId('overview-task-who')).toContainText('Lina');
      await expect(rows.nth(5).getByTestId('overview-task-who')).toHaveText('Alle');
      // One list only: its name is noise; no raw ISO dates
      await expect(rows.first()).not.toContainText(/haushalt/i);
      for (const row of await rows.all()) await expect(row).not.toContainText(/\d{4}-\d{2}-\d{2}/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `test-results/overview-all-${viewport.width}.png`, fullPage: true });
    });

    test(`one profile: only its own tasks, at ${viewport.width}px`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await open(page);
      const rows = page.getByTestId('overview-todo-row');
      await expect(titles(page)).toHaveText(['Aufgabe oldest', 'Aufgabe yesterday', 'Aufgabe routine', LONG]);
      // The own name is not repeated; others on a shared task are
      await expect(rows.nth(0).getByTestId('overview-task-who')).toHaveCount(0);
      await expect(rows.nth(1).getByTestId('overview-task-who')).toHaveText(/^mit\s*Lina/);
      await page.screenshot({ path: `test-results/overview-own-${viewport.width}.png`, fullPage: true });
    });
  }

  for (const width of [1920, 1180]) {
    test(`widget heads are one kind: height, line, icon and link, at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page);
      const heads = page.getByTestId('overview-widget-head');
      await expect(heads).toHaveCount(6);
      const measured = await heads.evaluateAll((nodes) =>
        nodes.map((node) => {
          const icon = node.querySelector('.oh-widget-head__icon svg')!;
          const link = node.querySelector('.oh-widget-link')!;
          const box = node.getBoundingClientRect();
          return {
            top: Math.round(box.top),
            height: Math.round(box.height),
            icon: `${getComputedStyle(icon).color} ${icon.getBoundingClientRect().width}`,
            link: `${getComputedStyle(link).color} ${getComputedStyle(link).fontSize}`,
            linkHeight: link.getBoundingClientRect().height,
          };
        })
      );
      expect(new Set(measured.map((m) => m.height))).toEqual(new Set([52]));
      expect(new Set(measured.map((m) => m.icon)).size).toBe(1);
      expect(new Set(measured.map((m) => m.link)).size).toBe(1);
      expect(Math.min(...measured.map((m) => m.linkHeight))).toBeGreaterThanOrEqual(44);
      // Two columns: each row of cards starts on one line
      expect(new Set(measured.map((m) => m.top)).size).toBe(3);
      await page.screenshot({ path: `test-results/overview-heads-${width}.png` });
    });
  }

  for (const { width, size } of [
    { width: 1180, size: 'sm' },
    { width: 1180, size: 'lg' },
    { width: 1920, size: 'sm' },
    { width: 820, size: 'sm' },
    { width: 820, size: 'md' },
    { width: 390, size: 'md' },
  ]) {
    test(`widget heads keep title and controls at size ${size}, ${width}px, with an alert count`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.route('**/api/transit**', async (route) => {
        const at = new Date().toISOString();
        const alerts = Array.from({ length: 81 }, (_, i) => ({
          id: `a${i}`, channelId: 'c', handle: 'bvg', platform: 'x', channelLabel: 'BVG', lines: [], modes: [], relevanceScore: 1, matchedKeywords: [], severity: 'info', summary: 'Meldung', url: '', publishedAt: at,
        }));
        await route.fulfill({
          json: { updatedAt: at, alerts, departures: [], channelStatuses: [], stats: { totalScanned: 81, relevantCount: 81, filteredOutCount: 0, activeChannels: 1 } },
        });
      });
      await open(page);
      const ids = ['todos', 'calendars', 'timetables', 'transit', 'meals', 'shopping'];
      const saved = await page.request.put(`${srv.baseUrl}/api/overview-layout`, {
        data: { order: ids, hidden: ['rooms', 'stats', 'dashboards', 'cameras'], sizes: Object.fromEntries(ids.map((id) => [id, size])) },
      });
      expect(saved.status()).toBe(200);
      await page.reload({ waitUntil: 'domcontentloaded' });
      const heads = page.getByTestId('overview-widget-head');
      await expect(heads).toHaveCount(6);
      await expect(page.getByText('81', { exact: true })).toBeVisible();
      const measured = await heads.evaluateAll((nodes) =>
        nodes.map((node) => {
          const title = node.querySelector('h2')!;
          const box = node.getBoundingClientRect();
          const right = Math.max(...Array.from(node.querySelectorAll('button')).map((b) => b.getBoundingClientRect().right));
          return {
            title: title.textContent,
            height: Math.round(box.height),
            clipped: title.scrollWidth > title.clientWidth + 1 || title.scrollHeight > title.clientHeight + 1,
            outside: right > box.right + 1,
          };
        })
      );
      await page.screenshot({ path: `test-results/overview-heads-${size}-${width}.png` });
      expect(measured.filter((m) => m.clipped || m.outside)).toEqual([]);
      // From two columns on the heads never wrap; on a phone they may
      if (width >= 768) expect(measured.filter((m) => m.height !== 52)).toEqual([]);
    });
  }
});
