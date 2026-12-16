/**
 * Stundenpläne: Fehlzeiten-Link neben den Kind-Umschaltern, Zeitlinie mit Uhrzeit-Ticker,
 * Prüfungen & Hausaufgaben (neueste oben, Erledigtes abgesetzt). Snapshot und Wetter sind gemockt.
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

function buildSnapshot() {
  const snapshot = auditSnapshot() as ReturnType<typeof auditSnapshot> & { webUntisData: any[] };
  const monday = mondayOfThisWeek();
  const day = (offset: number) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + offset);
    return isoDay(d);
  };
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
  return snapshot;
}

async function open(page: Page, baseUrl: string) {
  const snapshot = buildSnapshot();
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

test.describe.serial('Stundenpläne: Fehlzeiten-Link, Zeitlinie, Prüfungen & Hausaufgaben', () => {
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

  test('#53 Fehlzeiten-Link neben den Kind-Umschaltern, Widget klappt auf ohne den Stundenplan zu verschieben', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, srv.baseUrl);

    // keine eigene Box oberhalb der Stundenpläne
    await expect(page.getByText('Pünktlichkeits- & Schul-Ranking')).toBeHidden();

    const link = page.getByTestId('absences-link');
    const child = page.getByRole('main').getByRole('button', { name: /Lina/ }).first();
    const linkBox = (await link.boundingBox())!;
    const childBox = (await child.boundingBox())!;
    expect(linkBox.height).toBeGreaterThanOrEqual(44);
    expect(Math.abs(linkBox.y + linkBox.height / 2 - (childBox.y + childBox.height / 2))).toBeLessThan(30);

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

  test('#54 Zeitlinie mit Uhrzeit-Ticker am heutigen Tag, minütlich aktualisiert', async ({ page }) => {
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

  test('#54b Zeitlinie liegt in der Pause zwischen zwei Stunden', async ({ page }) => {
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

  test('#56 Pfeile links und rechts neben dem Raster blättern die Woche', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, srv.baseUrl);
    const kw = page.getByText(/^KW \d+$/).first();
    const start = await kw.innerText();
    const prev = page.getByTestId('week-prev');
    const next = page.getByTestId('week-next');
    const grid = (await page.getByText('Klick = Details').boundingBox())!;
    expect((await prev.boundingBox())!.x + (await prev.boundingBox())!.width).toBeLessThanOrEqual(grid.x);
    expect((await next.boundingBox())!.x).toBeGreaterThan(grid.x);
    await next.click();
    await expect(kw).not.toHaveText(start);
    await prev.click();
    await expect(kw).toHaveText(start);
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
