/**
 * Smart Home on an iPhone (390×844): the three tabs, heating on each of them, and controls that react at
 * once, send sparingly and do not jump back. Every Smart Home call is answered by the test itself.
 */
import { expect, test, type Page } from '@playwright/test';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';

const PASSWORD = 'SmartHome!2026';
const now = new Date().toISOString();
const entity = (id: string, name: string, source: string, domain: string, extra: object) => ({
  id,
  name,
  source,
  domain,
  room: 'Wohnzimmer',
  state: 'on',
  attributes: {},
  controllable: true,
  lastUpdated: now,
  ...extra,
});

/** The server state stays at these values, so a control that keeps a new one is protected against it. */
const snapshot = {
  mode: 'live',
  scan: { running: false, phase: 'done', percent: 100, warnings: [] },
  devices: [],
  services: [],
  calendarEvents: [],
  calendarSources: [],
  automations: [],
  automationLogs: [],
  history: [],
  stats: {
    totalDevices: 0, onlineDevices: 0, untrustedDevices: 0, smartHomeCount: 3, activeLights: 2, powerDrawW: 0,
    solarGenW: 0, dashboardsCount: 0, webServicesCount: 0, upcomingEventsCount: 0, avgLatencyMs: 0,
  },
  smartHome: [
    entity('hue-1', 'Stehlampe', 'hue', 'light', { entityId: '1', numericValue: 40 }),
    entity('hue-2', 'Deckenlampe', 'hue', 'light', { entityId: '2', numericValue: 40 }),
    entity('bosch-1', 'Raumklima', 'bosch', 'climate', {
      state: 'heat',
      numericValue: 21,
      unit: '°C',
      attributes: { operationMode: 'AUTOMATIC', currentTemperature: 19.5 },
    }),
  ],
  hueScenes: [{ id: 'sc-1', name: 'Entspannen', room: 'Wohnzimmer', groupId: '7', lights: ['1', '2'], type: 'GroupScene' }],
};

let srv: IsolatedServer;

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test.beforeAll(async () => {
  srv = await startIsolatedServer({
    serveDist: true,
    fixtures: { settings: createTestSettingsFixture({ adminPassword: PASSWORD }), profiles: createTestProfilesFixture() },
  });
});
test.afterAll(async () => srv?.stop());

async function openSmartHome(page: Page) {
  const calls: Array<{ path: string; body: unknown }> = [];
  let release: () => void = () => {};
  const gate = { hold: false, wait: Promise.resolve() };

  await page.route('**/api/weather**', (r) => r.fulfill({ json: { ok: true, weather: null } }));
  await page.route('**/api/snapshot', (r) => r.fulfill({ json: snapshot }));
  await page.route('**/api/events', (r) =>
    r.fulfill({
      contentType: 'text/event-stream',
      body: `retry: 600000\nevent: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`,
    })
  );
  await page.route('**/api/hue/refresh', (r) => r.fulfill({ json: { ok: true, updated: false, snapshot } }));
  await page.route(/\/api\/(smarthome\/|hue\/scenes\/)/, async (route) => {
    calls.push({
      path: new URL(route.request().url()).pathname,
      body: route.request().postDataJSON() as unknown,
    });
    if (gate.hold) await gate.wait;
    await route.fulfill({ json: { ok: true, count: 2, snapshot } });
  });

  await page.goto(srv.baseUrl);
  const profileGate = page.getByRole('dialog', { name: /Profil auswählen/ });
  await profileGate.getByRole('button', { name: /Verwaltung/ }).first().click();
  await page.getByLabel(/Administrator-Passwort/).fill(PASSWORD);
  await page.getByRole('button', { name: /Entsperren/ }).click();
  await expect(profileGate).toBeHidden();
  await page.locator('.oh-mobile-trigger').click();
  await page.locator('.oh-mobile-drawer-root nav').getByRole('button', { name: /Smart Home/ }).first().click();
  await expect(page.getByRole('tab', { name: /Übersicht/ })).toBeVisible();

  return {
    calls,
    holdResponses() {
      gate.hold = true;
      gate.wait = new Promise<void>((resolve) => (release = resolve));
    },
    answer() {
      gate.hold = false;
      release();
    },
  };
}

/** Moves a slider through several values within one instant, like a drag. */
async function drag(page: Page, label: string, values: number[]) {
  await page.getByRole('slider', { name: label, exact: true }).evaluate((el, steps) => {
    const input = el as HTMLInputElement;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    for (const step of steps) {
      setValue.call(input, String(step));
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }, values);
}

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test('#34 iPhone: heating can be used on all three tabs', async ({ page }) => {
  const { calls } = await openSmartHome(page);

  // Overview: light and heating on the same room card
  const heating = page.getByRole('group', { name: 'Heizung Wohnzimmer' });
  await expect(page.getByRole('slider', { name: 'Helligkeit Raum Wohnzimmer' })).toBeVisible();
  await expect(heating).toBeVisible();
  await expect(heating).toContainText('Ist 19.5°C');
  await heating.getByRole('button', { name: /erhöhen/ }).click();
  await expect(heating.getByTestId('target-temperature')).toHaveText('21.5°');
  await expect.poll(() => calls.map((c) => c.body)).toEqual([{ action: 'set_temperature', value: 21.5 }]);
  expect(await noSidewaysScroll(page)).toBe(true);

  // Hue: lamps and scenes, no thermostats
  await page.getByRole('tab', { name: /Hue/ }).click();
  await expect(page.getByRole('slider', { name: 'Helligkeit Stehlampe' })).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Helligkeit Szene Entspannen' })).toBeVisible();
  await expect(page.getByRole('slider', { name: /Zieltemperatur/ })).toHaveCount(0);
  expect(await noSidewaysScroll(page)).toBe(true);

  // Heating: the full thermostat with current and target temperature, modes and boost
  await page.getByRole('tab', { name: /Heizung/ }).click();
  await expect(page.getByRole('slider', { name: 'Raumklima Zieltemperatur' })).toBeVisible();
  await expect(page.getByText('19.5°C')).toBeVisible();
  for (const name of ['Auto', 'Heizen', 'Aus', 'Boost']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Boost', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Boost', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => calls.at(-1)?.body).toEqual({ action: 'set_schedule', schedule: 'BOOST' });
  expect(await noSidewaysScroll(page)).toBe(true);
});

test('#35 iPhone: a lamp slider reacts at once, sends once and does not jump back', async ({ page }) => {
  const server = await openSmartHome(page);
  await page.getByRole('tab', { name: /Hue/ }).click();
  const slider = page.getByRole('slider', { name: 'Helligkeit Stehlampe' });

  await drag(page, 'Helligkeit Stehlampe', [45, 55, 65, 75]);
  await expect(slider).toHaveValue('75');
  await expect.poll(() => server.calls.length).toBe(1);
  // The answer still carries the old 40 %
  await page.waitForTimeout(600);
  expect(server.calls).toEqual([{ path: '/api/smarthome/hue-1/action', body: { action: 'set_brightness', value: 75 } }]);
  await expect(slider).toHaveValue('75');

  // While a request is under way, only the newest value waits for its turn
  server.holdResponses();
  await drag(page, 'Helligkeit Stehlampe', [80]);
  await expect.poll(() => server.calls.length).toBe(2);
  await drag(page, 'Helligkeit Stehlampe', [85]);
  await page.waitForTimeout(350);
  await drag(page, 'Helligkeit Stehlampe', [90]);
  await page.waitForTimeout(350);
  expect(server.calls).toHaveLength(2);
  server.answer();
  await expect.poll(() => server.calls.length).toBe(3);
  expect(server.calls[2].body).toEqual({ action: 'set_brightness', value: 90 });
  await expect(slider).toHaveValue('90');

  // After the protection time the server value counts again
  await expect(slider).toHaveValue('40', { timeout: 8_000 });
});

test('#36 iPhone: scene brightness dims all lamps of the scene with one call', async ({ page }) => {
  const { calls } = await openSmartHome(page);

  // Overview: the slider belongs to the scene that was chosen
  await expect(page.getByRole('slider', { name: 'Helligkeit Szene Entspannen' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Entspannen', exact: true }).click();
  await drag(page, 'Helligkeit Szene Entspannen', [50, 60, 70]);
  await expect(page.getByRole('slider', { name: 'Helligkeit Raum Wohnzimmer' })).toHaveValue('70');
  await expect.poll(() => calls.length).toBe(2);
  expect(calls.map((c) => c.path)).toEqual(['/api/hue/scenes/sc-1/activate', '/api/hue/scenes/sc-1/brightness']);
  expect(calls[1].body).toEqual({ brightness: 70 });

  // Hue tab: the single lamps follow as well
  await page.getByRole('tab', { name: /Hue/ }).click();
  await drag(page, 'Helligkeit Szene Entspannen', [30]);
  await expect(page.getByRole('slider', { name: 'Helligkeit Stehlampe' })).toHaveValue('30');
  await expect(page.getByRole('slider', { name: 'Helligkeit Deckenlampe' })).toHaveValue('30');
  await expect.poll(() => calls.at(-1)?.body).toEqual({ brightness: 30 });
  expect(calls).toHaveLength(3);
});
