/**
 * Layout-Shells (CLAUDE.md §8, Basis): Auto lässt die bisherige Oberfläche, im manuellen Modus rendern
 * card-tabs / bento-top / sidebar-classic; unter 1024 px navigiert der Hamburger-Drawer.
 */
import { expect, test, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import { auditWeather } from '../helpers/viewportAuditData.js';

const task = (id: string, assigned: string[], done = false) => ({
  id,
  title: id,
  done,
  recurrence: 'once',
  points: 0,
  assignedUserIds: assigned,
});

const PASSWORD = 'Shells!2026';
let srv: IsolatedServer;

// Die Liste ist allen Profilen zugewiesen, sonst sieht ein Profil nur die eigenen Aufgaben (getFullTodoListIds).
function profilesWithList() {
  const fixture = createTestProfilesFixture();
  for (const p of fixture.profiles as Array<Record<string, unknown>>) p.assignedTodoListIds = ['list-1'];
  return fixture;
}

async function open(
  page: Page,
  size: { width: number; height: number },
  prefs?: { shell: string; mode: string; colorMode?: 'light' | 'dark'; preset?: string },
  weatherPayload: unknown = null
) {
  await page.setViewportSize(size);
  if (prefs) {
    await page.addInitScript((p) => {
      localStorage.setItem('oh-ui-shell', p.shell);
      localStorage.setItem('oh-ui-shell-mode', p.mode);
      if (p.colorMode) localStorage.setItem('oh-color-mode', p.colorMode);
      if (p.preset) localStorage.setItem('oh-design-preset', p.preset);
    }, prefs);
  }
  await page.route('**/api/weather**', (r) =>
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, weather: weatherPayload }),
    })
  );
  await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
  const gate = page.getByRole('dialog', { name: /Profil auswählen|Select profile/i });
  await expect(gate).toBeVisible({ timeout: 10_000 });
  await gate.getByRole('button', { name: /Norman Admin/ }).first().click();
  await expect(gate).toBeHidden({ timeout: 10_000 });
}

test.describe.serial('Layout-Shells (E2E)', () => {
  test.beforeAll(async () => {
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: PASSWORD }),
        profiles: profilesWithList(),
        hub: {
          shoppingList: [],
          todoLists: [
            {
              id: 'list-1',
              name: 'Familie',
              color: '#0ea5e9',
              items: [
                task('t1', ['profile-kid']),
                task('t2', ['profile-kid']),
                task('t3', ['profile-kid'], true),
                task('t4', ['profile-admin']),
              ],
            },
          ],
        },
      },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  test('Auto-Modus lässt die bisherige Oberfläche unverändert', async ({ page }) => {
    await open(page, { width: 1920, height: 1080 });
    await expect(page.locator('[data-shell]')).toHaveCount(0);
    await expect(page.locator('.oh-header').first()).toBeVisible();
  });

  test('card-tabs: 100dvh ohne Seiten-Scroll, Rail, aktiver Tab, FAB, 48-px-Ziele', async ({ page }) => {
    await open(page, { width: 1920, height: 1080 }, { shell: 'card-tabs', mode: 'manual' });
    const shell = page.locator('[data-shell="card-tabs"]');
    await expect(shell).toBeVisible();
    await expect(page.getByTestId('shell-rail')).toBeVisible();
    await expect(page.getByTestId('shell-fab')).toBeVisible();
    await expect(page.getByTestId('shell-clock')).toBeVisible();

    const overflow = await page.evaluate(() => ({
      scroll: document.documentElement.scrollHeight - window.innerHeight,
      h: (document.querySelector('[data-shell="card-tabs"]') as HTMLElement).getBoundingClientRect().height,
    }));
    expect(overflow.scroll).toBeLessThanOrEqual(1);
    expect(overflow.h).toBe(1080);

    const active = page.locator('.oh-shell-navitem[data-active="true"]');
    await expect(active).toHaveCount(1);
    await expect(active).toHaveAttribute('data-testid', 'shell-nav-overview');

    await page.getByTestId('shell-nav-calendars').click();
    await expect(page.locator('.oh-shell-navitem[data-active="true"]')).toHaveAttribute('data-testid', 'shell-nav-calendars');

    for (const id of ['shell-nav-overview', 'shell-fab']) {
      const box = (await page.getByTestId(id).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    const navBox = (await page.getByTestId('shell-nav-overview').boundingBox())!;
    expect(navBox.height).toBeGreaterThanOrEqual(48);
  });

test('card-tabs: Familien-Avatare mit Badge für offene Aufgaben, aktives Profil markiert', async ({ page }) => {
    await open(page, { width: 1920, height: 1080 }, { shell: 'card-tabs', mode: 'manual' });
    const bar = page.getByTestId('shell-profiles');
    await expect(bar).toBeVisible();
    await expect(page.getByTestId('shell-profile-profile-admin')).toHaveAttribute('data-active', 'true');
    await expect(page.getByTestId('shell-profile-profile-kid')).toHaveAttribute('data-active', 'false');
    await expect(page.getByTestId('shell-profile-badge-profile-kid')).toHaveText('2');
    await expect(page.getByTestId('shell-profile-badge-profile-admin')).toHaveText('1');
    // Touch-Ziele: mindestens 44 px (im Kiosk 48 px über --oh-shell-touch)
    for (const id of ['profile-admin', 'profile-kid']) {
      const box = (await page.getByTestId(`shell-profile-${id}`).boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
  });

  test('card-tabs: Klick auf ein Profil mit PIN wechselt das aktive Profil', async ({ page }) => {
    await open(page, { width: 1920, height: 1080 }, { shell: 'card-tabs', mode: 'manual' });
    await page.getByTestId('shell-profile-profile-kid').click();
    const pinPad = page.getByRole('dialog', { name: /Lina Kind/ });
    await expect(pinPad).toBeVisible();
    for (const digit of '1234') await pinPad.getByRole('button', { name: digit, exact: true }).click();
    await expect(pinPad).toBeHidden();
    await expect(page.getByTestId('shell-profile-profile-kid')).toHaveAttribute('data-active', 'true');
    await expect(page.getByTestId('shell-profile-profile-admin')).toHaveAttribute('data-active', 'false');
  });

  test('Avatar-Leiste nur in card-tabs, auch auf dem iPhone ohne horizontales Scrollen', async ({ page }) => {
    await open(page, { width: 1440, height: 900 }, { shell: 'bento-top', mode: 'manual' });
    await expect(page.getByTestId('shell-profiles')).toHaveCount(0);
    await open(page, { width: 390, height: 844 }, { shell: 'card-tabs', mode: 'manual' });
    await expect(page.getByTestId('shell-profiles')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  });

  test('card-tabs: Wetter-Pill öffnet zentriertes Wetter-Overlay, schließt per X, Escape und Klick außerhalb', async ({ page }) => {
    await open(
      page,
      { width: 1366, height: 768 },
      { shell: 'card-tabs', mode: 'manual', colorMode: 'light', preset: 'daylight_pastel' },
      auditWeather()
    );

    const railGeom = await page.evaluate(() => {
      const rail = document.querySelector('[data-testid="shell-rail"]') as HTMLElement;
      const tabs = Array.from(document.querySelectorAll('.card-tab')) as HTMLElement[];
      const style = getComputedStyle(rail);
      const lastBottom = tabs.length ? tabs[tabs.length - 1].getBoundingClientRect().bottom : 0;
      return {
        overflow: style.overflow,
        railHeight: rail.getBoundingClientRect().height,
        lastBottom,
        tabCount: tabs.length,
        activeHasClass: Boolean(document.querySelector('.card-tab.is-active')),
      };
    });
    expect(railGeom.overflow).not.toBe('hidden');
    expect(railGeom.activeHasClass).toBe(true);
    expect(railGeom.lastBottom).toBeLessThanOrEqual(768);

    const pill = page.getByTestId('shell-weather');
    await expect(pill).toBeVisible();
    await expect(pill).toContainText('12°');

    await pill.click();
    const overlay = page.getByTestId('weather-overlay');
    await expect(overlay).toBeVisible();
    await expect(page.getByTestId('weather-overlay-hourly')).toBeVisible();
    await expect(page.getByTestId('weather-overlay-metrics')).toBeVisible();
    await expect(page.getByTestId('weather-overlay-daily')).toBeVisible();

    await page.getByTestId('weather-overlay-close').click();
    await expect(overlay).toHaveCount(0);

    await pill.click();
    await expect(overlay).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(overlay).toHaveCount(0);

    await pill.click();
    await expect(overlay).toBeVisible();
    await page.getByTestId('weather-overlay-backdrop').click({ position: { x: 20, y: 20 } });
    await expect(overlay).toHaveCount(0);
  });

  test('card-tabs: große Wetter-Kachel auf Startseite ausgeblendet, PagedGrid blättert ohne abgeschnittene Karten', async ({ page }) => {
    await open(
      page,
      { width: 1366, height: 768 },
      { shell: 'card-tabs', mode: 'manual', colorMode: 'light', preset: 'daylight_pastel' },
      auditWeather()
    );

    // Große Wetter-Kachel ist in card-tabs ausgeblendet (Wetter liegt in der Kopfzeilen-Pill)
    await expect(page.getByTestId('shell-weather')).toBeVisible();
    await expect(page.locator('[data-widget-id="weather"]')).toHaveCount(0);

    // PagedGrid ist im Querformat aktiv, keine Karte ragt unten über den Viewport hinaus
    const grid = page.getByTestId('overview-paged-grid');
    await expect(grid).toBeVisible();
    await expect(grid).toHaveAttribute('data-paged', 'true');
    await expect(grid).toHaveAttribute('data-page', '1');

    const fit = await page.evaluate(() => {
      const vp = document.querySelector('[data-testid="overview-paged-grid-viewport"]') as HTMLElement;
      const vpRect = vp.getBoundingClientRect();
      const cells = Array.from(document.querySelectorAll('[data-testid="overview-paged-grid-item"]')) as HTMLElement[];
      const maxBottom = Math.max(...cells.map((c) => c.getBoundingClientRect().bottom));
      return {
        count: cells.length,
        overflowBottom: Math.round(maxBottom - vpRect.bottom),
        docOverflow: document.documentElement.scrollHeight - window.innerHeight,
      };
    });
    expect(fit.count).toBeGreaterThan(0);
    expect(fit.overflowBottom).toBeLessThanOrEqual(2);
    expect(fit.docOverflow).toBeLessThanOrEqual(1);

    // Blättern auf Seite 2 und zurück; Tab-Wechsel setzt Seite auf 1 zurück
    const controls = page.getByTestId('paged-controls');
    await expect(controls).toBeVisible();
    const prevBtn = page.getByTestId('paged-prev');
    const nextBtn = page.getByTestId('paged-next');
    expect((await nextBtn.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(page.getByTestId('paged-indicator')).toContainText(/^1 \/ /);
    await nextBtn.click();
    await expect(grid).toHaveAttribute('data-page', '2');
    await expect(page.getByTestId('paged-indicator')).toContainText(/^2 \/ /);

    // Tab-Wechsel & zurück setzt Paging sauber auf Seite 1 zurück
    await page.getByTestId('shell-nav-calendars').click();
    await page.getByTestId('shell-nav-overview').click();
    await expect(page.getByTestId('overview-paged-grid')).toHaveAttribute('data-page', '1');
    await expect(prevBtn).toBeDisabled();
  });

  test('card-tabs: Rechts-Drawer für Toolbars öffnet per Trigger und schließt per X, Escape und Backdrop', async ({ page }) => {
    await open(
      page,
      { width: 1366, height: 768 },
      { shell: 'card-tabs', mode: 'manual', colorMode: 'light', preset: 'daylight_pastel' },
      auditWeather()
    );

    const trigger = page.getByTestId('shell-toolbar-trigger');
    const drawer = page.getByTestId('shell-toolbar-drawer');
    await expect(trigger).toBeVisible();
    expect((await trigger.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(drawer).toHaveAttribute('data-open', 'false');

    // Startseite: Layout-/Widget-Steuerung liegt im Rechts-Drawer
    await trigger.click();
    await expect(drawer).toHaveAttribute('data-open', 'true');
    await expect(page.getByTestId('drawer-overview-customize')).toBeVisible();

    // Schließen per X-Button
    await page.getByTestId('toolbar-drawer-close').click();
    await expect(drawer).toHaveAttribute('data-open', 'false');

    // Schließen per Escape
    await trigger.click();
    await expect(drawer).toHaveAttribute('data-open', 'true');
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveAttribute('data-open', 'false');

    // Kalender-Tab: Suche & Sync sind ins Rechts-Drawer ausgelagert; Schließen per Backdrop-Klick
    await page.getByTestId('shell-nav-calendars').click();
    await trigger.click();
    await expect(drawer).toHaveAttribute('data-open', 'true');
    await expect(page.getByTestId('drawer-calendar-search')).toBeVisible();
    await expect(page.getByTestId('drawer-calendar-sync')).toBeVisible();
    await page.getByTestId('toolbar-drawer-backdrop').click({ position: { x: 20, y: 20 } });
    await expect(drawer).toHaveAttribute('data-open', 'false');
  });

  test('bento-top: Navigation oben, Wetter-Kachel sichtbar, kein Hamburger auf dem Desktop', async ({ page }) => {
    await open(page, { width: 1440, height: 900 }, { shell: 'bento-top', mode: 'manual' }, auditWeather());
    await expect(page.locator('[data-shell="bento-top"]')).toBeVisible();
    await expect(page.locator('[data-widget-id="weather"]')).toHaveCount(1);
    await expect(page.getByTestId('shell-topbar')).toBeVisible();
    await expect(page.getByTestId('shell-hamburger')).toHaveCount(0);
    await page.getByTestId('shell-nav-calendars').click();
    await expect(page.getByTestId('shell-title')).not.toHaveText(/^$/);
  });

  test('sidebar-classic: linke Seitenleiste auf dem Desktop', async ({ page }) => {
    await open(page, { width: 1440, height: 900 }, { shell: 'sidebar-classic', mode: 'manual' });
    await expect(page.getByTestId('shell-sidebar')).toBeVisible();
    await expect(page.getByTestId('shell-hamburger')).toHaveCount(0);
  });

  for (const shell of ['card-tabs', 'bento-top', 'sidebar-classic']) {
    test(`${shell} auf dem iPhone: Hamburger-Drawer statt fester Navigation, kein horizontales Scrollen`, async ({ page }) => {
      await open(page, { width: 390, height: 844 }, { shell, mode: 'manual' });
      await expect(page.getByTestId('shell-rail')).toHaveCount(0);
      await expect(page.getByTestId('shell-sidebar')).toHaveCount(0);
      await expect(page.getByTestId('shell-topbar')).toHaveCount(0);

      const burger = page.getByTestId('shell-hamburger');
      await expect(burger).toBeVisible();
      expect((await burger.boundingBox())!.height).toBeGreaterThanOrEqual(44);

      const hScroll = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(hScroll).toBeLessThanOrEqual(1);

      await burger.click();
      await expect(page.getByTestId('shell-drawer')).toHaveAttribute('data-open', 'true');
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('shell-drawer')).toHaveAttribute('data-open', 'false');

      await burger.click();
      await page.getByTestId('shell-drawer-backdrop').click({ position: { x: 370, y: 400 } });
      await expect(page.getByTestId('shell-drawer')).toHaveAttribute('data-open', 'false');

      await burger.click();
      await page.getByRole('button', { name: /Menü schließen/ }).click();
      await expect(page.getByTestId('shell-drawer')).toHaveAttribute('data-open', 'false');

      await burger.click();
      await page.getByTestId('shell-drawer').getByTestId('shell-nav-calendars').click();
      await expect(page.getByTestId('shell-drawer')).toHaveAttribute('data-open', 'false');
      await expect(page.getByTestId('shell-drawer').getByTestId('shell-nav-calendars')).toHaveAttribute('aria-current', 'page');
    });
  }

  test('iPad Hochformat (820x1180) navigiert über den Drawer', async ({ page }) => {
    await open(page, { width: 820, height: 1180 }, { shell: 'card-tabs', mode: 'manual' });
    await expect(page.getByTestId('shell-hamburger')).toBeVisible();
    await expect(page.getByTestId('shell-rail')).toHaveCount(0);
  });

  test('Viewport-Wechsel zur Laufzeit: Rail wird zum Hamburger', async ({ page }) => {
    await open(page, { width: 1920, height: 1080 }, { shell: 'card-tabs', mode: 'manual' });
    await expect(page.getByTestId('shell-rail')).toBeVisible();
    await page.setViewportSize({ width: 600, height: 900 });
    await expect(page.getByTestId('shell-hamburger')).toBeVisible();
    await expect(page.getByTestId('shell-rail')).toHaveCount(0);
  });
});
