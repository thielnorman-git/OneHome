/**
 * Stundenpläne (WebUntis-Hub):
 * - Tabellarisches 5-Tage-Schulwochenraster (Mo–Fr) ohne Sa/So, mit Zeitspalte, TAGESINFO, Pausen,
 *   Status-Badges und Zeitlinie (`time-ticker`)
 * - Portal-Dropdown zur Stundenplan-Auswahl (`Alle`, 1, 2 oder 3 Kinder) synchron mit Rechts-Drawer
 * - Dynamische Spaltenteilung (`1` voll, `2` halbiert, `3` gedrittelt), `Schüler / Profile` & `Tag`
 * - Portal-Suche, Fehlzeiten-Popover ohne Layout-Shift, Prüfungen & Hausaufgaben.
 */
import { expect, test, type Page } from '@playwright/test';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { auditHub, auditSnapshot, auditWeather } from '../helpers/viewportAuditData.js';

const PASSWORD = 'Timetable!2026';
const pad = (n: number) => String(n).padStart(2, '0');
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

function mondayOfThisWeek(): Date {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

function buildSnapshot(options?: { multiChildren?: boolean }) {
  const snapshot = auditSnapshot() as ReturnType<typeof auditSnapshot> & {
    webUntisData: any[];
    calendarSources: any[];
    calendarEvents: any[];
  };
  const monday = mondayOfThisWeek();
  const day = (offset: number) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + offset);
    return isoDay(d);
  };
  const monKey = day(0);
  const extras = snapshot.webUntisData[0];
  const base = { sourceId: 'wu-test-1', sourceName: 'Stundenplan Lina', teachers: ['MUE'] };
  extras.homeworks = [
    { ...base, id: 'hw-old', subject: 'Altfach', text: 'Alte Aufgabe', dueDate: day(0), completed: true },
    { ...base, id: 'hw-new', subject: 'Neufach', text: 'Neue Aufgabe', dueDate: day(4), completed: false },
    { ...base, id: 'hw-mid', subject: 'Mittelfach', text: 'Mittlere Aufgabe', dueDate: day(2), completed: false },
  ];
  extras.exams = [
    { ...base, id: 'ex-old', subject: 'Altexamen', examDate: '2020-01-10', rooms: [], classes: [] },
    { ...base, id: 'ex-new', subject: 'Neuexamen', examDate: '2099-01-10', rooms: [], classes: [] },
  ];
  extras.absences = [
    { id: 'ab-1', sourceId: 'wu-test-1', sourceName: 'Stundenplan Lina', startDate: day(0), endDate: day(0), startTime: '08:00', endTime: '08:10', isLate: true, isExcused: false },
  ];

  if (options?.multiChildren) {
    snapshot.calendarSources.push(
      { id: 'wu-test-2', name: 'Stundenplan Max', type: 'webuntis', enabled: true, color: '#3b82f6', className: '7b' },
      { id: 'wu-test-3', name: 'Stundenplan Ben', type: 'webuntis', enabled: true, color: '#a855f7', className: '9c' }
    );
    snapshot.calendarEvents.push(
      {
        id: 'wu-max-mon-1',
        sourceId: 'wu-test-2',
        sourceName: 'Stundenplan Max',
        sourceType: 'webuntis',
        title: 'Physik',
        start: `${monKey}T08:00:00`,
        end: `${monKey}T08:45:00`,
        color: '#3b82f6',
        meta: { entryType: 'lesson', subject: 'Physik', teacher: 'BEC', room: 'PH1', code: 'regular' },
      },
      {
        id: 'wu-ben-mon-1',
        sourceId: 'wu-test-3',
        sourceName: 'Stundenplan Ben',
        sourceType: 'webuntis',
        title: 'Bio',
        start: `${monKey}T08:00:00`,
        end: `${monKey}T08:45:00`,
        color: '#a855f7',
        meta: { entryType: 'lesson', subject: 'Biologie', teacher: 'KRA', room: 'BI2', code: 'irregular', substText: 'Vertretung' },
      }
    );
  }
  return snapshot;
}

async function open(page: Page, baseUrl: string, options?: { multiChildren?: boolean }) {
  const snapshot = buildSnapshot(options);
  await page.route('**/api/weather**', (r) => r.fulfill({ json: { ok: true, weather: auditWeather() } }));
  await page.route('**/api/snapshot', (r) => r.fulfill({ json: snapshot }));
  await page.route('**/api/events', (r) =>
    r.fulfill({
      contentType: 'text/event-stream',
      body: `retry: 600000\nevent: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`,
    })
  );
  await page.goto(baseUrl);
  const gate = page.getByRole('dialog', { name: /Profil auswählen/ });
  await gate.getByRole('button', { name: /Verwaltung/ }).first().click();
  await page.getByLabel(/Administrator-Passwort/).fill(PASSWORD);
  await page.getByRole('button', { name: /Entsperren/ }).click();
  await expect(gate).toBeHidden();
  await page.getByRole('tab', { name: /^Stundenpläne/ }).first().click();
  await expect(page.getByTestId('absences-link')).toBeVisible();
}

let srv: IsolatedServer;

test.describe.serial('Stundenpläne: Mo–Fr-Raster, Portal-Plan-Dropdown, dynamische Teilung, Zeitlinie & HA', () => {
  test.beforeAll(async () => {
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: PASSWORD }),
        profiles: createTestProfilesFixture(),
        hub: auditHub(),
      },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  test('#53 Fehlzeiten-Link öffnet Ranking-Popover ohne Layout-Shift', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, srv.baseUrl);

    await expect(page.getByText('Pünktlichkeits- & Schul-Ranking')).toBeHidden();

    const link = page.getByTestId('absences-link');
    const linkBox = (await link.boundingBox())!;
    expect(linkBox.height).toBeGreaterThanOrEqual(44);

    const tabs = page.getByRole('button', { name: /^Wochenplan/ });
    const before = (await tabs.boundingBox())!;

    await link.click();
    await expect(page.getByTestId('absences-popover')).toBeVisible();
    await expect(page.getByText('Pünktlichkeits- & Schul-Ranking')).toBeVisible();
    const after = (await tabs.boundingBox())!;
    expect(after.y).toBe(before.y);

    await page.getByTestId('absences-popover-close').click();
    await expect(page.getByTestId('absences-popover')).toBeHidden();
  });

  test('#54 Zeitlinie mit Uhrzeit-Ticker im Mo–Fr-Raster am heutigen Tag, minütlich aktualisiert', async ({ page }) => {
    const monday = mondayOfThisWeek();
    monday.setHours(8, 20, 30, 0);
    await page.clock.install({ time: monday });
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, srv.baseUrl);

    const ticker = page.getByTestId('time-ticker');
    await expect(ticker).toHaveAttribute('data-time', '08:20');
    await expect(ticker).toHaveCSS('pointer-events', 'none');
    await page.clock.fastForward(60_000);
    await expect(ticker).toHaveAttribute('data-time', '08:21');
  });

  test('#54b Zeitlinie liegt in der Pause zwischen 08:00 und 09:00', async ({ page }) => {
    const monday = mondayOfThisWeek();
    monday.setHours(8, 54, 30, 0);
    await page.clock.install({ time: monday });
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, srv.baseUrl);

    const ticker = page.getByTestId('time-ticker');
    await expect(ticker).toHaveAttribute('data-time', '08:54');
    const y = (await ticker.boundingBox())!.y;
    const first = (await page.getByText('08:00', { exact: true }).first().boundingBox())!;
    const second = (await page.getByText('09:00', { exact: true }).first().boundingBox())!;
    expect(y).toBeGreaterThan(first.y);
    expect(y).toBeLessThan(second.y);
  });

  test('#56 Mo–Fr-Raster (5 Tage ohne Sa/So), Portal-Planauswahl (1/2/3 Teilspalten), Suche & Rechts-Drawer (1366×768)', async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await open(page, srv.baseUrl, { multiChildren: true });

    const matrix = page.getByTestId('timetable-week-matrix');
    await expect(matrix).toBeVisible();
    // Genau 5 Schultage (Mo–Fr), kein Samstag/Sonntag
    await expect(page.locator('[data-testid^="timetable-day-col-"]')).toHaveCount(5);
    await expect(page.getByTestId('timetable-dayinfo-row')).toBeVisible();
    await expect(page.getByTestId('timetable-break-row').first()).toBeVisible();

    // Genau ein vertikaler Scrollbereich: das Raster scrollt nicht selbst, die Kopfzeile bleibt stehen
    const main = page.locator('#onehome-main');
    const inner = await matrix.evaluate((m) =>
      Array.from(m.querySelectorAll('*')).filter(
        (el) => /(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight - el.clientHeight > 4
      ).length
    );
    expect(inner).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(1);
    await main.evaluate((m) => m.scrollTo(0, m.scrollHeight));
    const head = (await page.locator('[data-testid^="timetable-day-col-"]').first().boundingBox())!;
    const mainBox = (await main.boundingBox())!;
    expect(head.y).toBeGreaterThanOrEqual(mainBox.y - 1);
    expect(head.y).toBeLessThan(mainBox.y + 80);
    await main.evaluate((m) => m.scrollTo(0, 0));

    // Dynamische Teilung: 3 Pläne aktiv -> Drittelung (data-split-count="3")
    await expect(matrix).toHaveAttribute('data-split-count', '3');

    // Portal-Dropdown zur Stundenplan-Auswahl (>= 44×44 px)
    const sourceTrigger = page.getByTestId('timetable-source-dropdown-trigger');
    const sourceBox = (await sourceTrigger.boundingBox())!;
    expect(sourceBox.height).toBeGreaterThanOrEqual(44);
    expect(sourceBox.width).toBeGreaterThanOrEqual(44);

    await sourceTrigger.click();
    await expect(page.getByTestId('timetable-source-dropdown-menu')).toBeVisible();
    // Ben ausblenden -> 2 Pläne aktiv -> Halbierung (data-split-count="2")
    await page.getByTestId('timetable-source-toggle-wu-test-3').click();
    await expect(matrix).toHaveAttribute('data-split-count', '2');

    // Einzelnen Plan fokussieren -> volle Breite (data-split-count="1")
    await page.getByTestId('timetable-source-focus-wu-test-1').click();
    await expect(matrix).toHaveAttribute('data-split-count', '1');
    await expect(page.getByTestId('timetable-source-dropdown-menu')).toHaveCount(0);

    // Zurück auf Alle über Portal-Dropdown
    await sourceTrigger.click();
    await page.getByTestId('timetable-source-all').click();
    await expect(matrix).toHaveAttribute('data-split-count', '3');

    // KW-Navigation & Ansichts-Dropdown (`Schüler / Profile` & `Tag` bleiben erhalten)
    const kw = page.getByTestId('timetable-kw-active');
    const start = await kw.innerText();
    await page.getByTestId('week-next').click();
    await expect(kw).not.toHaveText(start);
    await page.getByTestId('week-prev').click();
    await expect(kw).toHaveText(start);

    // Klick auf Stunde öffnet Portal-Detaildialog
    await page.getByTestId('timetable-lesson-card').first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Wechsel auf Schüler / Profile und zurück auf Woche Mo–Fr
    await page.getByTestId('timetable-view-dropdown-trigger').click();
    await page.getByTestId('timetable-mode-profiles').click();
    await expect(page.getByTestId('timetable-profile-columns')).toBeVisible();
    await page.getByTestId('timetable-view-dropdown-trigger').click();
    await page.getByTestId('timetable-mode-week_matrix').click();
    await expect(matrix).toBeVisible();

    // Lupen-Suchfunktion (>= 44×44 px): Fokus, Treffer, Löschen, Escape
    const searchTrigger = page.getByTestId('timetable-search-trigger');
    const searchBox = (await searchTrigger.boundingBox())!;
    expect(searchBox.height).toBeGreaterThanOrEqual(44);
    expect(searchBox.width).toBeGreaterThanOrEqual(44);

    await searchTrigger.click();
    const searchPopover = page.getByTestId('timetable-search-popover');
    await expect(searchPopover).toBeVisible();
    const searchInput = page.getByTestId('timetable-search-input');
    await expect(searchInput).toBeFocused();
    await searchInput.fill('Neufach');
    await expect(page.getByTestId('timetable-search-hit').first()).toContainText('Neufach');
    await page.getByTestId('timetable-search-clear').click();
    await expect(searchInput).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(searchPopover).toHaveCount(0);

    // Rechts-Drawer (`ToolbarDrawerPortal`) mit synchronisiertem Filter & manuellem Sync
    await page.getByTestId('shell-toolbar-trigger').click();
    await expect(page.getByTestId('shell-toolbar-drawer')).toHaveAttribute('data-open', 'true');
    await expect(page.getByTestId('drawer-timetable-sync')).toBeVisible();
    await expect(page.getByTestId('drawer-timetable-source-all')).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('#55 Prüfungen & Hausaufgaben: neueste oben, Erledigtes abgesetzt', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, srv.baseUrl);
    await page.getByRole('button', { name: /^Prüfungen & HA/ }).click();

    const homework = page.getByTestId('homework-row');
    await expect(homework).toHaveCount(3);
    await expect(homework.nth(0)).toContainText('Neufach');
    await expect(homework.nth(1)).toContainText('Mittelfach');
    await expect(homework.nth(2)).toContainText('Altfach');
    await expect(homework.nth(2)).toHaveAttribute('data-done', 'true');
    await expect(homework.nth(0)).toHaveAttribute('data-done', 'false');
    await expect(homework.nth(2).getByText('Alte Aufgabe')).toHaveCSS('text-decoration-line', 'line-through');

    const exams = page.getByTestId('exam-row');
    await expect(exams).toHaveCount(2);
    await expect(exams.nth(0)).toContainText('Neuexamen');
    await expect(exams.nth(1)).toContainText('Altexamen');
    await expect(exams.nth(1)).toHaveAttribute('data-done', 'true');
    await expect(exams.nth(0)).toHaveAttribute('data-done', 'false');
  });
});
