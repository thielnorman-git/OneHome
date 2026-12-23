import { test, expect, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createFeedbackProfiles } from '../helpers/feedbackFixtures.js';

/** Overview modules "Kalender & Termine" and the school lessons, with a mocked snapshot. */
const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString('sv');
};
const MAIL = 'someone@example.com';

test.describe.serial('Overview modules (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    const profiles = createFeedbackProfiles();
    for (const p of profiles.profiles as Array<Record<string, unknown>>) {
      if (p.id === 'profile-kid') p.assignedTimetableIds = ['wu'];
    }
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: 'Overview!2026' }),
        profiles,
        hub: { shoppingList: [], todoLists: [] },
      },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  const entry = (id: string, title: string, offset: number, extra: object = {}) => ({
    id,
    sourceId: 'cal',
    sourceName: MAIL,
    sourceType: 'google_oauth',
    title,
    start: day(offset),
    end: day(offset + 1),
    allDay: true,
    color: '#2563eb',
    ...extra,
  });
  const lesson = (id: string, from: string, to: string) => ({
    id,
    sourceId: 'wu',
    sourceName: 'WebUntis Lina',
    sourceType: 'webuntis',
    title: 'Englisch',
    start: `${day(12)}T${from}:00`,
    end: `${day(12)}T${to}:00`,
    color: '#10b981',
    meta: { subject: 'Englisch', room: 'L403', teacher: 'Oeder' },
  });

  async function open(page: Page) {
    await page.route('**/api/weather**', (route) => route.fulfill({ json: { ok: true, weather: null } }));
    await page.route('**/api/events', (route) => route.abort());
    // Opening the overview refreshes Hue, which answers with the real (empty) snapshot
    await page.route('**/api/hue/refresh', (route) => route.fulfill({ json: { ok: true } }));
    await page.route('**/api/snapshot**', async (route) => {
      const response = await route.fetch();
      const snapshot = await response.json();
      const mocked = {
        calendarSources: [
          { id: 'cal', name: MAIL, type: 'google_oauth', enabled: true, color: '#2563eb' },
          { id: 'wu', name: 'WebUntis Lina', type: 'webuntis', enabled: true, color: '#10b981' },
        ],
        calendarEvents: [
          entry('hours', 'TK Öffnungszeiten Weihnachtsferien', 0),
          entry('trip', 'Urlaub', 0, { end: day(3) }),
          entry('meet', 'Meeting Familienhilfe', 1, { start: `${day(1)}T10:00:00`, end: `${day(1)}T11:00:00`, allDay: false }),
          lesson('l1', '08:00', '08:45'),
          lesson('l2', '08:50', '09:35'),
        ],
        webUntisData: [],
      };
      await route.fulfill({
        response,
        json: { ...snapshot, ...mocked, familyCalendarData: { ...mocked } },
      });
    });
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    const gate = page.getByRole('dialog', { name: /Profil auswählen|Select profile/i });
    const session = page.waitForResponse((r) => r.url().endsWith('/api/session/profile') && r.request().method() === 'POST');
    await gate.getByRole('button', { name: /Paula Eltern/ }).first().click();
    const pad = page.getByRole('dialog', { name: /Paula Eltern/ }).first();
    for (const digit of '4321') await pad.getByRole('button', { name: digit, exact: true }).click();
    expect((await session).status()).toBe(200);
    await expect(gate).toBeHidden({ timeout: 10_000 });
    const saved = await page.request.put(`${srv.baseUrl}/api/overview-layout`, {
      data: { order: ['calendars', 'timetables'], hidden: ['meals'], sizes: { calendars: 'lg', timetables: 'lg' } },
    });
    expect(saved.status()).toBe(200);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('overview-agenda-today')).toBeVisible();
  }

  test.use({ viewport: { width: 1920, height: 1080 } });

  test('three columns, notes apart from appointments, no e-mail address anywhere', async ({ page }) => {
    await open(page);
    const today = page.getByTestId('overview-agenda-today');
    const tomorrow = page.getByTestId('overview-agenda-tomorrow');
    await expect(today.getByTestId('overview-note')).toHaveText(/TK Öffnungszeiten/);
    await expect(today.getByTestId('overview-appointment')).toHaveText(/Urlaub/);
    await expect(tomorrow.getByTestId('overview-appointment').filter({ hasText: 'Urlaub' })).toHaveCount(1);
    await expect(tomorrow.getByTestId('overview-appointment').filter({ hasText: 'Meeting' })).toContainText('10:00');

    const boxes = await Promise.all(
      [today, tomorrow, page.getByTestId('overview-agenda-outlook')].map((l) => l.boundingBox())
    );
    expect(boxes[0]!.x).toBeLessThan(boxes[1]!.x);
    expect(boxes[1]!.x).toBeLessThan(boxes[2]!.x);
    expect(Math.abs(boxes[0]!.y - boxes[2]!.y)).toBeLessThan(2);

    await today.getByTestId('overview-appointment').click();
    await expect(page.getByRole('dialog', { name: 'Urlaub' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText(MAIL);
  });

  test('long break: one bundled line per child the date once above the rows', async ({ page }) => {
    await open(page);
    await expect(page.getByTestId('overview-lessons-next')).toContainText('in 12 Tagen');
    const rows = page.getByTestId('overview-lesson');
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('(2 Std.)');
    await expect(rows).toContainText('08:00–09:35');
    await expect(rows).not.toContainText(/\d{2}\.\d{2}\./);
  });
});
