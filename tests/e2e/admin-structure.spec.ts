import { test, expect, type Browser, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createFeedbackProfiles } from '../helpers/feedbackFixtures.js';

const ADMIN_PASSWORD = 'AdminIA!2026';

test.describe.serial('Admincenter: fünf Bereiche und persönliche Karten (E2E)', () => {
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

  test('the admin center has exactly five areas', async ({ browser }) => {
    const page = await open(browser);
    await unlockAdmin(page);

    const tabs = page.getByRole('tablist', { name: 'Admin Sections' }).getByRole('tab');
    await expect(tabs).toHaveCount(5);
    const names = [/Benutzer/, /Integrationen/, /Netzwerk/, /Aufräumen/, /Sicherheit/];
    for (let i = 0; i < 5; i++) {
      await expect(tabs.nth(i)).toContainText(names[i]);
      expect((await tabs.nth(i).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }

    // Users is the landing area: every profile incl. children, same component as "Kinderprofile verwalten"
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('heading', { name: /Familienverwaltung/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Paula Eltern' })).toBeVisible();
    const kid = page.getByRole('heading', { name: 'Lina Kind' });
    await expect(kid).toBeVisible();
    await expect(page.getByTestId('children-hint')).toHaveCount(0);
    // The child is fully manageable here: the editor opens with all roles and the permission matrix
    await kid.locator('xpath=ancestor::*[.//button[@aria-label="Profil bearbeiten"]][1]').getByRole('button', { name: 'Profil bearbeiten' }).click();
    const editor = page.getByRole('dialog');
    await expect(editor.getByTestId('child-role-fixed')).toHaveCount(0);
    await editor.getByRole('button', { name: /Berechtigungsmatrix/ }).click();
    await expect(editor.getByText('Kameras anzeigen')).toBeVisible();
    await expect(editor.getByText('Smart Home steuern')).toBeVisible();
    // Cameras hang under the category Sicherheit, configurable like Smart Home
    await expect(editor.getByTestId('module-row-security')).toContainText('Sicherheit');
    await expect(editor.getByTestId('module-row-cameras')).toContainText('Kameras');
    await expect(editor.getByTestId('module-row-smarthome')).toContainText('Smart Home');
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

  test('each area holds its own collapsible cards, each setting lives in one card', async ({ browser }) => {
    const page = await open(browser);
    await unlockAdmin(page);

    const areas: Record<string, string[]> = {
      integrations: ['smarthome', 'calendars', 'media', 'transit', 'kiosk', 'cameras', 'weather'],
      network: ['discovery', 'devices', 'services', 'automations'],
      maintenance: ['cleanup', 'data', 'logs'],
    };
    for (const [tab, groups] of Object.entries(areas)) {
      await page.getByTestId(`admin-tab-${tab}`).click();
      for (const g of groups) {
        const header = page.getByTestId(`system-group-${g}`);
        await expect(header).toHaveAttribute('aria-expanded', 'false');
        expect((await header.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      // Cards of the other areas are not rendered here
      await expect(page.getByTestId('system-group-security')).toHaveCount(0);
    }

    // Kiosk & display belongs to the integrations; the device picker exists once
    await page.getByTestId('admin-tab-integrations').click();
    await page.getByTestId('system-group-kiosk').click();
    await expect(page.getByTestId('system-group-kiosk')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('screensaver-settings')).toBeVisible();
    await expect(page.getByTestId('design-picker')).toHaveCount(1);
    await expect(page.getByTestId('smarthome-room-admin')).toHaveCount(0);
    await page.getByTestId('system-group-kiosk').click();
    await expect(page.getByTestId('screensaver-settings')).toHaveCount(0);

    // Security opens its card right away
    await page.getByTestId('admin-tab-security').click();
    await expect(page.getByTestId('system-group-security')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByTestId('admin-pin-card')).toBeVisible();
    await page.context().close();
  });

  test('former jump targets still land on the right card', async ({ browser }) => {
    const page = await open(browser);
    await unlockAdmin(page);
    await page.getByTestId('admin-tab-network').click();

    // The status tile "Netzwerkgeräte" opens the devices card inside the network area
    await page.getByRole('button', { name: /^Netzwerkgeräte/ }).first().click();
    await expect(page.getByTestId('system-group-devices')).toHaveAttribute('aria-expanded', 'true');
    await page.context().close();
  });

  test('cleanup asks before it resets a module', async ({ browser }) => {
    const page = await open(browser);
    await unlockAdmin(page);
    await page.getByTestId('admin-tab-maintenance').click();
    await page.getByTestId('system-group-cleanup').click();

    const reset = page.getByTestId('reset-rewards');
    expect((await reset.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await reset.click();
    await expect(page.getByTestId('module-reset-dialog')).toBeVisible();
    await page.getByTestId('module-reset-cancel').click();
    await expect(page.getByTestId('module-reset-dialog')).toHaveCount(0);
    await expect(page.getByTestId('module-reset-feedback')).toHaveCount(0);
    await page.context().close();
  });
  test('"Mein Profil" has separate cards for appearance, kitchen timer and weather unit', async ({ browser }) => {
    const page = await open(browser);
    await page.getByRole('dialog').getByRole('button', { name: /Paula Eltern/ }).click();
    const pinPad = page.getByRole('dialog', { name: /Paula Eltern/ });
    for (const digit of '4321') await pinPad.getByRole('button', { name: digit, exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByTestId('shell-header')).toContainText('Paula Eltern');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Menü öffnen' }).click();
    await page.getByRole('button', { name: /Mein Profil/ }).click();

    const toggle = page.getByTestId('profile-appearance-toggle');
    expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await toggle.click();
    await expect(page.getByTestId('design-picker')).toBeVisible();
    await expect(page.getByTestId('nav-position-picker')).toBeVisible();
    await expect(page.getByTestId('color-mode-picker')).toBeVisible();
    // No timer or weather controls inside the appearance card
    await expect(page.getByTestId('profile-appearance-card').getByTestId('kitchen-timer-tone-select')).toHaveCount(0);

    // The choice applies to this device only: stored locally, no admin password needed
    await page.getByTestId('colormode-option-dark').click();
    await expect(page.getByTestId('colormode-option-dark')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('profile-appearance-reset')).toBeVisible();
    await page.getByTestId('profile-appearance-reset').click();
    await expect(page.getByTestId('profile-appearance-reset')).toHaveCount(0);

    // Kitchen timer card on its own
    await page.getByTestId('profile-timer-toggle').click();
    await expect(page.getByTestId('profile-timer-card').getByTestId('kitchen-timer-tone-select')).toBeVisible();

    // Weather unit: stored in localStorage only
    await page.getByTestId('profile-weather-toggle').click();
    await page.getByTestId('weather-unit-F').click();
    await expect(page.getByTestId('weather-unit-F')).toHaveAttribute('aria-checked', 'true');
    expect(await page.evaluate(() => localStorage.getItem('onehome_weather_unit'))).toBe('F');
    await page.getByTestId('weather-unit-default').click();
    expect(await page.evaluate(() => localStorage.getItem('onehome_weather_unit'))).toBeNull();
    // No horizontal overflow on the phone
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.context().close();
  });
});
