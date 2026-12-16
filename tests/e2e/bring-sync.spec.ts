import { test, expect, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import { readStored } from '../helpers/storeReader.js';
import {
  createMockBringSettings,
  createParentShoppingProfile,
  MOCK_BRING_LIST_UUID,
  MOCK_BRING_SECOND_LIST_NAME,
  MOCK_BRING_SECOND_LIST_UUID,
  startMockBringServer,
  type MockBringServer,
} from '../helpers/mockBringServer.js';

/**
 * P1 regression (UI): a non-admin profile with `canEditShopping` must see the Bring! sync
 * controls and the synced list — not the Bring! sign-in prompt — when Bring! is configured
 * by an admin. Uses an isolated server + local Bring! mock; never the real Bring! API.
 *
 * #11: a member that can see shopping & pantry gets no direct write access; catalog tiles only suggest.
 */
test.describe.serial('Bring! sync & shopping permissions for non-admin profiles (E2E)', () => {
  let srv: IsolatedServer;
  let bring: MockBringServer;
  const INITIAL_REFRESH = 'mock-refresh-initial-e2e';

  test.beforeAll(async () => {
    bring = await startMockBringServer({
      initialRefreshToken: INITIAL_REFRESH,
      purchase: [{ name: 'Hafermilch', specification: '2 L' }],
    });
    const profiles = createTestProfilesFixture();
    // "Lina Kind" may SEE shopping & pantry (the real-world case), but has no edit rights
    const kid = profiles.profiles.find((p) => p.id === 'profile-kid')!;
    kid.visibleModules = { ...kid.visibleModules, shopping: true, inventory: true };
    profiles.profiles.push(createParentShoppingProfile() as (typeof profiles.profiles)[number]);
    srv = await startIsolatedServer({
      serveDist: true,
      env: { ONEHOME_BRING_API_BASE: bring.baseUrl },
      fixtures: {
        settings: {
          ...createTestSettingsFixture({ adminPassword: 'OneHomeE2E!2026' }),
          bring: createMockBringSettings(INITIAL_REFRESH),
        },
        profiles,
      },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
    await bring?.stop();
  });

  /** Selects a profile via the session API (same flow as the profile gate) and opens "Vorräte & Einkauf". */
  async function openShoppingAs(page: Page, profileId: string, profileName: RegExp, pin?: string) {
    await page.route('**/api/weather**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, weather: null }),
      })
    );

    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    const sess = await page.evaluate(async ({ id, profilePin }) => {
      const res = await fetch('/api/session/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId: id, pin: profilePin }),
      });
      return res.status;
    }, { id: profileId, profilePin: pin });
    expect(sess).toBe(200);
    await page.reload({ waitUntil: 'domcontentloaded' });

    // If the profile gate still shows, pick the profile explicitly
    const gateDialog = page.getByRole('dialog').first();
    const gateVisible = await gateDialog
      .waitFor({ state: 'visible', timeout: 5_000 })
      .then(() => true)
      .catch(() => false);
    if (gateVisible) {
      await gateDialog.getByRole('button', { name: profileName }).first().click();
      if (pin) {
        const pinPad = page.getByRole('dialog', { name: profileName }).first();
        await expect(pinPad).toBeVisible({ timeout: 5_000 });
        for (const digit of pin) {
          await pinPad.getByRole('button', { name: digit, exact: true }).click();
        }
      }
      await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 5_000 });
    }

    const shoppingTab = page.getByRole('tab', { name: /Vorräte & Einkauf|Pantry & Shopping/i }).first();
    await expect(shoppingTab).toBeVisible();
    await shoppingTab.click();
  }

  test('10. Bring! — non-admin profile sees sync controls and the synced Bring! list', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await openShoppingAs(page, 'profile-parent', /Paula Eltern/i, '4321');

    // Sync controls are visible, sign-in prompt is not (this was the P1 bug)
    await expect(page.getByRole('button', { name: /^Laden$|^Pull$/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Mit Bring! anmelden|Sign in to Bring!/ })).toHaveCount(0);
    // Account management (connect / lists / disconnect) is admin-only server-side -> not offered here
    await expect(page.getByRole('button', { name: /Konto & Liste|^Account$/ })).toHaveCount(0);

    // The automatic sync pulled the open Bring! item into the visible list
    await expect(page.getByText('Hafermilch').first()).toBeVisible({ timeout: 10_000 });

    // Secrets never reach this non-admin browser session
    const settingsBody = await page.evaluate(async () => (await fetch('/api/settings')).text());
    expect(settingsBody).not.toContain('mock-access');
    expect(settingsBody).not.toContain('mock-refresh');

    expect(pageErrors).toEqual([]);
  });

  test('11. Permissions — a child gets a read-only shopping list & pantry, catalog tiles only suggest', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    const hubWrites: string[] = [];
    page.on('request', (req) => {
      if (req.method() !== 'GET' && /\/api\/(hub|inventory|catalog|bring)/.test(req.url())) {
        hubWrites.push(`${req.method()} ${req.url()}`);
      }
    });

    await openShoppingAs(page, 'profile-kid', /Lina Kind/i, '1234');

    // The list (synced by Paula in #10) is readable
    const item = page.getByText('Hafermilch').first();
    await expect(item).toBeVisible({ timeout: 10_000 });

    // No editing controls at all
    await expect(page.locator('input[type="checkbox"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Alle auswählen|Select all/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Laden$|^Pull$/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Konto & Liste|^Account$/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Mit Bring! anmelden|Sign in to Bring!/ })).toHaveCount(0);

    // Catalog tiles are suggestion buttons, not direct adds (tapping is covered by #24)
    const tiles = page.locator('[data-catalog-tile]');
    await expect(tiles.first()).toBeVisible({ timeout: 5_000 });
    await expect(tiles.first().locator('button').first()).toHaveAccessibleName(/vorschlagen$/);

    // Clicking a list entry does not toggle it (button disabled, no write request)
    const rowButton = page.locator('[data-shopping-item]').first();
    await expect(rowButton).toBeDisabled();
    await item.click({ force: true });

    const hub = await page.evaluate(async () => (await fetch('/api/hub')).json());
    const hafer = (hub.shoppingList as Array<{ name: string; checked?: boolean }>).find((i) =>
      /Hafermilch/i.test(i.name)
    );
    expect(hafer?.checked).toBeFalsy();

    // Pantry: read-only, no add / import buttons
    await page.getByRole('tab', { name: /Warenbestand|Pantry \/ Stock/ }).first().click();
    await expect(page.getByRole('tab', { name: /Warenbestand|Pantry \/ Stock/ }).first()).toHaveAttribute(
      'aria-selected',
      'true'
    );
    await expect(page.locator('[data-inventory-add]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Küchen-Basics importieren|Import Kitchen Basics/ })).toHaveCount(0);

    expect(hubWrites).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('18. Admin settings — Bring! lists load automatically, selection is saved, errors are shown', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    await page.route('**/api/weather**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
    );
    const storedBring = async () =>
      readStored<{ bring: Record<string, string> }>(srv.dataDir, 'settings.json').bring;

    /** Signs in through the profile gate if it shows, then opens Admin > Settings > Media. */
    const openBringSettings = async () => {
      const gate = page.getByRole('dialog', { name: /Profil auswählen|Select profile/i });
      const trigger = page.getByTestId('shell-toolbar-trigger');
      await expect(gate.or(trigger).first()).toBeVisible({ timeout: 10_000 });
      if (await gate.isVisible()) {
        await gate.getByRole('button', { name: /Verwaltung|Administration/ }).click();
        const unlockDialog = page.getByRole('dialog').first();
        await unlockDialog.getByLabel(/Administrator-Passwort|Administrator password/).fill('OneHomeE2E!2026');
        await unlockDialog.getByRole('button', { name: /Entsperren|Unlock/ }).click();
        await expect(page.getByRole('dialog')).toHaveCount(0);
      }
      // Nach Admin-Unlock über das Gate ist das AdminCenter bereits aktiv; sonst über das Rechts-Drawer öffnen
      const settingsBtn = page.getByRole('button', { name: /^(Einstellungen|Settings)/ }).first();
      if (!(await settingsBtn.isVisible())) {
        await trigger.click();
        await page.getByTestId('toolbar-drawer-settings').click();
      } else {
        await settingsBtn.click();
      }
      await page.getByRole('button', { name: /Medien|Media/ }).first().click();
    };

    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await openBringSettings();

    // Loaded without any click, with the configured list preselected
    const select = page.getByRole('combobox', { name: 'Bring! list' });
    await expect(select).toHaveValue(MOCK_BRING_LIST_UUID);

    // A failing selection is visible and changes nothing
    bring.state.failListsFetch = true;
    await select.selectOption(MOCK_BRING_SECOND_LIST_UUID);
    await expect(page.getByRole('alert').filter({ hasText: 'HTTP 500' })).toBeVisible();
    await expect(select).toHaveValue(MOCK_BRING_LIST_UUID);
    bring.state.failListsFetch = false;

    await select.selectOption(MOCK_BRING_SECOND_LIST_UUID);
    await expect(page.getByRole('status').filter({ hasText: MOCK_BRING_SECOND_LIST_NAME })).toBeVisible();
    expect((await storedBring()).listUuid).toBe(MOCK_BRING_SECOND_LIST_UUID);

    // A failing automatic load is visible too; afterwards the saved list is preselected
    bring.state.failListsFetch = true;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await openBringSettings();
    await expect(page.getByRole('alert').filter({ hasText: 'HTTP 500' })).toBeVisible();
    bring.state.failListsFetch = false;
    await page.getByRole('button', { name: 'Load Bring! Lists' }).click();
    await expect(select).toHaveValue(MOCK_BRING_SECOND_LIST_UUID);

    // The account modal in "Pantry & Shopping" reports a failed load as well
    bring.state.failListsFetch = true;
    await page.getByRole('tab', { name: /Vorräte & Einkauf|Pantry & Shopping/i }).first().click();
    await page.getByRole('button', { name: /Konto & Liste|^Account$/ }).first().click();
    await expect(page.getByText(/HTTP 500/).first()).toBeVisible();
    bring.state.failListsFetch = false;

    expect(pageErrors).toEqual([]);
  });
});
