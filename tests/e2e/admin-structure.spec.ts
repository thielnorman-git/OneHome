import { test, expect, type Browser, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createFeedbackProfiles } from '../helpers/feedbackFixtures.js';

const ADMIN_PASSWORD = 'AdminIA!2026';

test.describe.serial('Admincenter: zwei Hauptbereiche und Profiloptionen (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: ADMIN_PASSWORD }),
        profiles: createFeedbackProfiles(),
      },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  async function open(browser: Browser): Promise<Page> {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.route('**/api/weather**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
    );
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    return page;
  }

  async function unlockAdmin(page: Page) {
    const gate = page.getByRole('dialog', { name: /Profil auswählen/ });
    await gate.getByRole('button', { name: /Verwaltung/ }).first().click();
    await page.getByLabel(/Administrator-Passwort/).fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: /Entsperren/ }).click();
    await expect(gate).toBeHidden();
  }

  test('the admin center has exactly two areas: profiles & roles, and system', async ({ browser }) => {
    const page = await open(browser);
    await unlockAdmin(page);

    const tabs = page.getByRole('tablist', { name: 'Admin Sections' }).getByRole('tab');
    await expect(tabs).toHaveCount(2);
    await expect(tabs.nth(0)).toContainText('Profile & Rollen');
    await expect(tabs.nth(1)).toContainText('System');
    for (let i = 0; i < 2; i++) expect((await tabs.nth(i).boundingBox())!.height).toBeGreaterThanOrEqual(44);

    // Profiles & roles is the landing area
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('heading', { name: /Familienverwaltung/ })).toBeVisible();
    await page.context().close();
  });

  test('the profile editor no longer holds personal options (rooms, default views)', async ({ browser }) => {
    const page = await open(browser);
    await unlockAdmin(page);

    await page.getByRole('button', { name: 'Profil bearbeiten' }).first().click();
    await expect(page.getByRole('dialog').getByText(/Rolle \(setzt Standard-Berechtigungen\)/)).toBeVisible();
    await expect(page.getByTestId('admin-profile-default-calendar-view-select')).toHaveCount(0);
    await expect(page.getByTestId('admin-profile-default-webuntis-view-select')).toHaveCount(0);
    await expect(page.getByTestId('admin-profile-default-todo-view-select')).toHaveCount(0);
    await expect(page.getByTestId('profile-editor-rooms')).toHaveCount(0);
    await page.context().close();
  });

  test('system holds collapsible cards, each setting lives in one card', async ({ browser }) => {
    const page = await open(browser);
    await unlockAdmin(page);
    await page.getByTestId('admin-tab-system').click();

    const groups = ['smarthome', 'calendars', 'media', 'transit', 'kiosk', 'cameras', 'devices', 'services', 'automations', 'system', 'logs'];
    for (const g of groups) {
      const header = page.getByTestId(`system-group-${g}`);
      await expect(header).toHaveAttribute('aria-expanded', 'false');
      expect((await header.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }

    // Kiosk & display: default design for new devices, screensaver; the device picker exists once
    await page.getByTestId('system-group-kiosk').click();
    await expect(page.getByTestId('system-group-kiosk')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('screensaver-settings')).toBeVisible();
    await expect(page.getByTestId('design-picker')).toHaveCount(1);

    // Only the opened card shows its content
    await expect(page.getByTestId('smarthome-room-admin')).toHaveCount(0);
    await page.getByTestId('system-group-kiosk').click();
    await expect(page.getByTestId('screensaver-settings')).toHaveCount(0);
    await page.context().close();
  });

  test('former jump targets still land on the right card', async ({ browser }) => {
    const page = await open(browser);
    await unlockAdmin(page);
    await page.getByTestId('admin-tab-system').click();

    // The status tile "Netzwerkgeräte" opens the devices card inside the system area
    await page.getByRole('button', { name: /^Netzwerkgeräte/ }).first().click();
    await expect(page.getByTestId('system-group-devices')).toHaveAttribute('aria-expanded', 'true');
    await page.context().close();
  });

  test('"Mein Profil" holds appearance and kitchen timer tone of this device', async ({ browser }) => {
    const page = await open(browser);
    await page.getByRole('dialog').getByRole('button', { name: /Paula Eltern/ }).click();
    const pinPad = page.getByRole('dialog', { name: /Paula Eltern/ });
    for (const digit of '4321') await pinPad.getByRole('button', { name: digit, exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByTestId('shell-header')).toContainText('Paula Eltern');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Menü öffnen' }).click();
    await page.getByRole('button', { name: /Mein Profil/ }).click();

    const toggle = page.getByTestId('profile-device-toggle');
    expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await toggle.click();
    await expect(page.getByTestId('design-picker')).toBeVisible();
    await expect(page.getByTestId('nav-position-picker')).toBeVisible();
    await expect(page.getByTestId('color-mode-picker')).toBeVisible();
    await expect(page.getByTestId('kitchen-timer-tone-select')).toBeVisible();

    // The choice applies to this device only: stored locally, no admin password needed
    await page.getByTestId('colormode-option-dark').click();
    await expect(page.getByTestId('colormode-option-dark')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('profile-device-reset')).toBeVisible();
    await page.getByTestId('profile-device-reset').click();
    await expect(page.getByTestId('profile-device-reset')).toHaveCount(0);

    // No horizontal overflow on the phone
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.context().close();
  });
});
