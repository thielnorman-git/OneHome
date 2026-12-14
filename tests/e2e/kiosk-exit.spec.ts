import { test, expect, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import {
  createParentShoppingProfile,
  createTestProfilesFixture,
  createTestSettingsFixture,
  hashTestPin,
} from '../helpers/fixtures.js';

/**
 * Kiosk exit on the 15.6" wall display (1920x1080, touch). Profiles are chosen through the real
 * profile gate like on the device; Kiosk mode is restored from sessionStorage like after a reload.
 *
 * Regression: profiles without `canExitKiosk` had no visible way out when no admin profile had a PIN
 * (the hint toast rendered inside the hidden main shell), an admin session was ignored, and the first
 * click on the auto-hidden control bar only revealed it.
 */
const ADMIN_PASSWORD = 'KioskE2E!2026';
const ADMIN_PIN = '9876';
const VIEWPORT = { width: 1920, height: 1080 };

function buildProfiles(options: { adminPin: boolean }) {
  const profiles = createTestProfilesFixture();
  const admin = profiles.profiles.find((p) => p.id === 'profile-admin')!;
  // Admin profile may enter the admin area but is itself locked in Kiosk mode (case 4)
  admin.permissions = { ...admin.permissions, canExitKiosk: false };
  if (options.adminPin) (admin as Record<string, unknown>).pinHash = hashTestPin(ADMIN_PIN);
  // Parent that is allowed to leave Kiosk mode (cases 1 and 5)
  const parent = createParentShoppingProfile();
  profiles.profiles.push({
    ...parent,
    id: 'profile-parent-exit',
    name: 'Peter Eltern',
    initials: 'PE',
    permissions: { ...parent.permissions, canExitKiosk: true },
  } as (typeof profiles.profiles)[number]);
  return profiles;
}

async function startServer(options: { adminPin: boolean }) {
  return startIsolatedServer({
    serveDist: true,
    fixtures: {
      settings: createTestSettingsFixture({ adminPassword: ADMIN_PASSWORD }),
      profiles: buildProfiles(options),
    },
  });
}

async function preparePage(page: Page, pageErrors: string[]) {
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await page.route('**/api/weather**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
  );
}

/** Pick a profile (optionally with PIN) or the admin entry via the profile gate. */
async function chooseViaGate(page: Page, baseUrl: string, who: { name?: RegExp; pin?: string; admin?: boolean }) {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  const gate = page.getByRole('dialog', { name: /Profil auswählen|Select profile/i });
  await expect(gate).toBeVisible({ timeout: 10_000 });
  if (who.admin) {
    await gate.getByRole('button', { name: /Verwaltung|Administration/ }).first().click();
    await page.getByLabel(/Administrator-Passwort|Administrator password/).fill(ADMIN_PASSWORD);
    const unlocked = page.waitForResponse(
      (r) => r.url().endsWith('/api/admin/auth/unlock') && r.request().method() === 'POST',
      { timeout: 10_000 }
    );
    await page.getByRole('button', { name: /Entsperren|Unlock/ }).click();
    // The admin session must exist server-side before the test continues (gate may close earlier)
    expect((await unlocked).status()).toBe(200);
  } else {
    const sessionSaved = page.waitForResponse(
      (r) => r.url().endsWith('/api/session/profile') && r.request().method() === 'POST',
      { timeout: 10_000 }
    );
    await gate.getByRole('button', { name: who.name! }).first().click();
    if (who.pin) {
      const pad = page.getByRole('dialog', { name: who.name! }).first();
      await expect(pad).toBeVisible();
      for (const digit of who.pin) await pad.getByRole('button', { name: digit, exact: true }).click();
    }
    // The profile choice must be persisted server-side before Kiosk mode is entered via reload
    await sessionSaved;
  }
  await expect(gate).toBeHidden({ timeout: 10_000 });
}

/** Enter Kiosk mode the way it persists on the wall display (sessionStorage + reload). */
async function enterKiosk(page: Page, expectedProfileId?: string) {
  await page.evaluate(() => sessionStorage.setItem('oh-kiosk-mode', '1'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(exitButton(page)).toBeAttached({ timeout: 10_000 });
  if (expectedProfileId) {
    // Guard against testing the guest path by accident: the chosen profile must still be active
    await expect
      .poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('oh-session-v2') ?? '{}').profileId))
      .toBe(expectedProfileId);
  }
  // Let the control bar auto-hide (4.5 s) — the wall display is usually idle
  await page.waitForTimeout(5_200);
}

const exitButton = (page: Page) => page.getByRole('button', { name: /Kiosk beenden|Exit Kiosk/ });
const kioskFlag = (page: Page) => page.evaluate(() => sessionStorage.getItem('oh-kiosk-mode'));

/** Tap / click exactly once on the (possibly faded) exit button position. */
async function pressExitOnce(page: Page, input: 'touch' | 'mouse') {
  const box = await exitButton(page).boundingBox();
  expect(box).not.toBeNull();
  const x = box!.x + box!.width / 2;
  const y = box!.y + box!.height / 2;
  if (input === 'touch') await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
}

async function expectKioskLeft(page: Page) {
  await expect.poll(() => kioskFlag(page), { timeout: 5_000 }).toBeNull();
  await expect(exitButton(page)).toHaveCount(0);
  await expect(page.locator('#onehome-main')).toBeVisible();
}

async function expectStillInKiosk(page: Page) {
  await page.waitForTimeout(500);
  expect(await kioskFlag(page)).toBe('1');
  await expect(exitButton(page)).toHaveCount(1);
}

test.describe.serial('Kiosk exit — admin password fallback (no admin PIN)', () => {
  let srv: IsolatedServer;
  test.beforeAll(async () => {
    srv = await startServer({ adminPin: false });
  });
  test.afterAll(async () => {
    await srv?.stop();
  });

  test.use({ viewport: VIEWPORT, hasTouch: true });

  test('K1. profile with canExitKiosk leaves Kiosk with a single tap on the faded control bar', async ({ page }) => {
    const pageErrors: string[] = [];
    await preparePage(page, pageErrors);
    await chooseViaGate(page, srv.baseUrl, { name: /Peter Eltern/, pin: '4321' });
    await enterKiosk(page, 'profile-parent-exit');
    await expect(page.getByTestId('kiosk-network-stat')).toHaveCount(2);

    await pressExitOnce(page, 'touch');
    await expectKioskLeft(page);
    expect(pageErrors).toEqual([]);
  });

  test('K2. child without canExitKiosk: visible hint + admin password dialog, wrong password stays, correct password exits', async ({ page }) => {
    const pageErrors: string[] = [];
    await preparePage(page, pageErrors);
    await chooseViaGate(page, srv.baseUrl, { name: /Lina Kind/, pin: '1234' });
    await enterKiosk(page, 'profile-kid');

    await pressExitOnce(page, 'touch');
    // The hint is actually visible (not rendered inside the hidden main shell)
    const hint = page.locator('[data-kiosk-toast]');
    await expect(hint).toBeVisible();
    await expect(hint).toContainText(/darf den Kiosk-Modus nicht verlassen|cannot exit Kiosk mode/);
    const pwd = page.locator('input[type="password"]:visible').first();
    await expect(pwd).toBeVisible();

    await pwd.fill('wrong-password');
    await page.getByRole('button', { name: /^Admin entsperren$|^Unlock Admin$/ }).click();
    await expect(page.getByText(/Invalid admin password|Invalid password/).first()).toBeVisible();
    await expectStillInKiosk(page);

    await pwd.fill(ADMIN_PASSWORD);
    await page.getByRole('button', { name: /^Admin entsperren$|^Unlock Admin$/ }).click();
    await expectKioskLeft(page);
    expect(pageErrors).toEqual([]);
  });

  test('K4. active admin session may always leave Kiosk (even if its profile lacks canExitKiosk)', async ({ page }) => {
    const pageErrors: string[] = [];
    await preparePage(page, pageErrors);
    await chooseViaGate(page, srv.baseUrl, { admin: true });
    // Admin session keeps the admin profile (canAccessAdmin) active — like the admin standing at the display
    const switched = await page.evaluate(async () => {
      const res = await fetch('/api/session/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId: 'profile-admin' }),
      });
      const body = (await res.json()) as { isAdmin?: boolean };
      sessionStorage.setItem('oh-session-v2', JSON.stringify({ profileId: 'profile-admin', isAdmin: Boolean(body.isAdmin), chosen: true }));
      return body;
    });
    expect(switched.isAdmin).toBe(true);
    await enterKiosk(page, 'profile-admin');

    await pressExitOnce(page, 'touch');
    await expectKioskLeft(page);
    await expect(page.locator('input[type="password"]:visible')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test('K5. mouse: a single click on the faded control bar exits directly', async ({ page }) => {
    const pageErrors: string[] = [];
    await preparePage(page, pageErrors);
    await chooseViaGate(page, srv.baseUrl, { name: /Peter Eltern/, pin: '4321' });
    await enterKiosk(page, 'profile-parent-exit');

    await pressExitOnce(page, 'mouse');
    await expectKioskLeft(page);
    expect(pageErrors).toEqual([]);
  });

  test('K6. guest Kiosk shows no network or energy readings', async ({ page }) => {
    const pageErrors: string[] = [];
    await preparePage(page, pageErrors);
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() =>
      sessionStorage.setItem('oh-session-v2', JSON.stringify({ profileId: '', isAdmin: false, chosen: true }))
    );
    await enterKiosk(page);

    await expect(page.getByTestId('kiosk-network-stat')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });
});

test.describe.serial('Kiosk exit — admin PIN path', () => {
  let srv: IsolatedServer;
  test.beforeAll(async () => {
    srv = await startServer({ adminPin: true });
  });
  test.afterAll(async () => {
    await srv?.stop();
  });

  test.use({ viewport: VIEWPORT, hasTouch: true });

  test('K3. child without canExitKiosk: admin PIN prompt, wrong PIN stays, correct PIN exits as admin profile', async ({ page }) => {
    const pageErrors: string[] = [];
    await preparePage(page, pageErrors);
    await chooseViaGate(page, srv.baseUrl, { name: /Lina Kind/, pin: '1234' });
    await enterKiosk(page, 'profile-kid');

    await pressExitOnce(page, 'touch');
    const pad = page.getByRole('dialog', { name: /Norman Admin/ }).first();
    await expect(pad).toBeVisible();
    for (const digit of '1111') await pad.getByRole('button', { name: digit, exact: true }).click();
    await expectStillInKiosk(page);

    await expect(pad).toBeVisible();
    for (const digit of ADMIN_PIN) await pad.getByRole('button', { name: digit, exact: true }).click();
    await expectKioskLeft(page);
    const session = await page.evaluate(() => JSON.parse(sessionStorage.getItem('oh-session-v2') ?? '{}'));
    expect(session.profileId).toBe('profile-admin');
    expect(pageErrors).toEqual([]);
  });
});
