/**
 * 3×2×3-Design-Architektur (Card Board als Default, Swiss Grid, OneHome Klassisch × Seite/Oben × Hell/Dunkel/Auto),
 * Bildschirmschoner-Kioskmodus, OneHome-Logo + Update-Modal + Badge, zentraler Zahnrad-Drawer ohne doppelte Admin-Einträge.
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

function profilesWithList() {
  const fixture = createTestProfilesFixture();
  for (const p of fixture.profiles as Array<Record<string, unknown>>) p.assignedTodoListIds = ['list-1'];
  return fixture;
}

async function open(
  page: Page,
  size: { width: number; height: number },
  prefs?: { preset?: 'card_board' | 'swiss_grid' | 'classic'; nav?: 'left' | 'top'; colorMode?: 'light' | 'dark' | 'system' },
  weatherPayload: unknown = null,
  options?: { updateAvailable?: boolean; expectGate?: boolean }
) {
  await page.setViewportSize(size);
  if (prefs) {
    await page.addInitScript((p) => {
      if (p.preset) localStorage.setItem('oh-design-preset', p.preset);
      if (p.nav) localStorage.setItem('oh-nav-layout', p.nav);
      if (p.colorMode) localStorage.setItem('oh-color-mode', p.colorMode);
    }, prefs);
  }
  await page.unroute('**/api/settings');
  // Backend-Settings an gewünschte Test-Prefs anpassen, sofern übergeben
  if (prefs) {
    await page.route('**/api/settings', async (route) => {
      if (route.request().method() !== 'GET') {
        await route.continue();
        return;
      }
      const res = await route.fetch();
      const json = await res.json();
      json.dashboardPrefs = {
        ...json.dashboardPrefs,
        ...(prefs.preset ? { designPreset: prefs.preset } : {}),
        ...(prefs.nav ? { navLayout: prefs.nav } : {}),
        ...(prefs.colorMode ? { colorMode: prefs.colorMode } : {}),
      };
      await route.fulfill({ response: res, body: JSON.stringify(json) });
    });
  }
  await page.route('**/api/weather**', (r) =>
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, weather: weatherPayload }),
    })
  );
  await page.route('**/api/system/update-status**', (r) =>
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        currentCommit: '66e54e4',
        latestCommit: options?.updateAvailable ? 'abcdef1' : '66e54e4',
        updateAvailable: Boolean(options?.updateAvailable),
        checkedAt: new Date().toISOString(),
      }),
    })
  );
  await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
  const gate = page.getByRole('dialog', { name: /Profil auswählen|Select profile/i });
  if (options?.expectGate !== false) {
    await expect(gate).toBeVisible({ timeout: 10_000 });
    await gate.getByRole('button', { name: /Norman Admin/ }).first().click();
    await expect(gate).toBeHidden({ timeout: 10_000 });
  } else {
    await expect(page.locator('[data-shell="card-board"], .oh-header').first()).toBeVisible({ timeout: 10_000 });
  }
}

test.describe.serial('3×2×3 Designs, Card Board & Bildschirmschoner (E2E)', () => {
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

  test('Neue Session startet standardmäßig im Card Board (Hell, Navigation Seite) ohne doppelten Admin-Tab', async ({ page }) => {
    await open(page, { width: 1920, height: 1080 }, undefined, auditWeather(), { updateAvailable: true });
    await expect(page.locator('html')).toHaveAttribute('data-theme-preset', 'card_board');
    await expect(page.locator('html')).toHaveAttribute('data-color-mode', 'light');
    const shell = page.locator('[data-shell="card-board"]');
    await expect(shell).toBeVisible();
    await expect(shell).toHaveAttribute('data-nav', 'left');
    await expect(page.getByTestId('shell-rail')).toBeVisible();
    await expect(page.getByTestId('shell-fab')).toBeVisible();
    await expect(page.getByTestId('shell-clock')).toBeVisible();

    // Kein doppelter Admin-Tab in der linken Rail und nur ein zentrales Zahnrad rechts im Header
    await expect(page.getByTestId('shell-nav-admin')).toHaveCount(0);
    await expect(page.getByTestId('shell-toolbar-trigger')).toBeVisible();
    await expect(page.getByTestId('shell-settings')).toHaveCount(0);

    // Echtes klickbares OneHome-Logo mit Update-Badge öffnet SystemUpdateModal
    const brandBtn = page.getByTestId('shell-brand-update');
    await expect(brandBtn).toBeVisible();
    await expect(page.getByTestId('update-available-badge')).toBeVisible();
    await brandBtn.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');

    // 100dvh ohne Seiten-Scroll
    const overflow = await page.evaluate(() => ({
      scroll: document.documentElement.scrollHeight - window.innerHeight,
      h: (document.querySelector('[data-shell="card-board"]') as HTMLElement).getBoundingClientRect().height,
    }));
    expect(overflow.scroll).toBeLessThanOrEqual(1);
    expect(overflow.h).toBe(1080);

    for (const id of ['shell-nav-overview', 'shell-fab']) {
      const box = (await page.getByTestId(id).boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(48);
    }
  });

  test('Card Board: Familien-Avatare mit Badge, PIN-Wechsel und Navigation Oben', async ({ page }) => {
    await open(page, { width: 1440, height: 900 }, { preset: 'card_board', nav: 'top', colorMode: 'dark' });
    await expect(page.locator('[data-shell="card-board"]')).toHaveAttribute('data-nav', 'top');
    await expect(page.getByTestId('shell-topbar')).toBeVisible();
    await expect(page.getByTestId('shell-rail')).toHaveCount(0);

    await expect(page.getByTestId('shell-profiles')).toBeVisible();
    await expect(page.getByTestId('shell-profile-profile-admin')).toHaveAttribute('data-active', 'true');
    await expect(page.getByTestId('shell-profile-badge-profile-kid')).toHaveText('2');
    await expect(page.getByTestId('shell-profile-badge-profile-admin')).toHaveText('1');

    // Klick auf Profil mit PIN wechselt das aktive Profil
    await page.getByTestId('shell-profile-profile-kid').click();
    const pinPad = page.getByRole('dialog', { name: /Lina Kind/ });
    await expect(pinPad).toBeVisible();
    for (const digit of '1234') await pinPad.getByRole('button', { name: digit, exact: true }).click();
    await expect(pinPad).toBeHidden();
    await expect(page.getByTestId('shell-profile-profile-kid')).toHaveAttribute('data-active', 'true');
  });

  test('Card Board: Wetter-Pill öffnet zentriertes Wetter-Overlay, schließt per X, Escape und Backdrop', async ({ page }) => {
    await open(page, { width: 1366, height: 768 }, { preset: 'card_board', nav: 'left', colorMode: 'light' }, auditWeather());

    const pill = page.getByTestId('shell-weather');
    await expect(pill).toBeVisible();
    await expect(pill).toContainText('12°');

    await pill.click();
    const overlay = page.getByTestId('weather-overlay');
    await expect(overlay).toBeVisible();
    await page.getByTestId('weather-overlay-close').click();
    await expect(overlay).toHaveCount(0);

    await pill.click();
    await page.keyboard.press('Escape');
    await expect(overlay).toHaveCount(0);

    await pill.click();
    await page.getByTestId('weather-overlay-backdrop').click({ position: { x: 20, y: 20 } });
    await expect(overlay).toHaveCount(0);
  });

  test('Card Board: große Wetter-Kachel ausgeblendet, PagedGrid blättert ohne abgeschnittene Karten', async ({ page }) => {
    await open(page, { width: 1366, height: 768 }, { preset: 'card_board', nav: 'left', colorMode: 'light' }, auditWeather());

    await expect(page.getByTestId('shell-weather')).toBeVisible();
    await expect(page.locator('[data-widget-id="weather"]')).toHaveCount(0);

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

    await page.getByTestId('paged-next').click();
    await expect(grid).toHaveAttribute('data-page', '2');
    await page.getByTestId('shell-nav-calendars').click();
    await page.getByTestId('shell-nav-overview').click();
    await expect(page.getByTestId('overview-paged-grid')).toHaveAttribute('data-page', '1');
  });

  test('Card Board: Rechts-Drawer & Bildschirmschoner-Kioskmodus (Start & Exit ohne Passwort -> Profilwechsel)', async ({ page }) => {
    await open(page, { width: 1366, height: 768 }, { preset: 'card_board', nav: 'left', colorMode: 'light' }, auditWeather());

    const trigger = page.getByTestId('shell-toolbar-trigger');
    const drawer = page.getByTestId('shell-toolbar-drawer');
    await trigger.click();
    await expect(drawer).toHaveAttribute('data-open', 'true');
    await expect(page.getByTestId('drawer-overview-customize')).toBeVisible();
    await expect(page.getByTestId('toolbar-drawer-settings')).toBeVisible();

    // Bildschirmschoner aus Rechts-Drawer starten
    await page.getByTestId('toolbar-drawer-kiosk').click();
    const screensaver = page.getByTestId('screensaver-kiosk');
    await expect(screensaver).toBeVisible();
    await expect(page.getByTestId('screensaver-clock')).toBeVisible();
    await expect(page.getByTestId('screensaver-date')).toBeVisible();
    await expect(page.getByTestId('screensaver-weather')).toContainText('12°C');

    // Tippen beendet den Bildschirmschoner ohne Passwort und öffnet direkt den Profilwechsel
    await screensaver.click();
    await expect(screensaver).toHaveCount(0);
    const gate = page.getByRole('dialog', { name: /Profil auswählen|Select profile/i });
    await expect(gate).toBeVisible();
    await gate.getByRole('button', { name: /Norman Admin/ }).first().click();
    await expect(gate).toBeHidden();

    // Bildschirmschoner auch über '+'-Schnellaktionsmenü startbar
    await page.getByTestId('shell-fab').click();
    await page.getByTestId('palette-kiosk-action').click();
    await expect(page.getByTestId('screensaver-kiosk')).toBeVisible();
  });

  test('Swiss Grid & OneHome Klassisch unterstützen beide Navigations-Positionen (Seite & Oben)', async ({ page }) => {
    await open(page, { width: 1440, height: 900 }, { preset: 'swiss_grid', nav: 'left', colorMode: 'dark' });
    await expect(page.locator('html')).toHaveAttribute('data-theme-preset', 'swiss_grid');
    await expect(page.getByTestId('swiss-sidebar')).toBeVisible();
    await expect(page.getByTestId('shell-brand-update')).toBeVisible();

    await open(page, { width: 1440, height: 900 }, { preset: 'swiss_grid', nav: 'top', colorMode: 'dark' }, null, { expectGate: false });
    await expect(page.getByTestId('swiss-topbar')).toBeVisible();

    await open(page, { width: 1440, height: 900 }, { preset: 'classic', nav: 'left', colorMode: 'dark' }, null, { expectGate: false });
    await expect(page.locator('html')).toHaveAttribute('data-theme-preset', 'classic');
    await expect(page.getByTestId('classic-rail')).toBeVisible();

    await open(page, { width: 1440, height: 900 }, { preset: 'classic', nav: 'top', colorMode: 'light' }, null, { expectGate: false });
    await expect(page.getByTestId('classic-topbar')).toBeVisible();
  });

  test('Card Board auf dem iPhone & iPad Hochformat: Hamburger-Drawer ohne horizontales Scrollen', async ({ page }) => {
    await open(page, { width: 390, height: 844 }, { preset: 'card_board', nav: 'left', colorMode: 'light' });
    await expect(page.getByTestId('shell-rail')).toHaveCount(0);
    const burger = page.getByTestId('shell-hamburger');
    await expect(burger).toBeVisible();
    expect((await burger.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);

    await burger.click();
    await expect(page.getByTestId('shell-drawer')).toHaveAttribute('data-open', 'true');
    await page.getByTestId('shell-drawer').getByTestId('shell-nav-calendars').click();
    await expect(page.getByTestId('shell-drawer')).toHaveAttribute('data-open', 'false');

    await page.setViewportSize({ width: 820, height: 1180 });
    await expect(page.getByTestId('shell-hamburger')).toBeVisible();
    await expect(page.getByTestId('shell-rail')).toHaveCount(0);
  });

  test('Paket B: Kalender 2×4-Wochenkarten, Profile-Spaltenansicht, Datumsformat & Essensplan 2×4 ohne Scrollen (1366×768)', async ({ page }) => {
    await open(page, { width: 1366, height: 768 }, { preset: 'card_board', nav: 'left', colorMode: 'light' }, auditWeather());

    // Echtes OneHome-Logo SVG ist im Brand-Trigger vorhanden
    await expect(page.getByTestId('shell-brand-update').locator('svg path')).toHaveCount(3);

    // Kalender: 2×4-Wochenkartenraster (7 Tage + Nächste Woche), korrigiertes Datumsformat, kein Seiten-Scroll
    await page.getByTestId('shell-nav-calendars').click();
    await expect(page.getByTestId('calendar-week-cards')).toBeVisible();
    await expect(page.getByTestId('calendar-next-week-card')).toBeVisible();
    await expect(page.getByTestId('calendar-kw-active')).toBeVisible();
    const periodText = await page.getByTestId('calendar-period-title').textContent();
    expect(periodText ?? '').not.toContain('(Tag:');

    // Suchfunktion (Lupen-Icon >= 44px) direkt neben dem Ansichts-Umschalter: Fokus, Filtern, Löschen, Escape
    const searchTrigger = page.getByTestId('calendar-search-trigger');
    await expect(searchTrigger).toBeVisible();
    const searchBox = (await searchTrigger.boundingBox())!;
    expect(searchBox.height).toBeGreaterThanOrEqual(44);
    expect(searchBox.width).toBeGreaterThanOrEqual(44);

    await searchTrigger.click();
    const searchPopover = page.getByTestId('calendar-search-popover');
    await expect(searchPopover).toBeVisible();
    const searchInput = page.getByTestId('calendar-search-input');
    await expect(searchInput).toBeFocused();
    await searchInput.fill('NichtVorhandenTest123');
    await expect(page.getByTestId('calendar-search-count')).toContainText('0');
    await expect(page.getByTestId('calendar-search-empty')).toBeVisible();
    await page.getByTestId('calendar-search-clear').click();
    await expect(searchInput).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(searchPopover).toHaveCount(0);

    const calOverflow = await page.evaluate(() => ({
      doc: document.documentElement.scrollHeight - window.innerHeight,
      main: (() => {
        const m = document.getElementById('onehome-main');
        return m ? m.scrollHeight - m.clientHeight : 0;
      })(),
    }));
    expect(calOverflow.doc).toBeLessThanOrEqual(1);
    expect(calOverflow.main).toBeLessThanOrEqual(2);

    // Ansichts-Dropdown per Portal: Wechsel auf Profile-Spaltenansicht
    await page.getByTestId('calendar-view-dropdown-trigger').click();
    await expect(page.getByTestId('calendar-view-dropdown-menu')).toBeVisible();
    await page.getByTestId('calendar-mode-profiles').click();
    await expect(page.getByTestId('calendar-profile-columns')).toBeVisible();
    await expect(page.getByTestId('calendar-profile-col-__family__')).toBeVisible();
    await expect(page.getByTestId('calendar-profile-col-profile-admin')).toBeVisible();

    // Essensplan: 2×4-Kartenraster + Nächste Woche + ToolbarDrawerPortal ohne Seiten-Scroll
    await page.getByTestId('shell-nav-meals').click();
    await expect(page.getByTestId('meals-week-cards')).toBeVisible();
    await expect(page.getByTestId('meals-next-week-card')).toBeVisible();

    const mealsOverflow = await page.evaluate(() => ({
      doc: document.documentElement.scrollHeight - window.innerHeight,
      main: (() => {
        const m = document.getElementById('onehome-main');
        return m ? m.scrollHeight - m.clientHeight : 0;
      })(),
    }));
    expect(mealsOverflow.doc).toBeLessThanOrEqual(1);
    expect(mealsOverflow.main).toBeLessThanOrEqual(2);

    // Rechts-Drawer bei Essensplan ist belegt
    await page.getByTestId('shell-toolbar-trigger').click();
    await expect(page.getByTestId('shell-toolbar-drawer')).toHaveAttribute('data-open', 'true');
    await expect(page.getByTestId('drawer-meals-week')).toBeVisible();
    await expect(page.getByTestId('drawer-meals-month')).toBeVisible();
    await page.keyboard.press('Escape');
  });
});
