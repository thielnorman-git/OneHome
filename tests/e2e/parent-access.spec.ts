import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import {
  createParentShoppingProfile,
  createTestProfilesFixture,
  createTestSettingsFixture,
  hashTestPin,
} from '../helpers/fixtures.js';
import { createTestCameraSettings } from '../helpers/mediaFixtures.js';

const light = (id: string, name: string, room: string) => ({
  id,
  entityId: `light.${id}`,
  name,
  room,
  domain: 'light',
  state: 'off',
  source: 'hue',
  controllable: true,
  attributes: {},
});

/** Real browser, real parent sessions: what a parent with / without the rights sees. */
test.describe.serial('parents with PIN see smart home and released cameras (E2E)', () => {
  let srv: IsolatedServer;
  let seedDir: string;

  test.beforeAll(async () => {
    seedDir = mkdtempSync(path.join(tmpdir(), 'onehome-test-seed-'));
    const seed = path.join(seedDir, 'seed.json');
    writeFileSync(
      seed,
      JSON.stringify({ smartHome: [light('wz', 'Stehlampe', 'Wohnzimmer'), light('bu', 'Schreibtisch', 'Büro')], hueScenes: [] })
    );
    const profiles = createTestProfilesFixture();
    const rich = { ...createParentShoppingProfile(), id: 'profile-rich', name: 'Rita Eltern', initials: 'RE', pinHash: hashTestPin('1111') };
    Object.assign(rich.permissions, { canManageSmartHome: true, canViewCameras: true });
    const poor = { ...createParentShoppingProfile(), id: 'profile-poor', name: 'Paul Eltern', initials: 'PE', pinHash: hashTestPin('2222') };
    Object.assign(poor.permissions, { canManageSmartHome: false, canViewCameras: false });
    // Released through the camera's own profile list, without the general camera right
    const named = { ...createParentShoppingProfile(), id: 'profile-parent', name: 'Nora Eltern', initials: 'NE', pinHash: hashTestPin('3333') };
    Object.assign(named.permissions, { canManageSmartHome: true, canViewCameras: false });
    // Same rights as Rita, but no PIN: the server and the UI treat the profile as a member
    const pinless = { ...createParentShoppingProfile(), id: 'profile-pinless', name: 'Pit Eltern', initials: 'PI', pinHash: undefined };
    Object.assign(pinless.permissions, { canManageSmartHome: true, canViewCameras: true });
    profiles.profiles.push(rich as never, poor as never, named as never, pinless as never);
    const cameras = createTestCameraSettings();
    srv = await startIsolatedServer({
      serveDist: true,
      env: { ONEHOME_SEED_SMARTHOME_FILE: seed },
      fixtures: {
        settings: { ...createTestSettingsFixture({ adminPassword: 'ParentE2E!2026' }), cameras },
        profiles,
      },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
    if (seedDir) rmSync(seedDir, { recursive: true, force: true });
  });

  async function signIn(browser: Browser, profileName: string, pin: string): Promise<Page> {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.route('**/api/weather**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
    );
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('dialog').getByRole('button', { name: new RegExp(profileName) }).click();
    const pinPad = page.getByRole('dialog', { name: new RegExp(profileName) });
    for (const digit of pin) await pinPad.getByRole('button', { name: digit, exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByTestId('shell-header')).toContainText(profileName);
    return page;
  }

  test('parent with smart home and camera right sees rooms and the released cameras', async ({ browser }) => {
    const page = await signIn(browser, 'Rita Eltern', '1111');
    await page.getByRole('tab', { name: /^Smart Home/ }).first().click();
    const grid = page.getByTestId('smarthome-room-grid');
    await expect(grid).toContainText('Wohnzimmer');
    await expect(grid).toContainText('Büro');
    await page.getByRole('tab', { name: /^Kameras/ }).first().click();
    await expect(page.getByText('Kamera Familie').first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('Kamera Verwaltung')).toHaveCount(0);
    await expect(page.getByText('Kamera Kinderzimmer')).toHaveCount(0);
    await page.context().close();
  });

  test('parent named on a camera sees exactly that camera, without the general right', async ({ browser }) => {
    const page = await signIn(browser, 'Nora Eltern', '3333');
    await page.getByRole('tab', { name: /^Smart Home/ }).first().click();
    await page.getByRole('tab', { name: /^Kameras/ }).first().click();
    await expect(page.getByText('Kamera Eltern').first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('Kamera Familie')).toHaveCount(0);
    await page.context().close();
  });

  test('parent with the rights but without a PIN only has member rights (documented rule)', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.route('**/api/weather**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
    );
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('dialog').getByRole('button', { name: /Pit Eltern/ }).click();
    await expect(page.getByTestId('shell-header')).toContainText('Pit Eltern');
    await expect(page.getByRole('tab', { name: /^Smart Home/ })).toHaveCount(0);
    await context.close();
  });

  test('parent without either right sees neither smart home nor cameras', async ({ browser }) => {
    const page = await signIn(browser, 'Paul Eltern', '2222');
    await expect(page.getByRole('tab', { name: /^Smart Home/ })).toHaveCount(0);
    await expect(page.getByRole('tab', { name: /^Kameras/ })).toHaveCount(0);
    await page.context().close();
  });
});
