import { test, expect, type Browser, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createParentShoppingProfile, createTestProfilesFixture, createTestSettingsFixture, hashTestPin } from '../helpers/fixtures.js';

const ADMIN_PASSWORD = 'PinE2E!2026';

/** Real browser: a PIN set in the profile editor / in "Mein Profil" survives a reload and works for the login. */
test.describe.serial('PIN setzen (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    const profiles = createTestProfilesFixture();
    const pinless = { ...createParentShoppingProfile(), id: 'profile-pinless', name: 'Pia Ohnepin', displayName: 'Pia Ohnepin', initials: 'PO', pinHash: undefined };
    const withPin = { ...createParentShoppingProfile(), id: 'profile-pin', name: 'Paul Mitpin', displayName: 'Paul Mitpin', initials: 'PM', pinHash: hashTestPin('1111') };
    const waiting = { ...createParentShoppingProfile(), id: 'profile-waiting', name: 'Willi Wartet', displayName: 'Willi Wartet', initials: 'WW', pinHash: undefined };
    const kidBase = profiles.profiles.find((p) => p.id === 'profile-kid') as Record<string, unknown>;
    const kim = { ...kidBase, id: 'profile-kim', name: 'Kim Kind', displayName: 'Kim Kind', initials: 'KK', pinHash: undefined };
    profiles.profiles.push(pinless as never, withPin as never, waiting as never, kim as never);
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: { settings: createTestSettingsFixture({ adminPassword: ADMIN_PASSWORD }), profiles },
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

  async function hasPin(page: Page, id: string): Promise<boolean> {
    return page.evaluate(async (profileId) => {
      const res = await fetch('/api/profiles');
      const data = (await res.json()) as { profiles: Array<{ id: string; hasPin?: boolean }> };
      return Boolean(data.profiles.find((p) => p.id === profileId)?.hasPin);
    }, id);
  }

  test('admin sets the first PIN of a profile in the editor, it survives a reload and logs in', async ({ browser }) => {
    const page = await open(browser);
    const gate = page.getByRole('dialog', { name: /Profil auswählen/ });
    await gate.getByRole('button', { name: /Verwaltung/ }).first().click();
    await page.getByLabel(/Administrator-Passwort/).fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: /Entsperren/ }).click();
    await expect(gate).toBeHidden();

    const heading = page.getByRole('heading', { name: 'Pia Ohnepin' });
    await expect(heading).toBeVisible();
    await expect(page.getByTestId('pinless-note-profile-pinless')).toBeVisible();
    await heading.locator('xpath=ancestor::*[.//button[@aria-label="Profil bearbeiten"]][1]').getByRole('button', { name: 'Profil bearbeiten' }).click();
    const editor = page.getByRole('dialog');
    await editor.getByRole('button', { name: '4-stelligen PIN festlegen' }).click();
    await editor.locator('input[type="password"]').fill('4242');
    await editor.getByRole('button', { name: 'Profil speichern' }).click();
    await expect(editor).toBeHidden({ timeout: 10_000 });

    await page.reload({ waitUntil: 'domcontentloaded' });
    expect(await hasPin(page, 'profile-pinless')).toBe(true);
    await page.context().close();

    const login = await open(browser);
    await login.getByRole('dialog').getByRole('button', { name: /Pia Ohnepin/ }).click();
    const pad = login.getByRole('dialog', { name: /Pia Ohnepin/ });
    for (const digit of '4242') await pad.getByRole('button', { name: digit, exact: true }).click();
    await expect(login.getByRole('dialog')).toHaveCount(0);
    await expect(login.getByTestId('shell-header')).toContainText('Pia Ohnepin');
    await login.context().close();
  });

  async function openMyProfile(page: Page, name: string) {
    await expect(page.getByTestId('shell-header')).toContainText(name);
    await page.getByTestId('shell-active-profile-pill').click();
    await expect(page.getByTestId('profile-menu')).toBeVisible();
    await page.getByTestId('profile-menu-my-profile').click();
    await expect(page.getByTestId('own-pin-card')).toBeVisible();
  }

  test('a child without PIN sets its own first PIN in "Mein Profil": reload, hasPin, login with it', async ({ browser }) => {
    const page = await open(browser);
    await page.getByRole('dialog').getByRole('button', { name: /Kim Kind/ }).click();
    await openMyProfile(page, 'Kim Kind');
    const card = page.getByTestId('own-pin-card');
    await expect(card.getByTestId('own-pin-note')).toHaveCount(0);
    await expect(card.getByTestId('own-pin-current')).toHaveCount(0);
    for (const id of ['own-pin-new', 'own-pin-repeat', 'own-pin-save']) {
      expect((await card.getByTestId(id).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }

    await card.getByTestId('own-pin-new').fill('2468');
    await card.getByTestId('own-pin-repeat').fill('2469');
    await card.getByTestId('own-pin-save').click();
    await expect(card.getByTestId('own-pin-error')).toContainText('stimmen nicht überein');
    expect(await hasPin(page, 'profile-kim')).toBe(false);

    await card.getByTestId('own-pin-repeat').fill('2468');
    await card.getByTestId('own-pin-save').click();
    await expect(card.getByTestId('own-pin-message')).toContainText('PIN festgelegt');

    await page.reload({ waitUntil: 'domcontentloaded' });
    expect(await hasPin(page, 'profile-kim')).toBe(true);
    await page.context().close();

    const login = await open(browser);
    await login.getByRole('dialog').getByRole('button', { name: /Kim Kind/ }).click();
    const pad = login.getByRole('dialog', { name: /Kim Kind/ });
    for (const digit of '2468') await pad.getByRole('button', { name: digit, exact: true }).click();
    await expect(login.getByRole('dialog')).toHaveCount(0);
    await expect(login.getByTestId('shell-header')).toContainText('Kim Kind');
    await login.context().close();
  });

  test('a parent without PIN gets only the hint: the first PIN is set in the admin center', async ({ browser }) => {
    const page = await open(browser);
    await page.getByRole('dialog').getByRole('button', { name: /Willi Wartet/ }).click();
    await openMyProfile(page, 'Willi Wartet');
    const card = page.getByTestId('own-pin-card');
    await expect(card.getByTestId('own-pin-note')).toHaveText('Die erste PIN für dieses Profil wird im Admincenter vergeben.');
    await expect(card.getByTestId('own-pin-new')).toHaveCount(0);
    await expect(card.getByTestId('own-pin-save')).toHaveCount(0);
    await page.context().close();
  });

  test('a profile with PIN needs the current PIN to change it', async ({ browser }) => {
    const page = await open(browser);
    await page.getByRole('dialog').getByRole('button', { name: /Paul Mitpin/ }).click();
    const pad = page.getByRole('dialog', { name: /Paul Mitpin/ });
    for (const digit of '1111') await pad.getByRole('button', { name: digit, exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await openMyProfile(page, 'Paul Mitpin');
    const card = page.getByTestId('own-pin-card');
    await expect(card.getByTestId('own-pin-note')).toHaveCount(0);

    // Without the current PIN the form does not even send
    await card.getByTestId('own-pin-new').fill('9999');
    await card.getByTestId('own-pin-repeat').fill('9999');
    await card.getByTestId('own-pin-save').click();
    await expect(card.getByTestId('own-pin-error')).toContainText('bisherige PIN');
    // A wrong current PIN is refused by the server
    await card.getByTestId('own-pin-current').fill('0000');
    await card.getByTestId('own-pin-save').click();
    await expect(card.getByTestId('own-pin-error')).toContainText('falsch');

    await card.getByTestId('own-pin-current').fill('1111');
    await card.getByTestId('own-pin-save').click();
    await expect(card.getByTestId('own-pin-message')).toContainText('PIN geändert');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.context().close();

    const login = await open(browser);
    await login.getByRole('dialog').getByRole('button', { name: /Paul Mitpin/ }).click();
    const pad2 = login.getByRole('dialog', { name: /Paul Mitpin/ });
    for (const digit of '9999') await pad2.getByRole('button', { name: digit, exact: true }).click();
    await expect(login.getByRole('dialog')).toHaveCount(0);
    await expect(login.getByTestId('shell-header')).toContainText('Paul Mitpin');
    await login.context().close();
  });
});
