import { test, expect, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { startMockGoogleCalendar, type MockGoogleCalendar } from '../helpers/mockGoogleCalendar.js';
import { createParentShoppingProfile, createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';

/**
 * Deleting a Google event: the button shows only with write rights, a confirmation comes first
 * (a series offers "this event only" and "whole series"), and the entry is gone from the view at once.
 */
const PASSWORD = 'CalDeleteUi!2026';
const FAMILY = 'family@group.calendar.google.com';
const today = new Date().toLocaleDateString('sv');
const item = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  summary: `Termin ${id}`,
  start: { dateTime: `${today}T23:00:00Z` },
  end: { dateTime: `${today}T23:30:00Z` },
  ...extra,
});

test.describe.serial('Calendar delete (E2E)', () => {
  let srv: IsolatedServer;
  let google: MockGoogleCalendar;

  test.beforeAll(async () => {
    google = await startMockGoogleCalendar();
    const settings = createTestSettingsFixture({ adminPassword: PASSWORD }) as Record<string, any>;
    settings.calendars = [
      {
        id: 'cal-fam',
        name: 'Familie',
        type: 'google_oauth',
        enabled: true,
        color: '#06b6d4',
        googleCalendarId: FAMILY,
        accessToken: 'test-token',
        tokenExpiry: Date.now() + 3_600_000,
      },
    ];
    const profiles = createTestProfilesFixture();
    profiles.profiles.push(createParentShoppingProfile() as (typeof profiles.profiles)[number]);
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: { settings, profiles },
      env: { ONEHOME_GOOGLE_CALENDAR_API_BASE: google.baseUrl },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
    await google?.stop();
  });

  async function seedAndSync() {
    google.items[FAMILY] = [item('solo'), item('ser_a', { recurringEventId: 'ser' }), item('ser_b', { recurringEventId: 'ser' })];
    google.deleted.length = 0;
    const unlock = await fetch(`${srv.baseUrl}/api/admin/auth/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: PASSWORD }),
    });
    const cookie = (unlock.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
    const sync = await fetch(`${srv.baseUrl}/api/calendars/sync`, { method: 'POST', headers: { Cookie: cookie } });
    expect(sync.status).toBeLessThan(300);
  }

  async function openCalendarAs(page: Page, name: string, pin: string) {
    await page.route('**/api/weather**', (route) => route.fulfill({ json: { ok: true, weather: null } }));
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('dialog').getByRole('button', { name: new RegExp(name) }).click();
    const pad = page.getByRole('dialog', { name: new RegExp(name) });
    for (const digit of pin) await pad.getByRole('button', { name: digit, exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByTestId('shell-nav-calendars').click();
    // 23:00Z is already the next local day east of UTC; on a Sunday that day belongs to next week (Mo–So)
    const eventDay = new Date(`${today}T23:00:00Z`);
    const nextWeek = new Date().getDay() === 0 && eventDay.getDay() === 1;
    if (nextWeek) {
      await page.getByRole('button', { name: 'Nächster Zeitraum' }).filter({ visible: true }).first().click();
    }
  }

  test.use({ viewport: { width: 1920, height: 1080 } });

  test('single event: confirmation first, cancel keeps it, confirm deletes it at Google and removes it from the view', async ({ page }) => {
    await seedAndSync();
    await openCalendarAs(page, 'Paula Eltern', '4321');
    await page.getByText('Termin solo').first().click();
    await page.getByTestId('event-delete').click();
    await expect(page.getByText('Termin wirklich löschen?')).toBeVisible();
    // A plain event has no scope choice
    await expect(page.getByTestId('delete-scope-series')).toHaveCount(0);

    await page.getByTestId('delete-cancel').click();
    await expect(page.getByText('Termin wirklich löschen?')).toHaveCount(0);
    expect(google.deleted).toEqual([]);

    await page.getByTestId('event-delete').click();
    await page.getByTestId('delete-confirm').click();
    await expect(page.getByText('Termin solo')).toHaveCount(0);
    expect(google.deleted).toEqual([`${FAMILY}/solo`]);
  });

  test('series: both options, "this event only" is preselected and keeps the series, "whole series" removes all', async ({ page }) => {
    await seedAndSync();
    await openCalendarAs(page, 'Paula Eltern', '4321');
    await page.getByText('Termin ser_a').first().click();
    await page.getByTestId('event-delete').click();

    const single = page.getByTestId('delete-scope-single');
    const series = page.getByTestId('delete-scope-series');
    await expect(single).toHaveAttribute('aria-checked', 'true');
    await expect(series).toHaveAttribute('aria-checked', 'false');
    for (const el of [single, series, page.getByTestId('delete-cancel'), page.getByTestId('delete-confirm')]) {
      const box = await el.boundingBox();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.width).toBeGreaterThanOrEqual(44);
    }

    await series.click();
    await expect(series).toHaveAttribute('aria-checked', 'true');
    await page.getByTestId('delete-confirm').click();
    await expect(page.getByText('Termin ser_a')).toHaveCount(0);
    await expect(page.getByText('Termin ser_b')).toHaveCount(0);
    expect(google.deleted).toEqual([`${FAMILY}/ser`]);
    await expect(page.getByText('Termin solo').first()).toBeVisible();
  });

  test('a child sees no delete button for a family event', async ({ page }) => {
    await seedAndSync();
    await openCalendarAs(page, 'Lina Kind', '1234');
    await page.getByText('Termin solo').first().click();
    await expect(page.getByRole('dialog', { name: 'Termin solo' })).toBeVisible();
    await expect(page.getByTestId('event-delete')).toHaveCount(0);
  });
});
