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
  for (const p of fixture.profiles as Array<Record<string, unknown>>) {
    p.assignedTodoListIds = ['list-1'];
    if (p.id === 'profile-kid') p.assignedTimetableIds = ['wu-test-1'];
  }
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
    // Auf der Übersicht gibt es keine eindeutige Hinzufüge-Aktion -> kontextbezogener +-Button ist ausgeblendet
    await expect(page.getByTestId('shell-fab')).toHaveCount(0);
    await expect(page.getByTestId('shell-clock')).toBeVisible();

    // Kein doppelter Admin-Tab in der linken Rail und nur ein zentrales Zahnrad rechts im Header
    await expect(page.getByTestId('shell-nav-admin')).toHaveCount(0);
    await expect(page.getByTestId('shell-toolbar-trigger')).toBeVisible();
    await expect(page.getByTestId('shell-settings')).toHaveCount(0);

    // Echtes klickbares OneHome-Logo mit Update-Badge (Lightmode: weiße Kachel + Marineblau + Orange) öffnet SystemUpdateModal
    const brandBtn = page.getByTestId('shell-brand-update');
    await expect(brandBtn).toBeVisible();
    await expect(page.getByTestId('update-available-badge')).toBeVisible();
    const lightLogoStyle = await brandBtn.evaluate((btn) => {
      const paths = Array.from(btn.querySelectorAll('svg path'));
      return {
        bg: getComputedStyle(btn).backgroundColor,
        oneFill: paths[0] ? getComputedStyle(paths[0]).fill : '',
        orangeFill: paths[2] ? getComputedStyle(paths[2]).fill : '',
      };
    });
    expect(lightLogoStyle.bg).toBe('rgb(255, 255, 255)');
    expect(lightLogoStyle.oneFill).toBe('rgb(20, 38, 70)');
    expect(lightLogoStyle.orangeFill).toBe('rgb(255, 107, 53)');
    await brandBtn.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByTestId('system-update-logo').locator('svg path')).toHaveCount(3);
    await page.keyboard.press('Escape');

    // 100dvh ohne Seiten-Scroll
    const overflow = await page.evaluate(() => ({
      scroll: document.documentElement.scrollHeight - window.innerHeight,
      h: (document.querySelector('[data-shell="card-board"]') as HTMLElement).getBoundingClientRect().height,
    }));
    expect(overflow.scroll).toBeLessThanOrEqual(1);
    expect(overflow.h).toBe(1080);

    for (const id of ['shell-nav-overview']) {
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
    await expect(page.getByTestId('shell-active-profile-pill')).toContainText('Norman Admin');
    await expect(page.getByTestId('shell-profile-profile-admin')).toHaveAttribute('data-active', 'true');
    const kidBadge = page.getByTestId('shell-profile-badge-profile-kid');
    const adminBadge = page.getByTestId('shell-profile-badge-profile-admin');
    await expect(kidBadge).toBeVisible();
    await expect(kidBadge).toHaveText('');
    await expect(kidBadge).toHaveAttribute('data-open-tasks', '2');
    await expect(page.getByTestId('shell-profile-profile-kid')).toHaveAttribute('aria-label', /2 offene Aufgaben/);
    await expect(adminBadge).toBeVisible();
    await expect(adminBadge).toHaveText('');
    await expect(adminBadge).toHaveAttribute('data-open-tasks', '1');
    await expect(page.getByTestId('shell-profile-profile-admin')).toHaveAttribute('aria-label', /1 offene Aufgabe/);

    // Darkmode-Logo: kein weißer Kasten, helle "1", oranger Hausrahmen erhalten
    const darkLogoStyle = await page.getByTestId('shell-brand-update').evaluate((btn) => {
      const paths = Array.from(btn.querySelectorAll('svg path'));
      return {
        bg: getComputedStyle(btn).backgroundColor,
        oneFill: paths[0] ? getComputedStyle(paths[0]).fill : '',
        orangeFill: paths[2] ? getComputedStyle(paths[2]).fill : '',
      };
    });
    expect(darkLogoStyle.bg).toBe('rgba(0, 0, 0, 0)');
    expect(darkLogoStyle.oneFill).toBe('rgb(241, 245, 249)');
    expect(darkLogoStyle.orangeFill).toBe('rgb(255, 107, 53)');

    // Klick auf Profil mit PIN wechselt das aktive Profil und aktualisiert die Profil-Pill klar sichtbar
    await page.getByTestId('shell-profile-profile-kid').click();
    const pinPad = page.getByRole('dialog', { name: /Lina Kind/ });
    await expect(pinPad).toBeVisible();
    for (const digit of '1234') await pinPad.getByRole('button', { name: digit, exact: true }).click();
    await expect(pinPad).toBeHidden();
    await expect(page.getByTestId('shell-profile-profile-kid')).toHaveAttribute('data-active', 'true');
    await expect(page.getByTestId('shell-active-profile-pill')).toContainText('Lina Kind');

    // Explizite "Alle"-/Familien-Ansicht umschalten und ohne erneute PIN wieder zurück zum eigenen Profil
    const allBtn = page.getByTestId('shell-profile-all');
    await expect(allBtn).toBeVisible();
    await allBtn.click();
    await expect(allBtn).toHaveAttribute('data-active', 'true');
    await expect(page.getByTestId('shell-active-profile-pill')).toHaveAttribute('data-family-all', 'true');
    await expect(page.getByTestId('shell-active-profile-pill')).toContainText('Alle · Familie');
    await page.getByTestId('shell-profile-profile-kid').click();
    await expect(allBtn).toHaveAttribute('data-active', 'false');
    await expect(page.getByTestId('shell-profile-profile-kid')).toHaveAttribute('data-active', 'true');
    await expect(page.getByTestId('shell-active-profile-pill')).toContainText('Lina Kind');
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

  test('Card Board: große Wetter-Kachel ausgeblendet, ein vertikaler Scrollbereich ohne abgeschnittene Karten', async ({ page }) => {
    await open(page, { width: 1366, height: 768 }, { preset: 'card_board', nav: 'left', colorMode: 'light' }, auditWeather());

    await expect(page.getByTestId('shell-weather')).toBeVisible();
    await expect(page.locator('[data-widget-id="weather"]')).toHaveCount(0);
    await expect(page.getByTestId('paged-next')).toHaveCount(0);

    const main = page.locator('#onehome-main');
    await expect(main).toHaveCSS('overflow-y', 'auto');
    await expect(main).toHaveCSS('overscroll-behavior-y', 'contain');
    await expect(main).toHaveCSS('touch-action', 'pan-y pinch-zoom');

    // Ein niedriges Fenster erzwingt überlnge: die letzte Karte ist per Scrollen erreichbar
    await page.setViewportSize({ width: 1366, height: 520 });
    await expect.poll(() => main.evaluate((m) => m.scrollHeight - m.clientHeight)).toBeGreaterThan(0);
    const last = page.locator('[data-widget-id]').last();
    await last.scrollIntoViewIfNeeded();
    await main.evaluate((m) => m.scrollTo(0, m.scrollHeight));
    const fit = await page.evaluate(() => {
      const m = document.getElementById('onehome-main')!;
      const widgets = Array.from(m.querySelectorAll('[data-widget-id]'));
      return {
        below: Math.round(Math.max(...widgets.map((w) => w.getBoundingClientRect().bottom)) - m.getBoundingClientRect().bottom),
        docOverflow: document.documentElement.scrollHeight - window.innerHeight,
      };
    });
    expect(fit.below).toBeLessThanOrEqual(2);
    expect(fit.docOverflow).toBeLessThanOrEqual(1);

    // Beim Ansichtswechsel beginnt die neue Ansicht wieder oben
    await page.getByTestId('shell-nav-calendars').click();
    await page.getByTestId('shell-nav-overview').click();
    await expect.poll(() => main.evaluate((m) => m.scrollTop)).toBe(0);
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

    // Bildschirmschoner auch über Befehlspalette (Ctrl+K) startbar
    await expect(async () => {
      if (!(await page.getByTestId('palette-kiosk-action').isVisible())) {
        await page.keyboard.press('Control+k');
      }
      await page.getByTestId('palette-kiosk-action').click({ timeout: 2_000 });
    }).toPass({ timeout: 10_000 });
    await expect(page.getByTestId('screensaver-kiosk')).toBeVisible();
  });

  test('Bildschirmschoner: laufender Kochtimer als Chip, Bedienen beendet den Schoner nicht', async ({ page }) => {
    await page.addInitScript(() => {
      const now = Date.now();
      localStorage.setItem(
        'oh-kitchen-timers-v1',
        JSON.stringify([
          { id: 'kt-1', name: 'Nudeln', durationMs: 600000, remainingMs: 600000, status: 'running', endsAtMs: now + 600000, createdAtMs: now },
        ])
      );
    });
    // open() signs in once; the second size reuses the running screensaver
    await open(page, { width: 1920, height: 1080 }, { preset: 'card_board', nav: 'left', colorMode: 'light' }, auditWeather());
      await expect(async () => {
        if (!(await page.getByTestId('palette-kiosk-action').isVisible())) await page.keyboard.press('Control+k');
        await page.getByTestId('palette-kiosk-action').click({ timeout: 2_000 });
      }).toPass({ timeout: 10_000 });
    for (const size of [{ width: 1920, height: 1080 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(size);
      const chip = page.getByTestId('kiosk-timer-chip');
      await expect(chip).toContainText('Nudeln');
      const button = page.getByTestId('kiosk-timer-toggle');
      const box = (await button.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(48);
      const chipBox = (await chip.boundingBox())!;
      const clockBox = (await page.getByTestId('screensaver-clock').boundingBox())!;
      expect(chipBox.y + chipBox.height).toBeLessThanOrEqual(clockBox.y);
      await button.click();
      await expect(button).toHaveAccessibleName('Timer fortsetzen');
      await button.press('Enter');
      await expect(button).toHaveAccessibleName('Timer pausieren');
      await expect(page.getByTestId('screensaver-kiosk')).toBeVisible();
      await page.screenshot({ path: `test-results/kiosk-dock-${size.width}.png` });
    }
  });

  test('Kochtimer: zweimal +1m an derselben Stelle trifft nur diesen Timer, Pause lässt die Karten stehen', async ({ page }) => {
    await page.addInitScript(() => {
      const now = Date.now();
      const timer = (id: string, name: string, ms: number) => ({
        id,
        name,
        durationMs: ms,
        remainingMs: ms,
        status: 'running',
        endsAtMs: now + ms,
        createdAtMs: now,
      });
      localStorage.setItem(
        'oh-kitchen-timers-v1',
        JSON.stringify([timer('kt-a', 'Nudeln', 480_000), timer('kt-b', 'Ofen', 510_000)])
      );
    });
    await open(page, { width: 1440, height: 900 }, { preset: 'card_board', nav: 'left' });
    await page.getByTestId('kitchen-timer-floating-open').click();
    const card = (name: string) => page.getByTestId('kitchen-timer-card').filter({ hasText: name });
    const left = (name: string) => card(name).getByTestId('kitchen-timer-remaining');

    // Tapping twice on the same spot, as on the wall display
    const box = (await card('Nudeln').getByTestId('kitchen-timer-plus-1').boundingBox())!;
    for (let tap = 0; tap < 2; tap++) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(left('Nudeln')).toHaveText(/^(10:00|09:[345]\d)$/);
    await expect(left('Ofen')).toHaveText(/^0(8:30|8:[012]\d)$/);

    const first = page.getByTestId('kitchen-timer-card').first();
    await expect(first).toContainText('Nudeln');
    await card('Nudeln').getByTestId('kitchen-timer-toggle').click();
    await expect(card('Nudeln')).toHaveAttribute('data-status', 'paused');
    await expect(card('Ofen')).toHaveAttribute('data-status', 'running');
    await expect(first).toContainText('Nudeln');

    // The floating pill keeps the timer it just paused, so "resume" means the same one
    await page.getByRole('dialog').getByRole('button', { name: 'Schließen' }).click();
    const pill = page.getByTestId('kitchen-timer-floating');
    await expect(pill).toContainText('Ofen');
    await page.getByTestId('kitchen-timer-floating-toggle').click();
    await expect(pill).toContainText('Ofen');
    await expect(page.getByTestId('kitchen-timer-floating-toggle')).toHaveAccessibleName('Timer fortsetzen');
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

  test('Card Board auf dem iPhone & iPad Hochformat: Hamburger-Drawer ohne horizontales Scrollen & Logo nur im Menü', async ({ page }) => {
    await open(page, { width: 390, height: 844 }, { preset: 'card_board', nav: 'left', colorMode: 'light' });
    await expect(page.getByTestId('shell-rail')).toHaveCount(0);
    const burger = page.getByTestId('shell-hamburger');
    await expect(burger).toBeVisible();
    expect((await burger.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);

    // Logo darf auf der Hauptfläche (Header) NICHT gerendert/sichtbar sein, sondern nur im Hamburger-Drawer
    await expect(page.getByTestId('shell-header').getByTestId('shell-brand-update')).toHaveCount(0);
    await expect(page.getByTestId('shell-header').locator('.card-rail-brand-btn')).toHaveCount(0);

    await burger.click();
    await expect(page.getByTestId('shell-drawer')).toHaveAttribute('data-open', 'true');
    await expect(page.getByTestId('shell-drawer').getByTestId('shell-brand-update')).toBeVisible();
    await page.getByTestId('shell-drawer').getByTestId('shell-nav-calendars').click();
    await expect(page.getByTestId('shell-drawer')).toHaveAttribute('data-open', 'false');

    await page.setViewportSize({ width: 820, height: 1180 });
    await expect(page.getByTestId('shell-hamburger')).toBeVisible();
    await expect(page.getByTestId('shell-rail')).toHaveCount(0);
    await expect(page.getByTestId('shell-header').getByTestId('shell-brand-update')).toHaveCount(0);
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

  test('Bildschirmschoner-Kiosk: ruhiger Listen-Stil für HEUTE (verbleibend) & MORGEN, Stundenplan-Highlights, Feiertage/Geburtstage & freie Oberhälfte', async ({ page }) => {
    const now = new Date();
    const localIso = (d: Date, hour: number, min = 0) =>
      new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, min, 0, 0).toISOString();
    const localKey = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const todayKey = localKey(now);
    const tomorrowKey = localKey(tomorrow);

    const mockSnapshot = {
      timestamp: now.toISOString(),
      subnet: '192.168.1.0/24',
      devices: [],
      services: [],
      smartHome: [],
      hueScenes: [],
      automations: [],
      history: [],
      calendarSources: [
        { id: 'cal-family-test', name: 'Familie', type: 'google_ics', enabled: true, color: '#2563eb' },
        { id: 'cal-holidays', name: 'Feiertage in Deutschland', type: 'google_ics', enabled: true, color: '#10b981' },
        { id: 'cal-birthdays', name: 'Geburtstage', type: 'google_oauth', enabled: true, color: '#ec4899' },
        { id: 'wu-test-1', name: 'Stundenplan Lina', type: 'webuntis', enabled: true, color: '#10b981' },
      ],
      calendarEvents: [
        {
          id: 'kiosk-holiday-today',
          sourceId: 'cal-holidays',
          sourceName: 'Feiertage in Deutschland',
          sourceType: 'google_ics',
          title: 'Tag der offenen Tür (Feiertag)',
          start: todayKey,
          end: tomorrowKey,
          allDay: true,
          color: '#10b981',
        },
        {
          id: 'kiosk-birthday-today',
          sourceId: 'cal-birthdays',
          sourceName: 'Geburtstage',
          sourceType: 'google_oauth',
          title: 'Oma Hilde',
          start: todayKey,
          end: tomorrowKey,
          allDay: true,
          color: '#ec4899',
        },
        {
          id: 'kiosk-today-past',
          sourceId: 'cal-family-test',
          sourceName: 'Familie',
          sourceType: 'google_ics',
          title: 'Frühstück vorbei',
          start: localIso(now, 0, 1),
          end: localIso(now, 0, 2),
          color: '#2563eb',
        },
        {
          id: 'kiosk-today-1',
          sourceId: 'cal-family-test',
          sourceName: 'Familie',
          sourceType: 'google_ics',
          title: 'Zahnarzt heute',
          start: todayKey,
          end: tomorrowKey,
          allDay: true,
          color: '#2563eb',
        },
        {
          id: 'kiosk-tomorrow-allday',
          sourceId: 'cal-family-test',
          sourceName: 'Familie',
          sourceType: 'google_ics',
          title: 'Wandertag morgen',
          start: tomorrowKey,
          end: localKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2)),
          allDay: true,
          color: '#06b6d4',
        },
        {
          id: 'kiosk-tomorrow-timed',
          sourceId: 'cal-family-test',
          sourceName: 'Familie',
          sourceType: 'google_ics',
          title: 'Elternabend morgen',
          start: localIso(tomorrow, 18, 30),
          end: localIso(tomorrow, 20, 0),
          color: '#f59e0b',
        },
        {
          id: 'wu-lesson-1',
          sourceId: 'wu-test-1',
          sourceName: 'Stundenplan Lina',
          sourceType: 'webuntis',
          title: 'Mathe',
          start: localIso(tomorrow, 8, 0),
          end: localIso(tomorrow, 8, 45),
          color: '#10b981',
          meta: {
            entryType: 'lesson',
            subject: 'Mathe',
            code: 'irregular',
            room: 'B204',
            originalRoom: 'A101',
            teacher: 'MUE',
            originalTeacher: 'SCH',
            substText: 'Vertretung im Nebengebäude',
          },
        },
      ],
      webUntisData: [
        {
          sourceId: 'wu-test-1',
          sourceName: 'Stundenplan Lina',
          syncedAt: now.toISOString(),
          rangeStart: todayKey,
          rangeEnd: tomorrowKey,
          homeworks: [],
          exams: [],
          messages: [
            {
              id: 'kiosk-msg-1',
              sourceId: 'wu-test-1',
              sourceName: 'Stundenplan Lina',
              date: todayKey,
              targetDates: [],
              subject: 'Turnhalle gesperrt',
              body: 'Bitte Hallenschuhe für die Ausweichhalle mitbringen.',
              sender: 'Sekretariat',
              unread: true,
            },
          ],
          absences: [],
          classbookEntries: [],
          capabilities: { homeworks: 'ok', exams: 'ok', messages: 'ok', absences: 'ok', classbook: 'ok' },
        },
      ],
      stats: { totalDevices: 0, onlineDevices: 0, servicesUp: 0, smartHomeCount: 0, lightsOn: 0 },
    };

    await page.route('**/api/snapshot', (r) => r.fulfill({ json: mockSnapshot }));
    await page.route('**/api/events', (r) =>
      r.fulfill({
        contentType: 'text/event-stream',
        body: `retry: 600000\nevent: snapshot\ndata: ${JSON.stringify(mockSnapshot)}\n\n`,
      })
    );

    await open(page, { width: 1366, height: 768 }, { preset: 'card_board', nav: 'left', colorMode: 'light' }, auditWeather());
    await page.getByTestId('shell-toolbar-trigger').click();
    await page.getByTestId('toolbar-drawer-kiosk').click();

    const screensaver = page.getByTestId('screensaver-kiosk');
    await expect(screensaver).toBeVisible();

    // Keine großen Kasten-Blöcke oben im Bildschirmschoner
    await expect(page.getByTestId('screensaver-school-area')).toHaveCount(0);

    // Verbleibende heutige Familientermine (ganztägig bleibt sichtbar, vergangener ausgeblendet) + Vorschau auf morgen (keine Feiertage/Geburtstage)
    const eventItems = page.getByTestId('screensaver-event-item');
    await expect(eventItems).toHaveCount(3);
    await expect(eventItems.nth(0)).toContainText('Heute');
    await expect(eventItems.nth(0)).toContainText('Zahnarzt heute');
    await expect(eventItems.nth(1)).toContainText('Morgen');
    await expect(eventItems.nth(1)).toContainText('Wandertag morgen');
    await expect(eventItems.nth(2)).toContainText('Morgen');
    await expect(eventItems.nth(2)).toContainText('Elternabend morgen');
    await expect(page.getByTestId('screensaver-events')).not.toContainText('Frühstück vorbei');
    await expect(page.getByTestId('screensaver-events')).not.toContainText('Oma Hilde');

    // Kompaktes heutiges Stundenplan-Highlight in der ruhigen Liste links unten
    const schoolItem = page.getByTestId('screensaver-school-item');
    await expect(schoolItem).toHaveCount(1);
    await expect(schoolItem.first()).toContainText('Mathe');
    await expect(schoolItem.first()).toContainText('B204');
    await expect(schoolItem.first()).toContainText('A101');
    await expect(schoolItem.first()).toContainText('MUE');
    await expect(schoolItem.first()).toContainText('Vertretung im Nebengebäude');

    // Kompakter heutiger Tageshinweis in der ruhigen Liste links unten
    const msgItem = page.getByTestId('screensaver-message');
    await expect(msgItem).toHaveCount(1);
    await expect(msgItem.first()).toContainText('Turnhalle gesperrt');

    // Feiertage & Geburtstage separat dezent nahe dem Datum unten rechts
    const specialDays = page.getByTestId('screensaver-special-day');
    await expect(specialDays).toHaveCount(2);
    await expect(page.getByTestId('screensaver-special-days')).toContainText('Tag der offenen Tür');
    await expect(page.getByTestId('screensaver-special-days')).toContainText('Oma Hilde');

    // Große Fläche oben bleibt frei & keine Überlappung mit Wetter/Uhrzeit/Datum rechts unten
    const layoutCheck = await page.evaluate(() => {
      const clock = document.querySelector('.oh-screensaver-clock-block')!.getBoundingClientRect();
      const events = document.querySelector('[data-testid="screensaver-events"]')!.getBoundingClientRect();
      const intersects = (a: DOMRect, b: DOMRect) =>
        a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      return {
        eventsTop: Math.round(events.top),
        eventsHitClock: intersects(events, clock),
      };
    });
    expect(layoutCheck.eventsTop).toBeGreaterThan(250);
    expect(layoutCheck.eventsHitClock).toBe(false);

    // Dezente Profil-Anzeige unten rechts oberhalb des Profilwechsel-Hinweises
    const kioskProfileBadge = page.getByTestId('screensaver-active-profile');
    await expect(kioskProfileBadge).toBeVisible();
    await expect(kioskProfileBadge).toHaveAttribute('data-profile-id', 'profile-admin');
    await expect(kioskProfileBadge).toContainText('Angemeldet:');
    await expect(kioskProfileBadge).toContainText('Norman Admin');

    // Passwortfreier Exit direkt in den Profilwechsel
    await screensaver.click();
    await expect(screensaver).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: /Profil auswählen|Select profile/i })).toBeVisible();
  });

  test('Bildschirmschoner-Kiosk: maximal 2/3 Bildschirmhöhe (oberes Drittel frei) & echte Alle-Sicht auch aus Kinderprofil', async ({ page }) => {
    const now = new Date();
    const localIso = (d: Date, hour: number, min = 0) =>
      new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour, min, 0, 0).toISOString();
    const localKey = (d: Date) =>
      `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const todayKey = localKey(now);
    const tomorrowKey = localKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));

    const familySources = [
      { id: 'cal-family-test', name: 'Familie', type: 'google_ics', enabled: true, color: '#2563eb' },
      { id: 'wu-test-1', name: 'Stundenplan Lina', type: 'webuntis', enabled: true, color: '#10b981' },
    ];
    const familyEvents = [
      ...Array.from({ length: 8 }, (_, idx) => ({
        id: `kiosk-full-${idx}`,
        sourceId: 'cal-family-test',
        sourceName: 'Familie',
        sourceType: 'google_ics',
        title: `Familientermin ${idx + 1}`,
        start: localIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1), 8 + idx, 0),
        end: localIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1), 8 + idx, 45),
        color: '#2563eb',
      })),
      {
        id: 'wu-lesson-full',
        sourceId: 'wu-test-1',
        sourceName: 'Stundenplan Lina',
        sourceType: 'webuntis',
        title: 'Englisch',
        start: localIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1), 10, 0),
        end: localIso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1), 10, 45),
        color: '#10b981',
        meta: { entryType: 'lesson', subject: 'Englisch', code: 'cancelled' },
      },
    ];
    const familyWebUntis = [
      {
        sourceId: 'wu-test-1',
        sourceName: 'Stundenplan Lina',
        syncedAt: now.toISOString(),
        rangeStart: todayKey,
        rangeEnd: tomorrowKey,
        homeworks: [],
        exams: [],
        messages: Array.from({ length: 4 }, (_, idx) => ({
          id: `kiosk-msg-full-${idx}`,
          sourceId: 'wu-test-1',
          sourceName: 'Stundenplan Lina',
          date: todayKey,
          targetDates: [],
          subject: `Schulhinweis ${idx + 1}`,
          body: `Details zu Hinweis ${idx + 1}`,
          sender: 'Sekretariat',
          unread: true,
        })),
        absences: [],
        classbookEntries: [],
        capabilities: { homeworks: 'ok', exams: 'ok', messages: 'ok', absences: 'ok', classbook: 'ok' },
      },
    ];

    // Simuliert eingeschränktes Kinderprofil: eigene calendarEvents sind leer, aber familyCalendarData enthält die Alle-Sicht
    const kidScopedSnapshot = {
      mode: 'live',
      scan: { running: false, phase: 'done', percent: 100, warnings: [] },
      devices: [],
      services: [],
      smartHome: [],
      hueScenes: [],
      automations: [],
      automationLogs: [],
      history: [],
      calendarSources: [],
      calendarEvents: [],
      webUntisData: [],
      familyCalendarData: {
        calendarSources: familySources,
        calendarEvents: familyEvents,
        webUntisData: familyWebUntis,
      },
      stats: {
        totalDevices: 0,
        onlineDevices: 0,
        untrustedDevices: 0,
        smartHomeCount: 0,
        activeLights: 0,
        powerDrawW: 0,
        solarGenW: 0,
        dashboardsCount: 0,
        webServicesCount: 0,
        upcomingEventsCount: 0,
        avgLatencyMs: 0,
      },
    };

    await page.route('**/api/snapshot', (r) => r.fulfill({ json: kidScopedSnapshot }));
    await page.route('**/api/events', (r) =>
      r.fulfill({
        contentType: 'text/event-stream',
        body: `retry: 600000\nevent: snapshot\ndata: ${JSON.stringify(kidScopedSnapshot)}\n\n`,
      })
    );

    await open(page, { width: 1920, height: 1080 }, { preset: 'card_board', nav: 'left', colorMode: 'dark' }, auditWeather());
    await page.getByTestId('shell-toolbar-trigger').click();
    await page.getByTestId('toolbar-drawer-kiosk').click();

    await expect(page.getByTestId('screensaver-kiosk')).toBeVisible();
    // Alle 8 Familientermine, 1 Stundenplan-Entfall und alle 4 Schulhinweise (keine 3er-Kappung!) sind sichtbar
    await expect(page.getByTestId('screensaver-event-item')).toHaveCount(8);
    await expect(page.getByTestId('screensaver-school-item')).toHaveCount(1);
    await expect(page.getByTestId('screensaver-message')).toHaveCount(4);

    // Linke Spalte nutzt maximal die unteren 2/3 der Bildschirmhöhe (oberes Drittel bleibt frei), ohne Clock-Überlappung
    const twoThirdsCheck = await page.evaluate(() => {
      const events = document.querySelector('[data-testid="screensaver-events"]') as HTMLElement;
      const clock = document.querySelector('.oh-screensaver-clock-block') as HTMLElement;
      const eRect = events.getBoundingClientRect();
      const cRect = clock.getBoundingClientRect();
      const style = getComputedStyle(events);
      const intersects = eRect.left < cRect.right && eRect.right > cRect.left && eRect.top < cRect.bottom && eRect.bottom > cRect.top;
      return {
        top: Math.round(eRect.top),
        height: Math.round(eRect.height),
        viewportHeight: window.innerHeight,
        overflowY: style.overflowY,
        intersects,
      };
    });
    expect(twoThirdsCheck.height).toBeGreaterThan(560);
    expect(twoThirdsCheck.height).toBeLessThanOrEqual(Math.ceil((twoThirdsCheck.viewportHeight * 2) / 3));
    expect(twoThirdsCheck.top).toBeGreaterThanOrEqual(Math.floor(twoThirdsCheck.viewportHeight / 3) - 2);
    expect(twoThirdsCheck.overflowY).toBe('auto');
    expect(twoThirdsCheck.intersects).toBe(false);
  });

  test('Gerätebezogene Shell-Wahl: lokaler Wechsel ohne Admin-Write, überlebt Reload & beeinflusst kein anderes Gerät', async ({ browser }) => {
    let settingsPutCount = 0;
    const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'de-DE' });
    const pageA = await ctxA.newPage();
    await pageA.route('**/api/settings', async (route) => {
      if (route.request().method() === 'PUT') {
        settingsPutCount += 1;
      }
      await route.continue();
    });

    // Gerät A startet mit Server-Standard (card_board, light, left) ohne Admin-Entsperrung
    await open(pageA, { width: 1440, height: 900 }, undefined, auditWeather());
    await expect(pageA.locator('html')).toHaveAttribute('data-theme-preset', 'card_board');
    await expect(pageA.locator('html')).toHaveAttribute('data-color-mode', 'light');

    // Im Card-Board-Rechts-Drawer lokal auf Dunkel + OneHome Klassisch umschalten
    await pageA.getByTestId('shell-toolbar-trigger').click();
    const drawerA = pageA.getByTestId('shell-toolbar-drawer');
    await expect(drawerA.getByTestId('toolbar-device-appearance')).toBeVisible();
    await drawerA.getByTestId('device-color-dark').click();
    await drawerA.getByTestId('device-shell-classic').click();
    await expect(pageA.locator('html')).toHaveAttribute('data-theme-preset', 'classic');
    await expect(pageA.locator('html')).toHaveAttribute('data-color-mode', 'dark');
    expect(settingsPutCount).toBe(0);

    // Reload auf Gerät A: lokale Auswahl bleibt erhalten, obwohl Server weiterhin card_board/light liefert
    await pageA.reload({ waitUntil: 'domcontentloaded' });
    await expect(pageA.locator('html')).toHaveAttribute('data-theme-preset', 'classic');
    await expect(pageA.locator('html')).toHaveAttribute('data-color-mode', 'dark');

    // Unabhängiges Gerät B im eigenen Browser-Kontext bleibt beim unveränderten Server-Standard (card_board/light)
    const ctxB = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'de-DE' });
    const pageB = await ctxB.newPage();
    await open(pageB, { width: 1366, height: 768 }, undefined, auditWeather());
    await expect(pageB.locator('html')).toHaveAttribute('data-theme-preset', 'card_board');
    await expect(pageB.locator('html')).toHaveAttribute('data-color-mode', 'light');
    await ctxB.close();

    // Auf Gerät A über das Portal-Menü zu Swiss Grid wechseln und danach wieder auf Server-Standard zurücksetzen
    await pageA.getByTestId('device-appearance-trigger').click();
    const popoverA = pageA.getByTestId('device-appearance-popover');
    await expect(popoverA).toBeVisible();
    await popoverA.getByTestId('device-shell-swiss_grid').click();
    await expect(pageA.locator('html')).toHaveAttribute('data-theme-preset', 'swiss_grid');

    await pageA.getByTestId('device-appearance-trigger').click();
    await expect(popoverA).toBeVisible();
    await popoverA.getByTestId('device-appearance-reset').click();
    await expect(pageA.locator('html')).toHaveAttribute('data-theme-preset', 'card_board');
    await expect(pageA.locator('html')).toHaveAttribute('data-color-mode', 'light');
    expect(settingsPutCount).toBe(0);
    await ctxA.close();
  });

  test('Eingebetteter Proxy-Browser: externe Webseite öffnet im Web-Proxy mit >= 44px Toolbar ohne Doppel-Scrollbar', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });

    // SSE-Snapshot-Push für diesen Test deaktivieren, damit unser injizierter Dienst im Snapshot bleibt
    await page.route('**/api/events', (r) => r.abort());

    // Externen Dienst im Snapshot einspielen (CommandPalette liest snapshot.services)
    await page.route('**/api/snapshot**', async (route) => {
      const res = await route.fetch();
      const json = await res.json();
      json.services = [
        ...(Array.isArray(json.services) ? json.services : []),
        {
          id: 'svc-ext-demo',
          name: 'Demo Webportal',
          url: 'https://demo.example.org/start',
          category: 'Web',
          status: 'online',
          tags: ['web', 'demo'],
          canEmbed: true,
        },
      ];
      await route.fulfill({ response: res, body: JSON.stringify(json) });
    });

    await page.route('**/api/settings', async (route) => {
      if (route.request().method() !== 'GET') {
        await route.continue();
        return;
      }
      const res = await route.fetch();
      const json = await res.json();
      json.dashboardPrefs = {
        ...json.dashboardPrefs,
        designPreset: 'card_board',
        navLayout: 'left',
        colorMode: 'light',
      };
      await route.fulfill({ response: res, body: JSON.stringify(json) });
    });

    await page.route('**/api/weather**', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, weather: auditWeather() }),
      })
    );

    await page.route('**/api/lan-proxy/**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><html><head><title>Demo Portal Start</title><script>
          window.addEventListener('load', function () {
            try {
              window.parent.postMessage({ type: 'oh-embedded-nav', url: 'https://demo.example.org/start', title: 'Demo Portal Start' }, window.location.origin);
            } catch (e) {}
          });
        </script></head><body><h1>Demo Portal</h1></body></html>`,
      });
    });

    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    const gate = page.getByRole('dialog', { name: /Profil auswählen|Select profile/i });
    await expect(gate).toBeVisible({ timeout: 10_000 });
    await gate.getByRole('button', { name: /Norman Admin/ }).first().click();
    await expect(gate).toBeHidden({ timeout: 10_000 });
    await expect(page.locator('[data-shell="card-board"]')).toBeVisible({ timeout: 10_000 });

    // Über Befehlspalette (Ctrl+K) nach dem externen Dienst suchen und eingebettet öffnen
    const palette = page.getByRole('dialog', { name: /Befehlspalette|Command Palette/i });
    const searchInput = palette.getByRole('textbox');
    // Der Profilwechsel lädt danach noch Snapshot und Einstellungen nach; das schließt eine schon offene Palette wieder.
    // Erst warten, bis das Profil in der Kopfzeile steht, und Öffnen, Suchen und Klicken als eine Einheit wiederholen.
    await expect(page.getByText('Norman Admin').first()).toBeVisible({ timeout: 10_000 });
    await expect(async () => {
      if (!(await searchInput.isVisible())) {
        await page.keyboard.press('Control+k');
      }
      await searchInput.fill('Demo Webportal', { timeout: 2_000 });
      await palette.getByRole('button', { name: /Demo Webportal/ }).first().click({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });

    const viewer = page.getByTestId('embedded-web-viewer');
    await expect(viewer).toBeVisible();
    await expect(viewer).toContainText('Web-Proxy');

    const iframe = viewer.locator('iframe');
    await expect(iframe).toHaveAttribute('src', /\/api\/lan-proxy\/.+\/start/);

    // Touch-Targets >= 44px prüfen
    for (const id of [
      'embedded-back',
      'embedded-forward',
      'embedded-reload',
      'embedded-proxy-toggle',
      'embedded-open-external',
      'embedded-close',
    ]) {
      const box = await page.getByTestId(id).boundingBox();
      expect(box, `boundingBox for ${id}`).not.toBeNull();
      expect(box!.height, `height >= 44 for ${id}`).toBeGreaterThanOrEqual(44);
    }

    // Kein horizontales Überlaufen und keine äußere Dokument-Scrollbar
    const overflow = await page.evaluate(() => ({
      x: document.documentElement.scrollWidth - window.innerWidth,
      y: document.documentElement.scrollHeight - window.innerHeight,
    }));
    expect(overflow.x).toBeLessThanOrEqual(1);
    expect(overflow.y).toBeLessThanOrEqual(1);

    // Umschalten Direkt <-> Proxy
    await page.getByTestId('embedded-proxy-toggle').click();
    await expect(iframe).toHaveAttribute('src', 'https://demo.example.org/start');
    await page.getByTestId('embedded-proxy-toggle').click();
    await expect(iframe).toHaveAttribute('src', /\/api\/lan-proxy\/.+\/start/);

    // A script of the proxied page reaches into OneHome's head: its icon does not stay
    const icons = () =>
      page.evaluate(() =>
        Array.from(document.head.querySelectorAll('link[rel~="icon"], link[rel~="apple-touch-icon"]')).map((l) =>
          l.getAttribute('href')
        )
      );
    const own = await icons();
    await page.evaluate(() => {
      document.head.querySelector('link[rel="icon"]')!.setAttribute('href', 'https://demo.example.org/changed.ico');
      const link = document.createElement('link');
      link.rel = 'shortcut icon';
      link.href = 'https://demo.example.org/added.ico';
      document.head.appendChild(link);
    });
    await expect.poll(icons).toEqual(own);

    // Schließen kehrt sauber zur Anwendung zurück
    await page.getByTestId('embedded-close').click();
    await expect(viewer).toHaveCount(0);
  });

  test('Card Board Essensplan: geplante Bilder (inkl. Rezeptbuch-Match & Fallback), Quick-Add, Aktionen & Woche/Monat ohne Scrollen', async ({ page }) => {
    const now = new Date();
    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12, 0, 0);
    const tomorrowKey = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
    const tinyPng =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

    const savedRecipes = [
      {
        id: 'rec-curry',
        title: 'Linsen-Curry',
        ingredients: ['200 g Linsen', '1 Dose Kokosmilch'],
        instructions: 'Alles 20 Min. köcheln.',
        prepTime: '25 min',
        servings: '4',
        imageUrl: tinyPng,
      },
    ];

    await page.route('**/api/events', (r) => r.abort());
    await page.route('**/broken-meal-img.png', (r) => r.fulfill({ status: 404, body: 'not found' }));
    await page.route('**/api/recipes', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, recipes: savedRecipes }),
      })
    );
    await page.route('**/api/hub', async (route) => {
      if (route.request().method() !== 'GET') {
        await route.continue();
        return;
      }
      const res = await route.fetch();
      const json = await res.json();
      json.savedRecipes = savedRecipes;
      json.mealCalendar = {
        [todayKey]: {
          breakfast: 'Porridge',
          lunch: 'Linsen-Curry',
          dinner: 'Pasta Pomodoro',
          ingredients: ['500 g Pasta', '400 g Tomaten'],
          recipes: {
            breakfast: {
              title: 'Porridge',
              ingredients: ['Haferflocken'],
              instructions: '',
              imageUrl: `${srv.baseUrl}/broken-meal-img.png`,
            },
            dinner: {
              title: 'Pasta Pomodoro',
              ingredients: ['500 g Pasta', '400 g Tomaten'],
              instructions: 'Nudeln kochen.',
              prepTime: '20 min',
              servings: '4',
              imageUrl: tinyPng,
            },
          },
        },
      };
      await route.fulfill({ response: res, body: JSON.stringify(json) });
    });

    await open(page, { width: 1366, height: 768 }, { preset: 'card_board', nav: 'left', colorMode: 'light' }, auditWeather());

    // Admin-Session über den Einstellungen-Dialog entsperren, damit canEditMeals & canEditShopping aktiv sind
    await page.getByTestId('shell-toolbar-trigger').click();
    await page.getByTestId('toolbar-drawer-settings').click();
    await page.locator('input[type="password"]:visible').first().fill(PASSWORD);
    await page.getByRole('button', { name: /entsperren|unlock/i }).first().click();
    await expect(page.locator('input[type="password"]:visible')).toHaveCount(0);

    await page.getByTestId('shell-nav-meals').click();

    await expect(page.getByTestId('meals-week-cards')).toBeVisible();
    await expect(page.getByTestId('meals-next-week-card')).toBeVisible();

    // 1. Bilder: direkt eingebettetes Rezeptbild (Abends) + via Rezeptbuch aufgelöstes Bild (Mittags) + sauberer Fallback (Morgens 404)
    const dinnerCard = page.getByTestId(`meal-slot-card-${todayKey}-dinner`);
    await expect(dinnerCard.getByTestId('meal-thumbnail-img')).toBeVisible();
    await expect(dinnerCard).toContainText('20 min');
    await expect(dinnerCard).toContainText('2 Zut.');

    const lunchCard = page.getByTestId(`meal-slot-card-${todayKey}-lunch`);
    await expect(lunchCard.getByTestId('meal-thumbnail-img')).toBeVisible();
    await expect(lunchCard).toContainText('25 min');

    const breakfastCard = page.getByTestId(`meal-slot-card-${todayKey}-breakfast`);
    await expect(breakfastCard.getByTestId('meal-thumbnail-fallback')).toBeVisible();

    // 2. Tages- und Slot-Aktionen vorhanden mit >= 44px Touch-Höhe
    for (const testId of [
      `meal-day-shopping-${todayKey}`,
      `meal-day-edit-${todayKey}`,
      `meal-slot-cook-${todayKey}-dinner`,
      `meal-slot-clear-${todayKey}-dinner`,
    ]) {
      const el = page.getByTestId(testId);
      await expect(el).toBeVisible();
      expect((await el.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }

    // 3. Kein äußerer Scroll bei 1366×768 trotz belegter Bilder, Metadaten & Aktionen
    const overflow = await page.evaluate(() => ({
      doc: document.documentElement.scrollHeight - window.innerHeight,
      main: (() => {
        const m = document.getElementById('onehome-main');
        return m ? m.scrollHeight - m.clientHeight : 0;
      })(),
    }));
    expect(overflow.doc).toBeLessThanOrEqual(1);
    expect(overflow.main).toBeLessThanOrEqual(2);

    // 4. Leerer Slot öffnet Quick-Add Portal-Dialog inkl. Rezeptbuch-Vorschlag mit Bild & Chefkoch-Sprung
    const emptySlot = page.getByTestId(`meal-slot-empty-${tomorrowKey}-dinner`);
    if (await emptySlot.isVisible().catch(() => false)) {
      await emptySlot.click();
      const quickDialog = page.getByRole('dialog', { name: /Mahlzeit einplanen|Plan meal/i });
      await expect(quickDialog).toBeVisible();
      await expect(quickDialog.getByTestId('cardboard-quick-add-input')).toBeVisible();
      await expect(quickDialog.getByRole('button', { name: /Linsen-Curry/ })).toBeVisible();
      await expect(quickDialog.getByRole('button', { name: /Auf Chefkoch suchen/ })).toBeVisible();
      await page.keyboard.press('Escape');
    }

    // 5. Tages-Editor enthält Zutatenfeld & "Tag leeren"
    await page.getByTestId(`meal-day-edit-${todayKey}`).click();
    await expect(page.getByTestId('cardboard-day-clear-all')).toBeVisible();
    await page.keyboard.press('Escape');

    // 6. Rezept-Modal bietet "Verschieben / Tauschen"
    await dinnerCard.getByRole('button', { name: /Pasta Pomodoro/ }).first().click();
    await expect(page.getByTestId('meal-modal-move-toggle')).toBeVisible();
    await page.getByTestId('meal-modal-move-toggle').click();
    await expect(page.getByTestId('meal-modal-move-panel')).toBeVisible();
    await page.keyboard.press('Escape');

    // 7. Woche <-> Monat Umschalter direkt in der Card-Board-Leiste
    await page.getByTestId('meals-view-month').click();
    await expect(page.getByTestId('meals-week-cards')).toHaveCount(0);
    await page.getByTestId('meals-view-week').click();
    await expect(page.getByTestId('meals-week-cards')).toBeVisible();
  });

  test('Kontextbezogener +-Button: ausgeblendet ohne Aktion, passende Direktaktion in Kalender, WebUntis, Rezepte & Einkauf/Vorrat', async ({ page }) => {
    const mockSources = [
      {
        id: 'gcal-family',
        name: 'Familie',
        type: 'google_oauth',
        enabled: true,
        visible: true,
        color: '#0ea5e9',
        googleCalendarId: 'primary',
      },
      {
        id: 'wu-test-1',
        name: 'WebUntis Lina',
        type: 'webuntis',
        enabled: true,
        visible: true,
        color: '#8b5cf6',
        url: 'https://demo.webuntis.com',
        school: 'demoschule',
      },
    ];
    let latestMockSnapshot: Record<string, unknown> | null = null;
    await page.route('**/api/snapshot**', async (route) => {
      const res = await route.fetch();
      const json = (await res.json()) as Record<string, unknown>;
      const existing = Array.isArray(json.calendarSources) ? (json.calendarSources as Array<{ id: string }>) : [];
      const merged = [...existing.filter((s) => !mockSources.some((m) => m.id === s.id)), ...mockSources];
      json.calendarSources = merged;
      latestMockSnapshot = json;
      await route.fulfill({ response: res, body: JSON.stringify(json) });
    });
    await page.route('**/api/events', async (route) => {
      if (latestMockSnapshot) {
        await route.fulfill({
          contentType: 'text/event-stream',
          body: `retry: 600000\nevent: snapshot\ndata: ${JSON.stringify(latestMockSnapshot)}\n\n`,
        });
      } else {
        await route.abort();
      }
    });
    await page.route('**/api/hue/refresh**', (r) => r.fulfill({ json: { ok: false } }));
    // The source only exists in the mocked snapshot; the server decides which calendars are writable
    await page.route('**/api/calendars/writable', (r) =>
      r.fulfill({ json: { ok: true, calendars: [{ id: 'gcal-family', name: 'Familie', kind: 'family' }] } })
    );

    await open(page, { width: 1366, height: 768 }, { preset: 'card_board', nav: 'left', colorMode: 'light' }, auditWeather());

    // Admin entsperren, damit Schreibaktionen (Essen, Einkauf, Vorrat) aktiv sind
    await page.getByTestId('shell-toolbar-trigger').click();
    await page.getByTestId('toolbar-drawer-settings').click();
    await page.locator('input[type="password"]:visible').first().fill(PASSWORD);
    await page.getByRole('button', { name: /entsperren|unlock/i }).first().click();
    await expect(page.locator('input[type="password"]:visible')).toHaveCount(0);

    // 1. Auf Ansichten ohne Hinzufüge-Aktion komplett ausgeblendet
    for (const navId of ['shell-nav-overview', 'shell-nav-transit', 'shell-nav-media']) {
      await page.getByTestId(navId).click();
      await expect(page.getByTestId('shell-fab')).toHaveCount(0);
    }

    // 2. Kalender -> Termin hinzufügen (>= 48×48 px Touch-Target, öffnet kein Quick-Jump-Menü)
    await page.getByTestId('shell-nav-calendars').click();
    const fab = page.getByTestId('shell-fab');
    await expect(fab).toBeVisible();
    await expect(fab).toHaveAttribute('data-fab-action', 'calendar-new-event');
    await expect(fab).toHaveAttribute('aria-label', 'Termin hinzufügen');
    const calBox = (await fab.boundingBox())!;
    expect(calBox.width).toBeGreaterThanOrEqual(48);
    expect(calBox.height).toBeGreaterThanOrEqual(48);

    // 3. WebUntis -> Nachricht an Lehrer (öffnet Entwurfs-Dialog)
    await page.getByTestId('shell-nav-timetables').click();
    await expect(fab).toHaveAttribute('data-fab-action', 'webuntis-new-message');
    await expect(fab).toHaveAttribute('aria-label', 'Nachricht an Lehrer');
    await fab.click();
    await expect(page.getByTestId('webuntis-compose-dialog')).toBeVisible();
    await expect(page.getByRole('dialog', { name: /Befehlspalette|Command Palette/i })).toHaveCount(0);
    await page.keyboard.press('Escape');

    // 4. Essen & Rezepte -> Rezept hinzufügen (wechselt zu Rezepte & öffnet Formular)
    await page.getByTestId('shell-nav-meals').click();
    await expect(fab).toHaveAttribute('data-fab-action', 'meals-new-recipe');
    await expect(fab).toHaveAttribute('aria-label', 'Rezept hinzufügen');
    await fab.click();
    await expect(page.getByTestId('new-recipe-form')).toBeVisible();

    // 5. Einkaufsliste -> Eintrag hinzufügen (fokussiert Eingabefeld)
    await page.getByTestId('shell-nav-shopping').click();
    await expect(fab).toHaveAttribute('data-fab-action', 'shopping-add-item');
    await expect(fab).toHaveAttribute('aria-label', 'Eintrag hinzufügen');
    await fab.click();
    await expect(page.getByTestId('shopping-add-input')).toBeFocused();

    // 6. Warenbestand -> Zutat hinzufügen
    await page.getByRole('tab', { name: /Warenbestand|Pantry/i }).click();
    await expect(fab).toHaveAttribute('data-fab-action', 'inventory-add-item');
    await expect(fab).toHaveAttribute('aria-label', 'Zutat hinzufügen');

    // 7. Mobile Viewport: schwebender FAB >= 52×52 px und sauberer Bottom-Abstand
    await page.setViewportSize({ width: 390, height: 844 });
    const mobileFab = page.getByTestId('shell-fab');
    await expect(mobileFab).toBeVisible();
    const mobileBox = (await mobileFab.boundingBox())!;
    expect(mobileBox.width).toBeGreaterThanOrEqual(52);
    expect(mobileBox.height).toBeGreaterThanOrEqual(52);
    await expect(page.locator('.shell-card-tabs')).toHaveAttribute('data-has-fab', 'true');
  });

  test('Wetter-Statusleiste in Swiss & Classic, Produktkatalog-Filter, Media-Player-Split, YouTube-Fehler & verschiebbarer Miniplayer', async ({ page }) => {
    // 1. Swiss Grid & Classic: Wetter-Pill nutzt Shell-Tokens (--oh-* / --radius-*), keine doppelte Wetter-Kachel, Mobile ohne doppeltes Logo
    await open(page, { width: 1440, height: 900 }, { preset: 'swiss_grid', nav: 'left', colorMode: 'dark' }, auditWeather());
    await expect(page.getByTestId('shell-weather')).toBeVisible();
    await expect(page.getByTestId('shell-weather')).toContainText('12°');
    await expect(page.getByTestId('shell-weather')).toHaveCSS('border-radius', '2px');
    expect((await page.getByTestId('shell-weather').boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(page.locator('[data-widget-id="weather"]')).toHaveCount(0);
    await page.getByTestId('shell-weather').click();
    await expect(page.getByTestId('weather-overlay')).toBeVisible();
    await page.keyboard.press('Escape');

    await page.setViewportSize({ width: 390, height: 844 });
    const swissBurger = page.locator('.oh-mobile-trigger').first();
    await expect(swissBurger).toBeVisible();
    expect((await swissBurger.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(page.locator('.oh-header .oh-header-brand-logo').filter({ visible: true })).toHaveCount(0);
    await swissBurger.click();
    await expect(page.getByTestId('mobile-drawer-brand-update')).toBeVisible();
    await page.getByRole('button', { name: 'Menü schließen' }).click();

    await open(page, { width: 1440, height: 900 }, { preset: 'classic', nav: 'top', colorMode: 'light' }, auditWeather(), { expectGate: false });
    await expect(page.getByTestId('shell-weather')).toBeVisible();
    await expect(page.getByTestId('shell-weather')).toContainText('12°');
    const classicRadius = await page.getByTestId('shell-weather').evaluate((el) => parseFloat(getComputedStyle(el).borderTopLeftRadius));
    expect(classicRadius).toBeGreaterThanOrEqual(8);
    await expect(page.locator('[data-widget-id="weather"]')).toHaveCount(0);

    await page.setViewportSize({ width: 390, height: 844 });
    const classicBurger = page.locator('.oh-mobile-trigger').first();
    await expect(classicBurger).toBeVisible();
    expect((await classicBurger.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(page.locator('.oh-header .oh-header-brand-logo').filter({ visible: true })).toHaveCount(0);
    await classicBurger.click();
    await expect(page.getByTestId('mobile-drawer-brand-update')).toBeVisible();
    await page.getByRole('button', { name: 'Menü schließen' }).click();

    // 2. Zurück ins Card Board: Produktkatalog Live-Suche & Kategorie-Filter
    await page.route('**/api/catalog', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          entries: [
            {
              id: 'cat-milk',
              name: 'Vollmilch',
              normalizedKey: 'vollmilch',
              defaultUnit: 'l',
              defaultLocation: 'Kühlschrank',
              defaultShelfLifeClass: 'chilled_14d',
              trackingMode: 'quantity',
              category: 'Milchprodukte',
            },
            {
              id: 'cat-pasta',
              name: 'Spaghetti',
              normalizedKey: 'spaghetti',
              defaultUnit: 'Packung',
              defaultLocation: 'Vorratsschrank',
              defaultShelfLifeClass: 'stable',
              trackingMode: 'quantity',
              category: 'Vorrat',
            },
          ],
        }),
      })
    );

    await open(page, { width: 1366, height: 768 }, { preset: 'card_board', nav: 'left', colorMode: 'dark' }, auditWeather(), { expectGate: false });
    await page.getByTestId('shell-nav-shopping').click();
    await page.getByRole('tab', { name: /Warenbestand|Pantry/i }).click();
    await page.getByTestId('catalog-toggle-btn').click();
    await expect(page.getByTestId('catalog-search-input')).toBeVisible();
    await expect(page.getByText('Vollmilch')).toBeVisible();
    await expect(page.getByText('Spaghetti')).toBeVisible();

    await page.getByTestId('catalog-search-input').fill('Milch');
    await expect(page.getByText('Vollmilch')).toBeVisible();
    await expect(page.getByText('Spaghetti')).toHaveCount(0);
    await page.getByTestId('catalog-search-clear').click();

    await page.getByTestId('catalog-category-Vorrat').click();
    await expect(page.getByText('Spaghetti')).toBeVisible();
    await expect(page.getByText('Vollmilch')).toHaveCount(0);
    await page.getByTestId('catalog-category-all').click();

    // 3. Media-Player: Suchleiste oben, kompakter Player links neben Bibliothek/Favoriten, YouTube-Stabilität & Fehler-UI
    await page.getByTestId('shell-nav-media').click();
    await expect(page.getByTestId('media-top-search-bar')).toBeVisible();
    const stageBox = (await page.getByTestId('media-player-stage').boundingBox())!;
    const libBox = (await page.getByTestId('media-library-panel').boundingBox())!;
    expect(stageBox.width).toBeLessThanOrEqual(500);
    expect(libBox.x).toBeGreaterThan(stageBox.x + stageBox.width - 5);

    // YouTube-Tab prüfen: Starter-Preset wählen, Referrer-Policy, playsinline & Fehlerbanner
    await page.route('**/*youtube.com/**', (r) =>
      r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<html><body>YT Mock</body></html>' })
    );
    await page.getByRole('tab', { name: 'YouTube' }).click();
    await page.getByRole('button', { name: /Lofi Girl Radio/i }).click();
    const ytIframe = page.getByTestId('media-player-stage').locator('iframe').first();
    await expect(ytIframe).toHaveAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    await expect(ytIframe).toHaveAttribute('src', /playsinline=1/);

    await page.evaluate(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: 'https://www.youtube.com',
          data: JSON.stringify({ event: 'onError', info: 150 }),
        })
      );
    });
    await expect(page.getByTestId('youtube-error-banner')).toBeVisible();
    await expect(page.getByTestId('youtube-retry-btn')).toBeVisible();

    // 4. Miniplayer: Prev/Next & Drag-Handle mit touch-action: none + Viewport-Clamp
    await page.getByTestId('youtube-retry-btn').click();
    await page.getByTestId('shell-nav-overview').click();
    const mini = page.getByTestId('media-miniplayer');
    await expect(mini).toBeVisible();
    await expect(page.getByTestId('miniplayer-prev')).toBeVisible();
    await expect(page.getByTestId('miniplayer-next')).toBeVisible();
    const handle = page.getByTestId('miniplayer-drag-handle');
    await expect(handle).toHaveCSS('touch-action', 'none');

    const beforeRect = (await mini.boundingBox())!;
    const hRect = (await handle.boundingBox())!;
    await page.mouse.move(hRect.x + hRect.width / 2, hRect.y + hRect.height / 2);
    await page.mouse.down();
    await page.mouse.move(hRect.x + hRect.width / 2 - 220, hRect.y + hRect.height / 2 - 140, { steps: 5 });
    await page.mouse.up();
    const afterRect = (await mini.boundingBox())!;
    expect(afterRect.x).toBeLessThan(beforeRect.x - 100);
    expect(afterRect.y).toBeLessThan(beforeRect.y - 60);
    expect(afterRect.x).toBeGreaterThanOrEqual(8);
    expect(afterRect.y).toBeGreaterThanOrEqual(8);
  });
});
