/**
 * Smart Home on an iPhone (390×844): the three tabs, heating on each of them, and controls that react at
 * once, send sparingly and do not jump back. Every Smart Home call is answered by the test itself.
 */
import { expect, test, type Page } from '@playwright/test';
import { applyBatteryResets } from '../../shared/battery.js';
import type { SmartHomeEntity } from '../../shared/types.js';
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
    entity('bosch-1', '-RoomClimateControl-', 'bosch', 'climate', {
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

async function openSmartHome(page: Page, data: typeof snapshot = snapshot) {
  const calls: Array<{ path: string; body: unknown }> = [];
  let release: () => void = () => {};
  const gate = { hold: false, wait: Promise.resolve() };

  await page.route('**/api/weather**', (r) => r.fulfill({ json: { ok: true, weather: null } }));
  await page.route('**/api/snapshot', (r) => r.fulfill({ json: data }));
  await page.route('**/api/events', (r) =>
    r.fulfill({
      contentType: 'text/event-stream',
      body: `retry: 600000\nevent: snapshot\ndata: ${JSON.stringify(data)}\n\n`,
    })
  );
  await page.route('**/api/hue/refresh', (r) => r.fulfill({ json: { ok: true, updated: false, snapshot: data } }));
  await page.route(/\/api\/(smarthome\/|hue\/scenes\/)/, async (route) => {
    calls.push({
      path: new URL(route.request().url()).pathname,
      body: route.request().postDataJSON() as unknown,
    });
    if (gate.hold) await gate.wait;
    await route.fulfill({ json: { ok: true, count: 2, snapshot: data } });
  });

  await page.goto(srv.baseUrl);
  const profileGate = page.getByRole('dialog', { name: /Profil auswählen/ });
  await profileGate.getByRole('button', { name: /Verwaltung/ }).first().click();
  await page.getByLabel(/Administrator-Passwort/).fill(PASSWORD);
  await page.getByRole('button', { name: /Entsperren/ }).click();
  await expect(profileGate).toBeHidden();
  if (await page.locator('.oh-mobile-trigger').filter({ visible: true }).count()) {
    await page.locator('.oh-mobile-trigger').click();
    await page.locator('.oh-mobile-drawer-root nav').getByRole('button', { name: /Smart Home/ }).first().click();
  } else {
    await page.getByRole('tab', { name: /^Smart Home/ }).first().click();
  }
  await expect(page.getByRole('tablist', { name: 'Smart Home Views' })).toBeVisible();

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

  await expect(page.getByRole('tablist', { name: 'Smart Home Views' }).getByRole('tab')).toHaveText([
    'Übersicht',
    'Licht & Szenen',
    'Heizung & Klima',
    'Kameras',
    'Geräte',
    'Energie & Wartung',
  ]);

  // The three main tabs are fully visible without swiping
  for (const name of ['Übersicht', 'Licht & Szenen', 'Heizung & Klima']) {
    const box = await page.getByRole('tablist', { name: 'Smart Home Views' }).getByRole('tab', { name }).boundingBox();
    expect(box!.x + box!.width, name).toBeLessThanOrEqual(390);
  }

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
  await page.getByRole('tab', { name: /Licht & Szenen/ }).click();
  // One compact card per room: a single brightness slider, scenes as chips, lamps folded away
  await expect(page.getByRole('main').getByRole('slider')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Entspannen', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Stehlampe', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Einzelne Lampen' }).click();
  await page.getByRole('button', { name: 'Stehlampe', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stehlampe', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => calls.at(-1)?.body).toEqual({ action: 'turn_off' });
  await expect(page.getByRole('main').getByRole('slider')).toHaveCount(1);
  await expect(page.getByRole('slider', { name: /Zieltemperatur/ })).toHaveCount(0);
  expect(await noSidewaysScroll(page)).toBe(true);

  // Heating: the full thermostat with current and target temperature, modes and boost
  await page.getByRole('tab', { name: 'Heizung & Klima', exact: true }).click();
  await expect(page.getByRole('slider', { name: 'Wohnzimmer Zieltemperatur' })).toBeVisible();
  await expect(page.getByText('19.5°C')).toBeVisible();
  // Headed by the room, not by the technical device name
  await expect(page.getByRole('main').getByText('Wohnzimmer', { exact: true })).toBeVisible();
  await expect(page.getByRole('main')).not.toContainText('RoomClimateControl');
  for (const name of ['Auto', 'Heizen', 'Aus', 'Boost']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Boost', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Boost', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => calls.at(-1)?.body).toEqual({ action: 'set_schedule', schedule: 'BOOST' });
  expect(await noSidewaysScroll(page)).toBe(true);
});

test('#35 iPhone: the room slider reacts at once, sends once and does not jump back', async ({ page }) => {
  const server = await openSmartHome(page);
  await page.getByRole('tab', { name: /Licht & Szenen/ }).click();
  const label = 'Helligkeit Raum Wohnzimmer';
  const slider = page.getByRole('slider', { name: label });

  await drag(page, label, [45, 55, 65, 75]);
  await expect(slider).toHaveValue('75');
  await expect.poll(() => server.calls.length).toBe(1);
  // The answer still carries the old 40 %
  await page.waitForTimeout(600);
  expect(server.calls).toEqual([{ path: '/api/smarthome/room/Wohnzimmer/lights', body: { brightness: 75 } }]);
  await expect(slider).toHaveValue('75');

  // While a request is under way, only the newest value waits for its turn
  server.holdResponses();
  await drag(page, label, [80]);
  await expect.poll(() => server.calls.length).toBe(2);
  await drag(page, label, [85]);
  await page.waitForTimeout(350);
  await drag(page, label, [90]);
  await page.waitForTimeout(350);
  expect(server.calls).toHaveLength(2);
  server.answer();
  await expect.poll(() => server.calls.length).toBe(3);
  expect(server.calls[2].body).toEqual({ brightness: 90 });
  await expect(slider).toHaveValue('90');

  // After the protection time the server value counts again
  await expect(slider).toHaveValue('40', { timeout: 8_000 });
});

test('#36 iPhone: after choosing a scene the one room slider dims its lamps with one call', async ({ page }) => {
  const { calls } = await openSmartHome(page);
  const label = 'Helligkeit Raum Wohnzimmer';
  const chip = page.getByRole('button', { name: 'Entspannen', exact: true });

  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('slider', { name: /^Helligkeit/ })).toHaveCount(1);
  await drag(page, label, [50, 60, 70]);
  await expect(page.getByRole('slider', { name: label })).toHaveValue('70');
  await expect.poll(() => calls.length).toBe(2);
  expect(calls.map((c) => c.path)).toEqual(['/api/hue/scenes/sc-1/activate', '/api/hue/scenes/sc-1/brightness']);
  expect(calls[1].body).toEqual({ brightness: 70 });

  // The choice also holds on the light tab
  await page.getByRole('tab', { name: /Licht & Szenen/ }).click();
  await drag(page, label, [30]);
  await expect.poll(() => calls.at(-1)).toEqual({ path: '/api/hue/scenes/sc-1/brightness', body: { brightness: 30 } });

  expect(calls).toHaveLength(3);
});

test('#37 wall display: six rooms fit on one screen in a grid of room cards', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  const rooms = ['Wohnzimmer', 'Küche', 'Schlafzimmer', 'Kinderzimmer Florian', 'Kinderzimmer Max Ben', 'Bad'];
  await openSmartHome(page, {
    ...snapshot,
    smartHome: rooms.flatMap((room, r) => snapshot.smartHome.map((e) => ({ ...e, id: `${e.id}-${r}`, room }))),
    hueScenes: rooms.flatMap((room, r) =>
      ['Entspannen', 'Konzentrieren', 'Nachtlicht'].map((name, s) => ({
        ...snapshot.hueScenes[0],
        id: `sc-${r}-${s}`,
        name,
        room,
      }))
    ),
  });

  for (const tab of ['Übersicht', 'Licht & Szenen']) {
    await page.getByRole('tablist', { name: 'Smart Home Views' }).getByRole('tab', { name: tab }).click();
    await expect(page.getByRole('slider', { name: /^Helligkeit/ })).toHaveCount(6);
    expect(
      await page.evaluate(() => document.documentElement.scrollHeight - document.documentElement.clientHeight),
      `${tab} scrolls on the wall display`
    ).toBeLessThanOrEqual(0);
  }
  const tops = await page
    .locator('main section[aria-label]')
    .evaluateAll((cards) => cards.map((c) => Math.round(c.getBoundingClientRect().top)));
  expect(tops.filter((top) => top === tops[0])).toHaveLength(3);
});

test('#38 iPhone: a replaced battery shows 100 % at once and can be undone', async ({ page }) => {
  const button = entity('hue-sensor-4', 'SmartButton Flo', 'hue', 'sensor', {
    state: '5%',
    numericValue: 5,
    unit: '%',
    controllable: false,
    attributes: { batteryLevel: 5, batteryKey: 'hue:aa' },
  }) as SmartHomeEntity;
  // A second reading of the same device must not get a card of its own
  const reading = { ...button, id: 'hue-sensor-5', name: 'SmartButton Flo 2' };
  const data = { ...snapshot, smartHome: [...snapshot.smartHome, button, reading] } as typeof snapshot;
  await openSmartHome(page, data);
  const methods: string[] = [];
  await page.route('**/api/smarthome/hue-sensor-4/battery-replaced', (route) => {
    const method = route.request().method();
    methods.push(method);
    const resets = method === 'POST' ? { 'hue:aa': { at: now, reportedPct: 5 } } : {};
    const smartHome = applyBatteryResets(data.smartHome as SmartHomeEntity[], resets).entities;
    return route.fulfill({ json: { ok: true, snapshot: { ...data, smartHome } } });
  });

  await page.getByRole('tab', { name: 'Energie & Wartung' }).click();
  const main = page.getByRole('main');
  await expect(main.getByText(/SmartButton Flo/)).toHaveCount(1);
  await main.getByRole('button', { name: 'Batterie gewechselt' }).click();
  await expect(main.getByText('100%')).toBeVisible();
  await expect(main.getByText(/Gewechselt am/)).toBeVisible();
  await main.getByRole('button', { name: 'Rückgängig' }).click();
  await expect(main.getByRole('button', { name: 'Batterie gewechselt' })).toBeVisible();
  expect(methods).toEqual(['POST', 'DELETE']);
});
