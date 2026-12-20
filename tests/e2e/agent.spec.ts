import { test, expect, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { startMockGoogleCalendar, type MockGoogleCalendar } from '../helpers/mockGoogleCalendar.js';
import { startMockLlm, type MockLlm } from '../helpers/mockLlm.js';
import { createParentShoppingProfile, createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';

/**
 * KI agent panel: only present with the flag on; a calendar proposal is written only after "Speichern",
 * with the same rights chain as the calendar (the mock Google receives exactly one event).
 */
const PASSWORD = 'AgentUi!2026';
const FAMILY = 'family@group.calendar.google.com';
const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
const EVENT_JSON = JSON.stringify({
  type: 'create_calendar_event',
  title: 'Zahnarzt',
  start: `${tomorrow}T15:00`,
  end: `${tomorrow}T16:00`,
  allDay: false,
  calendar: null,
});

function settingsWith(agent: Record<string, unknown> | undefined, llm?: MockLlm) {
  const settings = createTestSettingsFixture({ adminPassword: PASSWORD }) as Record<string, any>;
  settings.timeZone = 'Europe/Berlin';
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
  if (agent) settings.agent = { enabled: true, ollamaBaseUrl: llm?.baseUrl, ollamaModel: 'test', ollamaTimeoutMs: 5000, ...agent };
  return settings;
}

async function signIn(page: Page, srv: IsolatedServer, name: string, pin: string) {
  await page.route('**/api/weather**', (route) => route.fulfill({ json: { ok: true, weather: null } }));
  await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
  await page.getByRole('dialog').getByRole('button', { name: new RegExp(name) }).click();
  const pad = page.getByRole('dialog', { name: new RegExp(name) });
  for (const digit of pin) await pad.getByRole('button', { name: digit, exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

test.describe('KI agent (E2E)', () => {
  let google: MockGoogleCalendar;
  let llm: MockLlm;

  test.beforeAll(async () => {
    google = await startMockGoogleCalendar();
    llm = await startMockLlm(() => ({ content: EVENT_JSON }));
  });
  test.afterAll(async () => {
    await google?.stop();
    await llm?.stop();
  });

  const start = async (agent: Record<string, unknown> | undefined) => {
    const profiles = createTestProfilesFixture();
    profiles.profiles.push(createParentShoppingProfile() as (typeof profiles.profiles)[number]);
    return startIsolatedServer({
      serveDist: true,
      fixtures: { settings: settingsWith(agent, llm), profiles },
      env: { ONEHOME_GOOGLE_CALENDAR_API_BASE: google.baseUrl },
    });
  };

  test.use({ viewport: { width: 1920, height: 1080 } });

  test('flag off: no trigger, no panel, no model call', async ({ page }) => {
    const srv = await start(undefined);
    try {
      const before = llm.requests.length;
      await signIn(page, srv, 'Paula Eltern', '4321');
      await page.waitForTimeout(800);
      await expect(page.getByTestId('agent-root')).toHaveCount(0);
      expect(llm.requests.length).toBe(before);
    } finally {
      await srv.stop();
    }
  });

  test('flag on: panel opens, a proposal needs "Speichern", discard writes nothing', async ({ page }) => {
    const srv = await start({});
    try {
      await signIn(page, srv, 'Paula Eltern', '4321');
      const trigger = page.getByTestId('agent-trigger');
      await expect(trigger).toBeVisible();
      const box = await trigger.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
      await expect(page.getByTestId('agent-panel')).toHaveCount(0);
      await trigger.click();
      await expect(page.getByTestId('agent-panel')).toBeVisible();

      google.created.length = 0;
      await page.getByTestId('agent-input').fill('Trag morgen um 15 Uhr Zahnarzt ein');
      await page.getByTestId('agent-send').click();
      const card = page.getByTestId('agent-pending');
      await expect(card).toBeVisible();
      await expect(card).toContainText('Zahnarzt');
      await expect(page.getByTestId('agent-stage').last()).toHaveText('Ollama');
      expect(google.created).toEqual([]);

      await page.getByTestId('agent-discard').click();
      await expect(card).toHaveCount(0);
      expect(google.created).toEqual([]);

      await page.getByTestId('agent-input').fill('Trag morgen um 15 Uhr Zahnarzt ein');
      await page.getByTestId('agent-send').click();
      await expect(card).toBeVisible();
      await page.getByTestId('agent-confirm').click();
      await expect(card).toHaveCount(0);
      await expect(page.getByTestId('agent-msg-agent').last()).toContainText('Gespeichert');
      expect(google.created).toEqual([FAMILY]);
    } finally {
      await srv.stop();
    }
  });

  test('a briefing request answers and shows a stage badge', async ({ page }) => {
    const srv = await start({});
    try {
      await signIn(page, srv, 'Paula Eltern', '4321');
      await page.getByTestId('agent-trigger').click();
      await page.getByTestId('agent-input').fill('Tagesbriefing');
      await page.getByTestId('agent-send').click();
      await expect(page.getByTestId('agent-msg-agent').last()).toBeVisible();
      await expect(page.getByTestId('agent-stage').last()).toHaveText(/Lokal|Ollama|Fallback/);
    } finally {
      await srv.stop();
    }
  });
});
