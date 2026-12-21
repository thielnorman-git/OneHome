import { test, expect } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';

/**
 * /mic-probe.html is the pre-test for the wake word: it only measures the microphone of the device
 * (level, pauses, track events). Chromium gets a fake microphone, so this checks the page itself, not the wall display.
 */
test.use({
  permissions: ['microphone'],
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

test.describe('Microphone probe page (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: { settings: createTestSettingsFixture({ adminPassword: 'MicProbe!2026' }) },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  test('is served without a session and measures a running microphone', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const res = await page.goto(`${srv.baseUrl}/mic-probe.html`);
    expect(res?.status()).toBe(200);
    await expect(page.locator('h1')).toContainText('Mikrofon-Messung');

    await page.locator('#start').click();
    await expect(page.locator('#status')).toContainText('Mikrofon läuft');
    await expect(page.locator('#quiet')).toBeEnabled();

    await expect(page.locator('#report')).toContainText(/Gesamt: Median -?\d/, { timeout: 8000 });
    const report = await page.locator('#report').innerText();
    expect(report).toContain('Aufnahme:');
    expect(report).toContain('Zustand AudioContext: running');
    // The fake device beeps, so the level is not digital silence for the whole run
    expect(report).not.toContain('Nur digitale Stille');

    await page.locator('#stop').click();
    await expect(page.locator('#status')).toHaveText('Beendet.');
    expect(errors).toEqual([]);
  });

  test('says so when the microphone is refused', async ({ browser }) => {
    const context = await browser.newContext({ permissions: [] });
    const page = await context.newPage();
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
    });
    await page.goto(`${srv.baseUrl}/mic-probe.html`);
    await page.locator('#start').click();
    await expect(page.locator('#status')).toContainText('NotAllowedError');
    await expect(page.locator('#start')).toBeEnabled();
    await expect(page.locator('#report')).toContainText('Mikrofon wurde nicht gestartet oder verweigert');
    await context.close();
  });
});
