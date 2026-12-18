import { test, expect, type Browser, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createFeedbackProfiles } from '../helpers/feedbackFixtures.js';

const ADMIN_PASSWORD = 'StepUpE2E!2026';
const WINDOW_SECONDS = 3;
const pastWindow = (page: Page) => page.waitForTimeout(WINDOW_SECONDS * 1000 + 500);

test.describe.serial('Step-up: erneute Bestätigung, Admin-PIN und Ausnahmen (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: ADMIN_PASSWORD }),
        profiles: createFeedbackProfiles(),
      },
      env: { ONEHOME_STEP_UP_SECONDS: String(WINDOW_SECONDS) },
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

  const cameraSwitch = (page: Page) => page.locator('[data-testid^="override-"][data-testid$="-cameras"]').first();

  test('exceptions per profile are visible and switchable; the change asks for the password once it is stale', async ({ browser }) => {
    const page = await open(browser);
    await unlockAdmin(page);

    const sw = cameraSwitch(page);
    await expect(sw).toBeVisible();
    expect((await sw.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const before = await sw.getAttribute('aria-checked');

    // Right after signing in the confirmation is still fresh: no dialog
    await sw.click();
    await expect(sw).not.toHaveAttribute('aria-checked', before ?? '');
    await expect(page.getByTestId('step-up-dialog')).toHaveCount(0);

    // Stale: the change opens the confirmation; a wrong password is refused and nothing changes
    const afterFirst = await sw.getAttribute('aria-checked');
    await pastWindow(page);
    await sw.click();
    const dialog = page.getByTestId('step-up-dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByLabel(/Admin-Passwort/).fill('falsch');
    await page.getByTestId('step-up-submit').click();
    await expect(dialog.getByRole('alert')).toContainText(/falsch/i);
    await expect(sw).toHaveAttribute('aria-checked', afterFirst ?? '');

    // Cancelling drops the change
    await page.getByTestId('step-up-cancel').click();
    await expect(dialog).toHaveCount(0);
    await expect(sw).toHaveAttribute('aria-checked', afterFirst ?? '');

    // Confirming repeats the change
    await sw.click();
    await dialog.getByLabel(/Admin-Passwort/).fill(ADMIN_PASSWORD);
    await page.getByTestId('step-up-submit').click();
    await expect(dialog).toHaveCount(0);
    await expect(sw).toHaveAttribute('aria-checked', before ?? '');
    await page.context().close();
  });

  test('entering the admin center again asks again, even with an open admin session', async ({ browser }) => {
    const page = await open(browser);
    await unlockAdmin(page);
    await page.getByRole('tab', { name: /Übersicht|Dashboard|Hub/i }).first().click();
    await pastWindow(page);

    await page.getByRole('button', { name: 'Menü, Filter & Einstellungen öffnen' }).click();
    await page.getByRole('button', { name: 'Einstellungen & Admin' }).click();
    const dialog = page.getByTestId('step-up-dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByLabel(/Admin-Passwort/).fill(ADMIN_PASSWORD);
    await page.getByTestId('step-up-submit').click();
    await expect(page.getByTestId('admin-tab-profiles')).toBeVisible();
    await page.context().close();
  });

  test('the admin PIN is set with the password and then unlocks and confirms with the number pad', async ({ browser }) => {
    const page = await open(browser);
    await unlockAdmin(page);
    await page.getByTestId('admin-tab-system').click();
    await page.getByTestId('system-group-system').click();

    await page.getByPlaceholder('Current password').fill(ADMIN_PASSWORD);
    await page.locator('#admin-pin-input').fill('2468');
    expect((await page.getByTestId('admin-pin-save').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.getByTestId('admin-pin-save').click();
    await expect(page.getByTestId('admin-pin-card')).toContainText('Admin-PIN gespeichert');

    // A stale confirmation can now be given with the PIN pad
    await page.getByTestId('admin-tab-profiles').click();
    await pastWindow(page);
    await cameraSwitch(page).click();
    const dialog = page.getByTestId('step-up-dialog');
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId('step-up-mode-pin')).toHaveAttribute('aria-selected', 'true');
    for (const digit of '2468') await page.getByTestId(`pin-key-${digit}`).click();
    expect((await page.getByTestId('pin-key-5').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.getByTestId('pin-key-ok').click();
    await expect(dialog).toHaveCount(0);
    await page.context().close();
  });
});
