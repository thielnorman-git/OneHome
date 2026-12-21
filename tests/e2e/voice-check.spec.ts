import { test, expect } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';

/** /voice-check.html measures speech input and output of a device; here only that the page works and reports errors. */
test.describe('Voice check page (E2E)', () => {
  let srv: IsolatedServer;
  test.beforeAll(async () => {
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: { settings: createTestSettingsFixture({ adminPassword: 'VoiceCheck!2026' }) },
    });
  });
  test.afterAll(async () => {
    await srv?.stop();
  });

  test('is served without a session and reports what the browser offers and what fails', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      class Rec {
        lang = '';
        interimResults = false;
        maxAlternatives = 1;
        onstart: any = null;
        onerror: any = null;
        onend: any = null;
        start() {
          setTimeout(() => this.onstart?.(), 10);
          setTimeout(() => {
            this.onerror?.({ error: 'not-allowed', message: '' });
            this.onend?.();
          }, 40);
        }
      }
      Object.defineProperty(window, 'SpeechRecognition', { configurable: true, value: Rec });
    });
    const res = await page.goto(`${srv.baseUrl}/voice-check.html`);
    expect(res?.status()).toBe(200);
    await expect(page.locator('#report')).toContainText('Spracherkennung: SpeechRecognition');
    await page.locator('#listen').click();
    await expect(page.locator('#report')).toContainText('Fehler not-allowed');
    await expect(page.locator('#report')).toContainText('beendet (ohne Ergebnis)');
    expect(errors).toEqual([]);
  });
});
