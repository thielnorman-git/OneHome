import { expect, test } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';

const PASSWORD = 'Radio-Test-2026!';
const APP = 'https://onehome.test';
const STATION = 'radio.test/live.wav';

/** Without this Chromium upgrades http audio on https pages itself, so the fallback could not be seen. */
test.use({
  launchOptions: {
    args: ['--disable-features=AutoupgradeMixedContent', '--autoplay-policy=no-user-gesture-required'],
  },
});

/** Ten seconds of silence, 8 kHz mono. */
function silentWav(): Buffer {
  const samples = 80_000;
  const wav = Buffer.alloc(44 + samples, 128);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + samples, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(8000, 28);
  wav.writeUInt16LE(1, 32);
  wav.writeUInt16LE(8, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples, 40);
  return wav;
}

test.describe('Radio on an https page', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: PASSWORD }),
        profiles: createTestProfilesFixture(),
        hub: {
          mediaPresets: [{ id: 'radio-http', kind: 'radio', title: 'Nur HTTP FM', url: `http://${STATION}` }],
        },
      },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  test('a station without https still plays: one try with https, then the stored address', async ({ page }) => {
    const tried: string[] = [];
    // The app is served under an https origin so that the page counts as secure
    await page.route(`${APP}/**`, async (route) => {
      if (route.request().url().includes('/api/events')) return route.abort();
      const response = await route.fetch({ url: route.request().url().replace(APP, srv.baseUrl) });
      await route.fulfill({ response });
    });
    await page.route(`https://${STATION}`, (route) => {
      tried.push('https');
      return route.abort();
    });
    await page.route(`http://${STATION}`, (route) => {
      tried.push('http');
      return route.fulfill({ contentType: 'audio/wav', body: silentWav() });
    });

    await page.goto(APP);
    const gate = page.getByRole('dialog', { name: /Profil auswählen|Choose profile/ });
    await gate.getByRole('button', { name: /Verwaltung/ }).first().click();
    await page.getByLabel(/Administrator-Passwort|Administrator password/).fill(PASSWORD);
    await page.getByRole('button', { name: /Entsperren|Unlock/ }).click();
    await expect(gate).toBeHidden();
    await page.getByTestId('shell-nav-media').click();
    await page.getByRole('button', { name: /Nur HTTP FM/ }).first().click();

    const audio = page.locator('audio').first();
    await expect
      .poll(() => audio.evaluate((el: HTMLAudioElement) => !el.paused && el.currentTime > 0), { timeout: 15_000 })
      .toBe(true);
    expect(await audio.getAttribute('src')).toBe(`http://${STATION}`);
    expect(tried[0]).toBe('https');
    expect(tried).toContain('http');
  });
});
