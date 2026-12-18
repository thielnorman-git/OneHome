import { test, expect, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createCameraProfiles, createTestCameraSettings, fakeJpeg, TEST_SUBNET } from '../helpers/mediaFixtures.js';

const PASSWORD = 'MediaLanCameraE2E!2026';

/**
 * Live stream after a sign-in without reload (manual device shows up), profile photo and banner in
 * the default theme, and a child watching a camera that was shared with exactly that profile.
 */
test.describe.serial('Profile media, network devices & shared cameras (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings: {
          ...createTestSettingsFixture({ adminPassword: PASSWORD }),
          customSubnet: TEST_SUBNET,
          cameras: createTestCameraSettings(),
        },
        profiles: createCameraProfiles(),
      },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  const gate = (page: Page) => page.getByRole('dialog', { name: /Profil auswählen|Select profile/i });

  async function open(page: Page) {
    await page.route('**/api/weather**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
    );
    // No ffmpeg in the tests
    await page.route(/\/api\/cameras\/[^/]+\/(live\.mp4|stream|snapshot)(\?|$)/, (route) =>
      route.fulfill({ status: 404, body: '' })
    );
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await expect(gate(page)).toBeVisible({ timeout: 10_000 });
  }

  async function signInAsLina(page: Page) {
    await open(page);
    await gate(page).getByRole('button', { name: /Lina Kind/ }).click();
    const pinPad = page.getByRole('dialog', { name: /Lina Kind/ });
    for (const digit of '1234') await pinPad.getByRole('button', { name: digit, exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10_000 });
  }

  test('26. after unlocking admin without a reload, a manually added device shows up', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await open(page);
    // The page (and its live stream) starts as a guest; the admin session comes afterwards
    await gate(page).getByRole('button', { name: /Verwaltung/ }).click();
    await page.getByLabel('Administrator-Passwort').fill(PASSWORD);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 10_000 });

    await page.getByTestId('admin-tab-network').click();
    await page.getByTestId('system-group-devices').click();
    const add = page.getByRole('button', { name: /Gerät hinzufügen|Add Device/ });
    // Die Systemseite hat oben ein eigenes "Speichern" (Einstellungen); das Formular der Geräte steht darunter
    const save = page.getByRole('button', { name: /^(Speichern|Save)$/ }).last();
    const name = page.getByPlaceholder(/^Name \(/);
    const ip = page.getByPlaceholder(/^IP \(/);

    await add.click();
    await name.fill('Gerät im fremden Netz');
    await ip.fill('10.1.2.3');
    await save.click();
    await expect(page.getByText(/außerhalb des gescannten Subnetzes/)).toBeVisible();

    await name.fill('Drucker Büro');
    await ip.fill('192.168.50.30');
    await save.click();
    await expect(page.getByRole('row', { name: /Drucker Büro/ })).toBeVisible({ timeout: 10_000 });
    expect(pageErrors).toEqual([]);
  });

  test('27. photo and banner are managed under "Mein Profil" and the photo shows in the mobile menu', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await signInAsLina(page);
    // The profile switch closes open menus; wait for it before opening one
    await expect(page.getByTestId('shell-header')).toContainText('Lina Kind');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Menü öffnen' }).click();
    await page.getByRole('button', { name: /Mein Profil|My Profile/ }).click();

    const card = page.locator('[data-profile-media]');
    await expect(card).toBeVisible();
    for (const label of [/Profilbild hochladen|Upload photo/, /Hintergrund hochladen|Upload background/]) {
      await card
        .getByLabel(label)
        .setInputFiles({ name: 'bild.jpg', mimeType: 'image/jpeg', buffer: fakeJpeg(2 * 1024 * 1024) });
    }
    await expect(card.getByRole('button', { name: /Profilbild entfernen|Remove photo/ })).toBeVisible();
    await expect(card.getByRole('button', { name: /Hintergrund entfernen|Remove background/ })).toBeVisible();

    await page.getByRole('button', { name: 'Menü öffnen' }).click();
    await expect(page.locator('img[alt="Lina Kind"][src*="/api/profile-avatars/"]').last()).toBeAttached();
    expect(pageErrors).toEqual([]);
  });

  test('28. a child reaches the camera shared with the profile, and only that one', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await signInAsLina(page);

    await page.getByRole('tab', { name: /^(Kameras|Cameras)/ }).click();
    await expect(page.getByText('Kamera Kinderzimmer').first()).toBeVisible({ timeout: 10_000 });
    for (const other of ['Kamera Eltern', 'Kamera Familie', 'Kamera Verwaltung']) {
      await expect(page.getByText(other)).toHaveCount(0);
    }
    expect(pageErrors).toEqual([]);
  });
});
