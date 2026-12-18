import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createFeedbackProfiles } from '../helpers/feedbackFixtures.js';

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

test.describe.serial('Smart Home rooms of child profiles (E2E)', () => {
  let srv: IsolatedServer;
  let seedDir: string;

  test.beforeAll(async () => {
    seedDir = mkdtempSync(path.join(tmpdir(), 'onehome-test-seed-'));
    const seed = path.join(seedDir, 'seed.json');
    writeFileSync(
      seed,
      JSON.stringify({
        smartHome: [light('mine', 'Nachtlicht', 'Kinderzimmer'), light('other', 'Schreibtisch', 'Büro')],
        hueScenes: [],
      })
    );
    const profiles = createFeedbackProfiles();
    for (const p of profiles.profiles as Array<Record<string, any>>) {
      if (p.id === 'profile-kid' || p.id === 'profile-parent') {
        p.permissions = { ...p.permissions, canManageSmartHome: true };
        p.visibleModules = { ...p.visibleModules, smarthome: true };
      }
    }
    srv = await startIsolatedServer({
      serveDist: true,
      env: { ONEHOME_SEED_SMARTHOME_FILE: seed },
      fixtures: { settings: createTestSettingsFixture({ adminPassword: 'RoomsE2E!2026' }), profiles },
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
    return page;
  }

  const openSmartHome = (page: Page) => page.getByRole('tab', { name: /^Smart Home/ }).first().click();

  test('a child without rooms sees the hint', async ({ browser }) => {
    const page = await signIn(browser, 'Lina Kind', '1234');
    await openSmartHome(page);
    await expect(page.getByText('Dir sind noch keine Räume zugewiesen.')).toBeVisible();
    await page.context().close();
  });

  test('a parent assigns a room in "Kinderprofile verwalten"', async ({ browser }) => {
    const page = await signIn(browser, 'Paula Eltern', '4321');
    // The profile switch closes open menus; wait for it before opening one
    await expect(page.getByTestId('shell-header')).toContainText('Paula Eltern');
    await page.getByTestId('shell-active-profile-pill').click();
    await page.getByTestId('profile-menu-children').click();
    const stepUp = page.getByTestId('step-up-dialog');
    await expect(stepUp).toBeVisible();
    for (const digit of '4321') await stepUp.getByTestId(`pin-key-${digit}`).click();
    const rooms = page.getByTestId('rooms-of-profile-kid');
    const chip = rooms.getByRole('button', { name: /^Kinderzimmer/ });
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.context().close();
  });

  test('the child then sees exactly that room', async ({ browser }) => {
    const page = await signIn(browser, 'Lina Kind', '1234');
    await openSmartHome(page);
    const grid = page.getByTestId('smarthome-room-grid');
    await expect(grid).toContainText('Kinderzimmer');
    await expect(grid).not.toContainText('Büro');
    await page.context().close();
  });
});
