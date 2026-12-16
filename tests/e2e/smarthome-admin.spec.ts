/**
 * Admin center > Smart Home: one row per system room (Hue and Bosch spellings merged), aliases, devices
 * without a room, and the capability diagnosis. Hue and Bosch are answered by the test itself.
 */
import { expect, test, type Page } from '@playwright/test';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import { readStored } from '../helpers/storeReader.js';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';

const PASSWORD = 'SmartHomeAdmin!2026';
const now = new Date().toISOString();
const entity = (id: string, name: string, source: string, domain: string, room: string, extra: object = {}) => ({
  id,
  name,
  source,
  domain,
  room,
  state: 'on',
  attributes: {},
  controllable: true,
  lastUpdated: now,
  ...extra,
});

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
    totalDevices: 0, onlineDevices: 0, untrustedDevices: 0, smartHomeCount: 5, activeLights: 1, powerDrawW: 0,
    solarGenW: 0, dashboardsCount: 0, webServicesCount: 0, upcomingEventsCount: 0, avgLatencyMs: 0,
  },
  smartHome: [
    entity('hue-1', 'Deckenlampe', 'hue', 'light', 'Kinderzimmer Max & Ben', {
      entityId: '1',
      numericValue: 50,
      attributes: { supportsColor: true, supportsColorTemp: true, capabilities: 'Dimming,Color,ColorTemp,Effect' },
    }),
    entity('bosch-trv', '-RoomClimateControl-', 'bosch', 'climate', 'Kinderzimmer Max Ben', {
      entityId: 'trv::RoomClimateControl',
      state: 'heat',
      numericValue: 21,
      attributes: { service: 'RoomClimateControl', valvePosition: 42, windowOpen: true, batteryLevel: 78, batteryKey: 'bosch:trv' },
    }),
    entity('hue-2', 'Spielecke', 'hue', 'light', 'Spielzimmer', { entityId: '2', numericValue: 40, attributes: { capabilities: 'Dimming' } }),
    entity('hue-3', 'Gartenlampe', 'hue', 'light', 'Philips Hue', { entityId: '3', numericValue: 40, attributes: { capabilities: 'Dimming' } }),
    entity('bosch-plug', 'Zwischenstecker', 'bosch', 'switch', 'Bosch Smart Home', {
      entityId: 'plug::PowerSwitch',
      attributes: { service: 'PowerSwitch', powerWatts: 84.3 },
    }),
  ],
  hueScenes: [{ id: 'sc-1', name: 'Spielen', room: 'Kinderzimmer Max & Ben', groupId: '4', lights: ['1'], type: 'GroupScene' }],
};

let srv: IsolatedServer;
test.beforeAll(async () => {
  srv = await startIsolatedServer({
    serveDist: true,
    fixtures: { settings: createTestSettingsFixture({ adminPassword: PASSWORD }), profiles: createTestProfilesFixture() },
  });
});
test.afterAll(async () => srv?.stop());

async function openSmartHomeSettings(page: Page) {
  await page.route('**/api/weather**', (r) => r.fulfill({ json: { ok: true, weather: null } }));
  await page.route('**/api/snapshot', (r) => r.fulfill({ json: snapshot }));
  await page.route('**/api/events', (r) =>
    r.fulfill({ contentType: 'text/event-stream', body: `retry: 600000\nevent: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n` })
  );
  await page.goto(srv.baseUrl);
  const gate = page.getByRole('dialog', { name: /Profil auswählen/ });
  await gate.getByRole('button', { name: /Verwaltung/ }).first().click();
  await page.getByLabel(/Administrator-Passwort/).fill(PASSWORD);
  await page.getByRole('button', { name: /Entsperren/ }).click();
  await expect(gate).toBeHidden();
  // Nach Verwaltung-Unlock über das Gate ist das AdminCenter bereits aktiv
  await page.getByRole('button', { name: /^(Einstellungen|Settings)/ }).first().click();
  await page.getByRole('button', { name: 'Smart Home', exact: true }).first().click();
  await expect(page.getByTestId('smarthome-room-admin')).toBeVisible();
}

const stored = () =>
  readStored<{ dashboardPrefs?: { roomNameAliases?: Record<string, string> }; roomlessDeviceRooms?: Record<string, string> }>(
    srv.dataDir,
    'settings.json'
  );

test.use({ viewport: { width: 1440, height: 900 } });

test('#45 admin center: one row per system room, alias and new room are saved, devices without a room can be placed', async ({ page }) => {
  await openSmartHomeSettings(page);
  const admin = page.getByTestId('smarthome-room-admin');

  // Hue "Max & Ben" and Bosch "Max Ben" are one row: two rooms in total, no placeholder rooms
  const rows = admin.getByRole('listitem');
  await expect(rows).toHaveCount(2);
  const merged = admin.getByTestId('room-row-kinderzimmer max ben');
  await expect(merged).toContainText('Kinderzimmer Max & Ben');
  await expect(merged).toContainText('Hue + Bosch');

  const picker = admin.getByRole('combobox', { name: 'Raum zuordnen Spielzimmer' });
  expect((await picker.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  // Merge Spielzimmer into the Max & Ben room
  await picker.selectOption('Kinderzimmer Max & Ben');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect.poll(async () => (await stored()).dashboardPrefs?.roomNameAliases).toEqual({ Spielzimmer: 'Kinderzimmer Max & Ben' });

  // A new room as target
  await picker.selectOption('__new__');
  await admin.getByRole('textbox', { name: 'Neuer Raumname' }).fill('Gästezimmer');
  await admin.getByRole('button', { name: 'Übernehmen' }).click();
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect.poll(async () => (await stored()).dashboardPrefs?.roomNameAliases).toEqual({ Spielzimmer: 'Gästezimmer' });

  // Reset removes the alias
  await admin.getByTestId('room-row-spielzimmer').getByRole('button', { name: 'Zurücksetzen' }).click();
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect.poll(async () => (await stored()).dashboardPrefs?.roomNameAliases ?? {}).toEqual({});

  // Devices without a room: folded away, only these can be placed
  const roomless = admin.getByTestId('roomless-devices');
  await expect(roomless).toContainText('Geräte ohne Raum (2)');
  await roomless.locator('summary').click();
  await roomless.getByRole('combobox', { name: 'Raum für Gartenlampe' }).selectOption('Spielzimmer');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect.poll(async () => (await stored()).roomlessDeviceRooms).toEqual({ 'hue-3': 'Spielzimmer' });
});

test('#46 admin center: diagnosis lists capabilities, status and battery per device', async ({ page }) => {
  await openSmartHomeSettings(page);
  const diagnosis = page.getByTestId('device-diagnosis');
  await expect(diagnosis).toContainText('Geräte-Diagnose (5)');
  await diagnosis.locator('summary').click();

  const lamp = diagnosis.getByTestId('diag-hue-1');
  await expect(lamp).toContainText('Hue');
  for (const capability of ['Dimming', 'Color', 'ColorTemp', 'Effect']) await expect(lamp).toContainText(capability);

  const thermostat = diagnosis.getByTestId('diag-bosch:trv');
  await expect(thermostat).toContainText('Bosch');
  for (const capability of ['Thermostat', 'Valve', 'WindowContact', 'Battery']) await expect(thermostat).toContainText(capability);
  await expect(thermostat).toContainText('Erreichbar');
  await expect(thermostat).toContainText('78 %');

  await expect(diagnosis.getByTestId('diag-bosch:plug')).toContainText('PowerMeter');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
