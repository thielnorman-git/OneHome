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
  // Admin center choices: Spielzimmer is shown as part of the Max & Ben room, the lamp without a room is placed in it
  const settings = createTestSettingsFixture({ adminPassword: PASSWORD });
  settings.dashboardPrefs = { ...settings.dashboardPrefs, roomNameAliases: { Spielzimmer: 'Kinderzimmer Max Ben' } };
  settings.roomlessDeviceRooms = { 'hue-roomless': 'Spielzimmer' };
  srv = await startIsolatedServer({
    serveDist: true,
    fixtures: { settings, profiles: createTestProfilesFixture() },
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
  const shellBurger = page.getByTestId('shell-hamburger');
  if (await shellBurger.isVisible()) {
    await shellBurger.click();
    await page.getByTestId('shell-drawer').getByRole('button', { name: /Smart Home/ }).first().click();
  } else if (await page.locator('.oh-mobile-trigger').filter({ visible: true }).count()) {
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
  // One compact card per room: a single brightness slider, scenes behind the pill, lamps folded away
  await expect(page.getByRole('main').getByRole('slider')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /^Szenen Wohnzimmer/ })).toContainText('Szenen · 1');
  await expect(page.getByRole('button', { name: 'Entspannen', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Stehlampe', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Einzelne Lampen' }).click();
  await page.getByRole('button', { name: 'Stehlampe', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Stehlampe', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => calls.at(-1)?.body).toEqual({ action: 'turn_off' });
  // Opened single lamps carry their own dimmer next to the room slider
  await expect(page.getByRole('main').getByRole('slider')).toHaveCount(3);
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
  // Overview: the scenes of a room sit behind the pill and close again once one is chosen
  await page.getByRole('button', { name: /^Szenen Wohnzimmer/ }).click();
  await page.getByTestId('scene-popover').getByRole('button', { name: 'Entspannen', exact: true }).click();
  await expect(page.getByTestId('scene-popover')).toHaveCount(0);
  await page.getByRole('button', { name: /^Szenen Wohnzimmer/ }).click();
  await expect(page.getByRole('button', { name: 'Entspannen', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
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

test('#41 scene pill and popover: calm room cards of equal height, popover usable on every viewport', async ({ page }) => {
  const rooms = ['Wohnzimmer', 'Kinderzimmer Flo', 'Bad'];
  const names = Array.from({ length: 13 }, (_, i) => `Szene ${String(i + 1).padStart(2, '0')} Sternenhimmel`);
  const data = {
    ...snapshot,
    smartHome: rooms.flatMap((room, r) =>
      snapshot.smartHome
        // The bathroom only has heating and no scenes: no pill there
        .filter((e) => room !== 'Bad' || e.domain === 'climate')
        .map((e) => ({ ...e, id: `${e.id}-${r}`, room }))
    ),
    hueScenes: [
      { ...snapshot.hueScenes[0], id: 'sc-w', name: 'Entspannen', room: 'Wohnzimmer' },
      ...names.map((name, s) => ({ ...snapshot.hueScenes[0], id: `sc-f-${s}`, name, room: 'Kinderzimmer Flo' })),
    ],
  };
  const { calls } = await openSmartHome(page, data);
  const popover = page.getByTestId('scene-popover');
  const pill = (room: string) => page.getByRole('button', { name: new RegExp(`^Szenen ${room}`) });

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 820, height: 1180 },
    { width: 1920, height: 1080 },
  ]) {
    await page.setViewportSize(viewport);
    for (const tab of ['Übersicht', 'Licht & Szenen']) {
    await page.getByRole('tablist', { name: 'Smart Home Views' }).getByRole('tab', { name: tab }).click();
    const where = `${viewport.width}px, ${tab}`;

    // No chips and no sideways scroll line on the cards, the pill shows the count and is a touch target
    await expect(page.getByRole('group', { name: /^Szenen/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Entspannen', exact: true })).toHaveCount(0);
    await expect(pill('Kinderzimmer Flo')).toContainText('Szenen · 13');
    await expect(pill('Wohnzimmer')).toContainText('Szenen · 1');
    await expect(pill('Bad')).toHaveCount(0);
    expect((await pill('Kinderzimmer Flo').boundingBox())!.height, `${where}: pill touch target`).toBeGreaterThanOrEqual(44);

    // Cards in one row are equally high, whatever their scenes; the page does not scroll sideways
    const cards = page.locator('main .np-card').filter({ has: page.getByRole('heading', { level: 3 }) });
    const rects = await cards.evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { top: Math.round(r.top), height: Math.round(r.height) };
      })
    );
    // The light tab only lists rooms with lamps or scenes: no bathroom there
    expect(rects).toHaveLength(tab === 'Übersicht' ? 3 : 2);
    for (const row of new Set(rects.map((r) => r.top))) {
      const inRow = rects.filter((r) => r.top === row);
      expect(new Set(inRow.map((r) => r.height)).size, `${where}: equal heights in the row at ${row}`).toBe(1);
    }
    if (viewport.width >= 1280) expect(new Set(rects.map((r) => r.top)).size, `${where}: one row`).toBe(1);
    expect(await noSidewaysScroll(page), `${where}: no sideways page scroll`).toBe(true);

    // Popover: all scenes, inside the viewport, touch-sized, reachable by scrolling when long
    await pill('Kinderzimmer Flo').click();
    await expect(popover).toBeVisible();
    const buttons = popover.getByRole('button', { name: /^Szene \d\d/ });
    await expect(buttons).toHaveCount(13);
    const box = (await popover.boundingBox())!;
    expect(box.x, `${where}: popover left`).toBeGreaterThanOrEqual(0);
    expect(box.y, `${where}: popover top`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `${where}: popover right`).toBeLessThanOrEqual(viewport.width);
    expect(box.y + box.height, `${where}: popover bottom`).toBeLessThanOrEqual(viewport.height);
    expect((await buttons.first().boundingBox())!.height, `${where}: scene touch target`).toBeGreaterThanOrEqual(44);
    await buttons.last().scrollIntoViewIfNeeded();
    await expect(buttons.last()).toBeVisible();

    // Escape, the close button and a tap outside close it
    await page.keyboard.press('Escape');
    await expect(popover).toHaveCount(0);
    await pill('Kinderzimmer Flo').click();
    await popover.getByRole('button', { name: 'Schließen' }).click();
    await expect(popover).toHaveCount(0);
    await pill('Kinderzimmer Flo').click();
    await page.getByTestId('scene-popover-backdrop').click({ position: { x: 3, y: 3 } });
    await expect(popover).toHaveCount(0);
    }
  }

  // Choosing a scene activates it, closes the popover and marks the pill
  expect(calls).toHaveLength(0);
  await pill('Kinderzimmer Flo').click();
  await popover.getByRole('button', { name: names[12] }).click();
  await expect(popover).toHaveCount(0);
  await expect.poll(() => calls.map((c) => c.path)).toEqual(['/api/hue/scenes/sc-f-12/activate']);
  await pill('Kinderzimmer Flo').click();
  await expect(popover.getByRole('button', { name: names[12] })).toHaveAttribute('aria-pressed', 'true');
});
test('#42 merged rooms: Hue and Bosch spellings, admin alias and roomless device form one room card', async ({ page }) => {
  const data = {
    ...snapshot,
    smartHome: [
      entity('hue-m1', 'Deckenlampe Max', 'hue', 'light', { entityId: 'm1', room: 'Kinderzimmer Max & Ben', numericValue: 50 }),
      entity('hue-s1', 'Spielecke', 'hue', 'light', { entityId: 's1', room: 'Spielzimmer', numericValue: 50 }),
      entity('hue-roomless', 'Gartenlampe', 'hue', 'light', { entityId: 'g1', room: 'Philips Hue', numericValue: 50 }),
      entity('bosch-m1', '-RoomClimateControl-', 'bosch', 'climate', {
        room: 'Kinderzimmer Max Ben',
        state: 'heat',
        numericValue: 21,
        unit: '°C',
        attributes: { operationMode: 'AUTOMATIC', currentTemperature: 19.5 },
      }),
    ],
    hueScenes: [
      { id: 'sc-a', name: 'Spielen', room: 'Kinderzimmer Max & Ben', groupId: '4', lights: ['m1'], type: 'GroupScene' },
      { id: 'sc-b', name: 'Toben', room: 'Spielzimmer', groupId: '5', lights: ['s1'], type: 'GroupScene' },
    ],
  };
  const { calls } = await openSmartHome(page, data);

  // One card for the room; the roomless lamp is placed by the admin, Spielzimmer is merged by the alias
  const cards = page.locator('main .np-card').filter({ has: page.getByRole('heading', { level: 3 }) });
  await expect(cards).toHaveCount(1);
  await expect(cards.first().getByRole('heading', { level: 3 })).toHaveText('Kinderzimmer Max & Ben');
  await expect(page.getByRole('group', { name: 'Heizung Kinderzimmer Max & Ben' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Szenen Kinderzimmer Max & Ben/ })).toContainText('Szenen · 2');

  // The room slider addresses the merged room
  await drag(page, 'Helligkeit Raum Kinderzimmer Max & Ben', [60, 70]);
  await expect.poll(() => calls.at(-1)?.path).toBe('/api/smarthome/room/Kinderzimmer%20Max%20%26%20Ben/lights');
  expect(calls.at(-1)?.body).toEqual({ brightness: 70 });
});

test('#43 light tab: each lamp shows exactly the controls its API reports, colour and temperature react at once', async ({ page }) => {
  const lamp = (id: string, name: string, attributes: object) =>
    entity(id, name, 'hue', 'light', { entityId: id.replace('hue-', ''), room: 'Kinderzimmer Flo', numericValue: 50, attributes });
  const data = {
    ...snapshot,
    smartHome: [
      lamp('hue-c', 'Farblampe', { supportsColor: true, supportsColorTemp: true, hexColor: '#ff0000', colorTempK: 3000, minKelvin: 2000, maxKelvin: 6500 }),
      lamp('hue-w', 'Weisslampe', { supportsColor: false, supportsColorTemp: true, colorTempK: 2700, minKelvin: 2200, maxKelvin: 6500 }),
      lamp('hue-d', 'Dimmlampe', { supportsColor: false, supportsColorTemp: false }),
    ],
    hueScenes: [],
  };
  const server = await openSmartHome(page, data);
  const { calls } = server;
  await page.getByRole('tab', { name: /Licht & Szenen/ }).click();
  await page.getByRole('button', { name: 'Einzelne Lampen' }).click();

  const block = (id: string) => page.getByTestId(`lamp-${id}`);
  // Colour lamp: wheel, swatches, temperature, dimmer
  await expect(block('hue-c').getByTestId('color-wheel-hue-c')).toBeVisible();
  await expect(block('hue-c').getByRole('slider', { name: 'Farbtemperatur Farblampe', exact: true })).toBeVisible();
  await expect(block('hue-c').getByRole('slider', { name: 'Helligkeit Farblampe', exact: true })).toBeVisible();
  // White-spectrum lamp: temperature and dimmer, no wheel; plain dimmer: dimmer only
  await expect(block('hue-w').getByTestId('color-wheel-hue-w')).toHaveCount(0);
  await expect(block('hue-w').getByRole('slider', { name: 'Farbtemperatur Weisslampe', exact: true })).toBeVisible();
  await expect(block('hue-d').getByRole('slider')).toHaveCount(1);
  await expect(block('hue-d').getByTestId('color-wheel-hue-d')).toHaveCount(0);
  expect(await noSidewaysScroll(page)).toBe(true);

  // Colour wheel: a tap at the right rim shows the new colour at once and sends it once; the old snapshot does not undo it
  server.holdResponses();
  const wheel = block('hue-c').getByTestId('color-wheel-hue-c');
  const wheelBox = (await wheel.boundingBox())!;
  await wheel.click({ position: { x: wheelBox.width - 3, y: wheelBox.height / 2 } });
  await expect.poll(async () => Number(await wheel.getAttribute('aria-valuenow'))).toBeGreaterThan(80);
  expect(Number(await wheel.getAttribute('aria-valuenow'))).toBeLessThan(100);
  await page.waitForTimeout(400);
  expect(Number(await wheel.getAttribute('aria-valuenow'))).toBeGreaterThan(80);
  server.answer();
  await expect.poll(() => calls.filter((c) => (c.body as { action?: string }).action === 'set_color').length).toBeGreaterThan(0);
  const colorCall = calls.filter((c) => (c.body as { action?: string }).action === 'set_color').at(-1)!;
  expect((colorCall.body as { hexColor: string }).hexColor).toMatch(/^#[0-9a-f]{6}$/);
  expect(calls.at(-1)?.path).toBe('/api/smarthome/hue-c/action');
  await expect(wheel).not.toHaveAttribute('aria-valuetext', '#ff0000');

  // Quick colour: touch target of 44 px, applied at once
  const swatch = block('hue-c').getByRole('button', { name: 'Farbe #34d399' });
  expect((await swatch.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await swatch.click();
  await expect(wheel).toHaveAttribute('aria-valuetext', '#34d399');
  await expect.poll(() => (calls.at(-1)?.body as { hexColor?: string }).hexColor).toBe('#34d399');

  // Colour temperature: shown while dragging, one request with the final value
  const before = calls.length;
  await drag(page, 'Farbtemperatur Farblampe', [3500, 4000, 4500]);
  await expect(block('hue-c').getByTestId('ct-value')).toHaveText('4500K');
  await expect.poll(() => calls.slice(before).map((c) => c.body)).toEqual([{ action: 'set_color_temp', colorTempK: 4500 }]);

  // A lamp switches at once, also while its request is still under way
  server.holdResponses();
  const chip = block('hue-d').getByRole('button', { name: 'Dimmlampe', exact: true });
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await page.waitForTimeout(400);
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  server.answer();
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
});

test('#44 Bosch readings: valve, open window, humidity, power and shutter on the cards', async ({ page }) => {
  const data = {
    ...snapshot,
    smartHome: [
      entity('bosch-t', '-RoomClimateControl-', 'bosch', 'climate', {
        state: 'heat',
        numericValue: 21,
        unit: '°C',
        attributes: { operationMode: 'AUTOMATIC', currentTemperature: 19.5, valvePosition: 42, windowOpen: true, humidity: 51, childLock: true },
      }),
      entity('bosch-p', 'Zwischenstecker Fernseher', 'bosch', 'switch', { attributes: { powerWatts: 84.3, energyKwh: 12.4 } }),
      entity('bosch-r', 'Rollladen Terrasse', 'bosch', 'cover', { state: 'open', numericValue: 60, attributes: { shutterLevel: 60 } }),
    ],
    hueScenes: [],
  };
  await openSmartHome(page, data);

  // Overview: status next to the heating of the room card
  const overview = page.getByTestId('value-badges-bosch-t');
  await expect(overview).toContainText('Ventil 42 %');
  await expect(overview).toContainText('Fenster offen');
  await expect(overview).toContainText('Feuchte 51 %');
  await expect(overview).toContainText('Kindersicherung');

  await page.getByRole('tab', { name: 'Heizung & Klima', exact: true }).click();
  await expect(page.getByTestId('value-badges-bosch-t')).toContainText('Ventil 42 %');
  await expect(page.getByTestId('value-badges-bosch-t')).toContainText('Fenster offen');

  await page.getByRole('tab', { name: 'Geräte', exact: true }).click();
  await expect(page.getByTestId('value-badges-bosch-p')).toContainText('84,3 W');
  await expect(page.getByTestId('value-badges-bosch-p')).toContainText('12,4 kWh');
  await expect(page.getByTestId('value-badges-bosch-r')).toContainText('Behang 60 %');
  expect(await noSidewaysScroll(page)).toBe(true);
});
