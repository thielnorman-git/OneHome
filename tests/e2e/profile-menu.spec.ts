import { test, expect, type Browser, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createFeedbackProfiles } from '../helpers/feedbackFixtures.js';

// 1x1 transparent PNG
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
);

test.describe.serial('Profilmenü am Profilfoto und Kinderprofile verwalten (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: 'ProfileMenu!2026' }),
        profiles: createFeedbackProfiles(),
      },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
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

  test('a child gets the menu without "Kinderprofile verwalten"; no photo dialog opens', async ({ browser }) => {
    const page = await signIn(browser, 'Lina Kind', '1234');
    let chooser = false;
    page.on('filechooser', () => (chooser = true));

    await page.getByTestId('shell-active-profile-pill').click();
    const menu = page.getByTestId('profile-menu');
    await expect(menu).toBeVisible();
    await expect(page.getByTestId('profile-menu-my-profile')).toBeVisible();
    await expect(page.getByTestId('profile-menu-children')).toHaveCount(0);
    for (const id of ['profile-menu-my-profile', 'profile-menu-switch', 'profile-menu-sign-out']) {
      const box = (await page.getByTestId(id).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
    }
    expect(chooser).toBe(false);

    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    await page.getByTestId('shell-active-profile-pill').click();
    await page.getByTestId('profile-menu-my-profile').click();
    await expect(page.locator('[data-profile-media]')).toBeVisible();
    await page.context().close();
  });

  test('a parent opens "Kinderprofile verwalten" with children only and the room assignment', async ({ browser }) => {
    const page = await signIn(browser, 'Paula Eltern', '4321');
    await page.getByTestId('shell-active-profile-pill').click();
    await expect(page.getByTestId('profile-menu-children')).toBeVisible();
    await page.getByTestId('profile-menu-children').click();
    // Even signed in as a parent, opening the child management asks for the own PIN again
    const stepUp = page.getByTestId('step-up-dialog');
    await expect(stepUp).toBeVisible();
    await expect(page.getByTestId('child-profiles-view')).toHaveCount(0);
    for (const digit of '4321') await stepUp.getByTestId(`pin-key-${digit}`).click();

    const view = page.getByTestId('child-profiles-view');
    await expect(view).toBeVisible();
    await expect(view.getByRole('heading', { name: 'Kinderprofile verwalten' })).toBeVisible();
    // Only children, no admin/parent cards
    await expect(view.getByRole('heading', { name: 'Lina Kind' })).toBeVisible();
    await expect(view.getByRole('heading', { name: 'Paula Eltern' })).toHaveCount(0);
    // The editor fixes the role to child
    await view.getByRole('button', { name: 'Profil bearbeiten' }).first().click();
    await expect(page.getByTestId('child-role-fixed')).toBeVisible();
    // Strict subset: Paula has no camera right, so the camera options do not show up at all
    await page.getByRole('button', { name: /Berechtigungsmatrix/ }).click();
    const editor = page.getByRole('dialog');
    await expect(editor.getByText('Kameras anzeigen')).toHaveCount(0);
    await expect(editor.getByText(/^Kameras$/)).toHaveCount(0);
    await expect(editor.getByText('Web-Dienste anzeigen')).toHaveCount(0);
    await expect(editor.getByText('Admin-Bereich öffnen')).toHaveCount(0);
    await expect(editor.getByText('Kalender anzeigen')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.context().close();
  });

  test('"Mein Profil" no longer lets a parent assign rooms', async ({ browser }) => {
    const parent = await signIn(browser, 'Paula Eltern', '4321');
    await parent.getByTestId('shell-active-profile-pill').click();
    await parent.getByTestId('profile-menu-my-profile').click();
    await expect(parent.locator('[data-profile-media]')).toBeVisible();
    await expect(parent.getByTestId('profile-rooms-card')).toHaveCount(0);
    await parent.context().close();
  });

  test('sign out ends only the profile session and the profile photo upload accepts images', async ({ browser }) => {
    const page = await signIn(browser, 'Lina Kind', '1234');
    await page.getByTestId('shell-active-profile-pill').click();
    await page.getByTestId('profile-menu-my-profile').click();

    // iOS: image/* (HEIC too), no fixed capture, input reset after choosing
    const inputs = page.locator('[data-profile-media] input[type="file"]');
    await expect(inputs).toHaveCount(2);
    for (let i = 0; i < 2; i++) {
      const accept = (await inputs.nth(i).getAttribute('accept')) ?? '';
      expect(accept).toContain('image/*');
      expect(accept).toContain('image/heic');
      expect(await inputs.nth(i).getAttribute('capture')).toBeNull();
    }

    // A real PNG goes through, the input is empty again afterwards
    await inputs.nth(0).setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: TINY_PNG });
    await expect(page.getByRole('button', { name: 'Profilbild entfernen' })).toBeVisible();
    expect(await inputs.nth(0).inputValue()).toBe('');

    // An undecodable HEIC says so instead of failing silently
    await inputs.nth(1).setInputFiles({ name: 'IMG_0001.HEIC', mimeType: 'image/heic', buffer: Buffer.from('not an image') });
    await expect(page.getByText(/HEIC\/HEIF konnte in diesem Browser nicht umgewandelt werden/)).toBeVisible();

    await page.getByTestId('shell-active-profile-pill').click();
    await page.getByTestId('profile-menu-sign-out').click();
    // Signed out: the header no longer names the child; the shell stays usable as guest
    await expect(page.getByTestId('shell-active-profile-pill')).not.toContainText('Lina Kind');
    await page.context().close();
  });
});
