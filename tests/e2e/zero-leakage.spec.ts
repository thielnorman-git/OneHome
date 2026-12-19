import { test, expect, type Browser, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import {
  createParentShoppingProfile,
  createTestProfilesFixture,
  createTestSettingsFixture,
  hashTestPin,
} from '../helpers/fixtures.js';
import { createTestCameraSettings } from '../helpers/mediaFixtures.js';

/** Words of modules a profile does not hold must not show up anywhere it can look. */
const LEAK = /kamera|smart[\s-]?home|web-dienste|sicherheit(?!srelevant)/i;

/** Visible text plus every accessible/tooltip attribute of the page. */
async function pageText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const attrs = Array.from(document.querySelectorAll('[aria-label],[title],[placeholder],[alt]')).flatMap((el) =>
      ['aria-label', 'title', 'placeholder', 'alt'].map((a) => el.getAttribute(a) ?? '')
    );
    return [document.body.innerText, ...attrs].join('\n');
  });
}

test.describe.serial('Zero leakage: no hint at modules a profile does not hold (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    const profiles = createTestProfilesFixture();
    const parent = (id: string, name: string, pin: string | undefined) => {
      const p = { ...createParentShoppingProfile(), id, name, displayName: name, initials: name.slice(0, 2).toUpperCase(), pinHash: pin ? hashTestPin(pin) : undefined };
      Object.assign(p.permissions, {
        canManageSmartHome: false,
        canViewCameras: false,
        canViewServices: false,
        canManageMembers: true,
      });
      return p;
    };
    const rich = parent('profile-rich', 'Rita Eltern', '1111');
    Object.assign(rich.permissions, { canManageSmartHome: true, canViewCameras: true });
    profiles.profiles.push(
      parent('profile-poor', 'Paul Eltern', '2222') as never,
      parent('profile-open', 'Pit Offen', undefined) as never,
      rich as never
    );
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings: { ...createTestSettingsFixture({ adminPassword: 'LeakE2E!2026' }), cameras: createTestCameraSettings() },
        profiles,
      },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  async function signIn(browser: Browser, name: string, pin?: string): Promise<Page> {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.route('**/api/weather**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
    );
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('dialog').getByRole('button', { name: new RegExp(name) }).click();
    if (pin) {
      const pad = page.getByRole('dialog', { name: new RegExp(name) });
      for (const digit of pin) await pad.getByRole('button', { name: digit, exact: true }).click();
    }
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByTestId('shell-header')).toContainText(name);
    return page;
  }

  async function expectClean(page: Page, where: string) {
    const text = await pageText(page);
    const hit = text.split('\n').filter((line) => LEAK.test(line));
    expect(hit, `${where} mentions a module the profile does not hold`).toEqual([]);
  }

  async function openFromMenu(page: Page, item: 'profile-menu-my-profile' | 'profile-menu-children', pin?: string) {
    await page.getByTestId('shell-active-profile-pill').click();
    const menu = page.getByTestId('profile-menu');
    await expect(menu).toBeVisible();
    await expectClean(page, 'profile menu');
    await page.getByTestId(item).click();
    if (item === 'profile-menu-children') {
      // "Kinderprofile verwalten" asks for the own PIN again; the confirmation dialog must not leak either
      const stepUp = page.getByTestId('step-up-dialog');
      await expect(stepUp).toBeVisible();
      await expectClean(page, 'step-up dialog');
      for (const digit of pin ?? '') await stepUp.getByTestId(`pin-key-${digit}`).click();
    }
  }

  test('parent without camera and smart home right: overview, menu, Mein Profil, child profiles and editor', async ({ browser }) => {
    const page = await signIn(browser, 'Paul Eltern', '2222');
    await expectClean(page, 'overview');

    await openFromMenu(page, 'profile-menu-my-profile');
    await expect(page.getByTestId('own-pin-card')).toBeVisible();
    await expectClean(page, 'Mein Profil');

    await openFromMenu(page, 'profile-menu-children', '2222');
    await expect(page.getByRole('heading', { name: /Kinderprofile verwalten/ })).toBeVisible();
    await expectClean(page, 'Kinderprofile verwalten');
    await expect(page.getByTestId('profile-rooms-card')).toHaveCount(0);

    await page.getByRole('button', { name: 'Profil bearbeiten' }).first().click();
    const editor = page.getByRole('dialog');
    for (const tab of [/Profil, Rolle & PIN/, /Berechtigungsmatrix/, /Zuweisungen/]) {
      await editor.getByRole('button', { name: tab }).click();
      await expectClean(page, `editor tab ${tab}`);
    }
    await page.context().close();
  });

  test('control: a profile that holds the modules does see their names (the check can fail)', async ({ browser }) => {
    const page = await signIn(browser, 'Rita Eltern', '1111');
    expect(await pageText(page)).toMatch(LEAK);
    await page.context().close();
  });

  test('profile without PIN: overview, menu and Mein Profil', async ({ browser }) => {
    const page = await signIn(browser, 'Pit Offen');
    await expectClean(page, 'overview');
    await openFromMenu(page, 'profile-menu-my-profile');
    await expect(page.getByTestId('own-pin-note')).toContainText('wird im Admincenter vergeben');
    await expectClean(page, 'Mein Profil');
    await page.context().close();
  });
});
