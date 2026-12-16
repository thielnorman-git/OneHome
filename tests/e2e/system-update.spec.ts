import { test, expect, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';

/**
 * The update dialog reloads only once the update is proven done. A server that still answers means
 * nothing — the old container keeps serving during the build. All update routes are mocked.
 */
const ADMIN_PASSWORD = 'SystemUpdateE2E!2026';
const OLD = 'aaaaaaa';
const NEW = 'bbbbbbb';

test.describe.serial('In-app update dialog (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: ADMIN_PASSWORD }),
        profiles: createTestProfilesFixture(),
      },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  /** Mocks the update routes; `progress` is the server state the dialog sees while polling. */
  async function openUpdateDialog(page: Page, progress: () => object) {
    const json = (body: object) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    await page.route('**/api/weather**', (route) => route.fulfill(json({ ok: true, weather: null })));
    await page.route('**/api/system/update-status', (route) =>
      route.fulfill(
        json({
          ok: true,
          currentCommit: OLD,
          remoteCommit: NEW,
          behindCount: 1,
          updateAvailable: true,
          executionMode: 'host_trigger',
          hostWatcherReady: true,
        })
      )
    );
    await page.route('**/api/system/update', (route) =>
      route.fulfill(json({ ok: true, mode: 'host_trigger', status: 'started', started: true }))
    );
    await page.route('**/api/system/update-progress', (route) => route.fulfill(json(progress())));

    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    const gate = page.getByRole('dialog', { name: /Profil auswählen|Select profile/i });
    await expect(gate).toBeVisible({ timeout: 10_000 });
    await gate.getByRole('button', { name: /Norman Admin/ }).first().click();
    await expect(gate).toBeHidden({ timeout: 10_000 });
    const toolbarTrigger = page.getByTestId('shell-toolbar-trigger');
    if (await toolbarTrigger.isVisible().catch(() => false)) {
      await toolbarTrigger.click();
      await page.getByTestId('toolbar-drawer-settings').click();
    } else {
      await page.locator('button[title*="Einstellungen"], button[title*="Settings"]').first().click();
    }
    await page.locator('input[type="password"]:visible').first().fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: /entsperren|unlock/i }).first().click();
    await expect(page.locator('input[type="password"]:visible')).toHaveCount(0);

    await page.locator('button[title*="GitHub"]:visible').first().click();
    const dialog = page.getByRole('dialog', { name: 'OneHome' });
    await expect(dialog).toBeVisible();
    // Survives polling, lost on a page reload
    await page.evaluate(() => Object.assign(window, { notReloaded: true }));
    return dialog;
  }

  const notReloaded = (page: Page) => page.evaluate(() => 'notReloaded' in window);

  test('19. keeps waiting while the old build answers and reloads once the new commit runs', async ({ page }) => {
    let commit = OLD;
    let polls = 0;
    const dialog = await openUpdateDialog(page, () => {
      polls += 1;
      return { ok: true, commit, updateRunning: true };
    });
    await dialog.getByRole('button', { name: /System jetzt aktualisieren|Update System Now/ }).click();
    await expect(dialog.getByText(/Update läuft|Update running/)).toBeVisible();

    await expect.poll(() => polls, { timeout: 20_000 }).toBeGreaterThanOrEqual(4);
    expect(await notReloaded(page)).toBe(true);

    commit = NEW;
    await expect.poll(() => notReloaded(page).catch(() => true), { timeout: 15_000 }).toBe(false);
  });

  test('20. reports a failed update with the log tail instead of reloading', async ({ page }) => {
    let result: object | undefined;
    const dialog = await openUpdateDialog(page, () => ({ ok: true, commit: OLD, lastUpdateResult: result }));
    await dialog.getByRole('button', { name: /System jetzt aktualisieren|Update System Now/ }).click();
    await expect(dialog.getByText(/Update läuft|Update running/)).toBeVisible();

    result = {
      ok: false,
      finishedAt: '2026-01-01T10:00:00Z',
      message: 'Update fehlgeschlagen (Exit-Code 1).',
      logTail: 'npm ERR! boom',
    };
    await expect(dialog.getByText(/Update fehlgeschlagen\. OneHome|Update failed\. OneHome/)).toBeVisible({
      timeout: 10_000,
    });
    await expect(dialog.getByText('npm ERR! boom')).toBeVisible();
    expect(await notReloaded(page)).toBe(true);
  });
});
