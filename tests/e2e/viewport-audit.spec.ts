/**
 * Viewport audit of all main views on iPhone, iPad, wall tablet and desktop.
 *
 * It fails when a view cannot be opened or throws. Layout and radius deviations are findings, not
 * failures: they are printed as a table and written to `test-results/viewport-audit.txt`.
 */
import { promises as fs } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { auditHub, auditSnapshot, auditWeather } from '../helpers/viewportAuditData.js';
import { measureScroll } from './scroll-standard.helpers.js';

const PASSWORD = 'Audit!2026';

const DEVICES = [
  { key: 'iPhone', width: 390, height: 844, touch: true },
  { key: 'iPad', width: 820, height: 1180, touch: true },
  { key: 'Wand', width: 1920, height: 1080, touch: true },
  { key: 'Desktop', width: 1440, height: 900, touch: false },
];

interface View {
  name: string;
  /** Entry in the navigation; unset for the kiosk, which has its own mode. */
  nav?: RegExp;
  /** Further click inside the view. */
  then?: RegExp;
  /** The main control of the view; it has to be on the first screen. */
  primary: (page: Page) => ReturnType<Page['locator']>;
}

const button = (name: RegExp) => (page: Page) => page.getByRole('button', { name }).filter({ visible: true }).first();
const inMain = (selector: string) => (page: Page) => page.locator(`main ${selector}`).filter({ visible: true }).first();

const VIEWS: View[] = [
  { name: 'Dashboard', nav: /^Übersicht/, primary: inMain('button') },
  { name: 'Kiosk', primary: button(/Beenden|Kiosk|Exit/) },
  { name: 'Kalender', nav: /^Kalender/, primary: button(/^Heute$|Termin/) },
  { name: 'WebUntis', nav: /^Stundenpläne/, primary: button(/Heute|Woche|Sync|Aktualisieren/) },
  { name: 'Aufgaben', nav: /^Aufgaben/, primary: button(/Aufgabe|Erledigt/) },
  { name: 'Belohnungen', nav: /^Aufgaben/, then: /Schatztruhen/, primary: button(/Schatztruhen/) },
  { name: 'Einkauf', nav: /^Vorräte & Einkauf/, then: /Einkaufsliste/, primary: inMain('input') },
  { name: 'Vorrat', nav: /^Vorräte & Einkauf/, then: /Warenbestand/, primary: inMain('input, main button') },
  { name: 'Rezepte', nav: /^Essen & Rezepte/, primary: inMain('button') },
  { name: 'SmartHome', nav: /^Smart Home/, primary: inMain('[role="tab"]') },
  { name: 'Media', nav: /^Media Player/, primary: inMain('button, main input') },
  { name: 'Einstellungen', nav: /^Einstellungen/, primary: button(/Speichern/) },
];

interface Measurement {
  layout: string[];
  radii: Record<string, { count: number; example: string }>;
}

/** Runs in the page. `theme` decides which radii are the odd ones out. */
function measure({ theme, checkHeight }: { theme: 'square' | 'round'; checkHeight: boolean }): Measurement {
  const vw = document.documentElement.clientWidth;
  const layout: string[] = [];
  const radii: Record<string, { count: number; example: string }> = {};
  const all = Array.from(document.body.querySelectorAll<HTMLElement>('*'));

  const shown = (el: Element): boolean => {
    for (let node: Element | null = el; node; node = node.parentElement) {
      const s = getComputedStyle(node);
      if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) < 0.1) return false;
      if (node.getAttribute('aria-hidden') === 'true' && node !== el) return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const label = (el: Element) => {
    const text = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || '')
      .replace(/\s+/g, ' ')
      .trim();
    return `${el.tagName.toLowerCase()} "${text.slice(0, 24)}"`;
  };
  const clipsX = (el: Element) => /(auto|scroll|hidden|clip)/.test(getComputedStyle(el).overflowX);
  const insideClip = (el: Element) => {
    for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
      if (clipsX(node)) return true;
    }
    return false;
  };
  const intended = (el: Element) => Boolean(el.closest('[role="tablist"], .oh-fav-strip, .truncate, .sr-only'));

  const pageOverflowX = document.documentElement.scrollWidth - vw;
  if (pageOverflowX > 1) layout.push(`Seite ${pageOverflowX}px zu breit`);

  const tooWide: Element[] = [];
  for (const el of all) {
    if (!shown(el) || intended(el)) continue;
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (r.right > vw + 1 && !insideClip(el) && !tooWide.some((p) => p.contains(el))) {
      tooWide.push(el);
      layout.push(`ragt rechts ${Math.round(r.right - vw)}px raus: ${label(el)}`);
    }
    const hidden = el.scrollWidth - el.clientWidth;
    if (hidden > 4 && el.clientWidth > 40 && el.tagName !== 'INPUT' && s.textOverflow !== 'ellipsis') {
      if (/(auto|scroll)/.test(s.overflowX)) layout.push(`seitlich scrollbar (+${hidden}px): ${label(el)}`);
      else if (/(hidden|clip)/.test(s.overflowX)) layout.push(`seitlich abgeschnitten (${hidden}px): ${label(el)}`);
    }
    if (checkHeight) {
      const below = el.scrollHeight - el.clientHeight;
      if (below > 4 && el.clientHeight > 40 && el.tagName !== 'TEXTAREA' && !String(el.className).includes('line-clamp')) {
        if (/(auto|scroll)/.test(s.overflowY)) layout.push(`Bereich scrollt vertikal (+${below}px): ${label(el)}`);
        else if (/(hidden|clip)/.test(s.overflowY)) layout.push(`unten abgeschnitten (${below}px): ${label(el)}`);
      }
    }
  }
  if (checkHeight) {
    const pageOverflowY = document.documentElement.scrollHeight - document.documentElement.clientHeight;
    if (pageOverflowY > 1) layout.push(`Seite scrollt vertikal +${pageOverflowY}px`);
  }

  // Controls on the first screen that another element covers
  const controls = all.filter(
    (el) => el.matches('button, a[href], input, select, [role="tab"], [role="slider"]') && shown(el)
  );
  const covered = new Set<string>();
  for (const el of controls) {
    const r = el.getBoundingClientRect();
    const points = [
      [0.5, 0.5], [0.25, 0.3], [0.75, 0.3], [0.25, 0.7], [0.75, 0.7],
    ].map(([x, y]) => [r.left + r.width * x, r.top + r.height * y]);
    let hits = 0;
    let by = '';
    for (const [x, y] of points) {
      if (x < 0 || y < 0 || x >= vw || y >= window.innerHeight) continue;
      const top = document.elementFromPoint(x, y);
      if (!top || el.contains(top) || top.contains(el) || top.closest('label')?.contains(el)) continue;
      // Scrolled out of its own list is not an overlap
      let clipped = false;
      for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
        const box = node.getBoundingClientRect();
        const s = getComputedStyle(node);
        if (/(auto|scroll|hidden|clip)/.test(s.overflowX + s.overflowY) && (x < box.left || x > box.right || y < box.top || y > box.bottom)) {
          clipped = true;
        }
      }
      if (clipped) continue;
      hits += 1;
      by = label(top.closest('button, a, input, [role="tab"]') ?? top);
    }
    if (hits >= 2) covered.add(`verdeckt: ${label(el)} von ${by}`);
  }
  layout.push(...covered);

  // Radius inventory of everything that is visibly a box
  for (const el of all) {
    if (!shown(el) || el.closest('svg')) continue;
    const s = getComputedStyle(el);
    const bordered = ['Top', 'Right', 'Bottom', 'Left'].filter(
      (side) => parseFloat(s.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0
    ).length;
    const filled = s.backgroundColor !== 'rgba(0, 0, 0, 0)' || s.backgroundImage !== 'none';
    const r = el.getBoundingClientRect();
    // A single divider line or a bare area as wide as the screen is no box
    if (r.width < 14 || r.height < 14 || (bordered < 4 && !filled) || (r.width >= vw - 2 && bordered < 4)) continue;
    const px = parseFloat(s.borderTopLeftRadius) * (s.borderTopLeftRadius.endsWith('%') ? r.width / 100 : 1) || 0;
    const half = Math.min(r.width, r.height) / 2;
    const full = px >= half - 0.5 && px > 2;
    if (full && Math.abs(r.width - r.height) < 3) continue; // circles are meant to be round
    const odd = theme === 'square' ? px > 2 : px <= 2;
    if (!odd) continue;
    const token = String(el.getAttribute('class') ?? '').match(/(?:^|\s)((?:[a-z]+:)?rounded(?:-[^\s]+)?|oh-[a-z-]+|np-[a-z-]+)/)?.[1];
    const shape = full ? 'Pille' : `${Math.round(px)}px`;
    const classes = String(el.getAttribute('class') ?? '').split(/\s+/).filter((c) => /^(border|bg-)/.test(c));
    const key = `${shape} ${token ?? [el.tagName.toLowerCase(), ...classes.slice(0, 2)].join('.')}`;
    const entry = (radii[key] ??= { count: 0, example: '' });
    entry.count += 1;
    entry.example ||= (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 18);
  }

  return { layout: Array.from(new Set(layout)), radii };
}

/** finding -> view -> devices */
const layoutFindings = new Map<string, Set<string>>();
/** theme|view|shape+class -> highest count and an example */
const radiusFindings = new Map<string, { count: number; example: string }>();

function addLayout(view: string, device: string, finding: string) {
  const key = `${view}|${finding.replace(/\d+px/g, 'Npx')}`;
  const devices = layoutFindings.get(key) ?? new Set<string>();
  const amount = finding.match(/(\d+)px/)?.[1];
  devices.add(amount ? `${device}(${amount})` : device);
  layoutFindings.set(key, devices);
}

async function openView(page: Page, view: View) {
  if (!view.nav) {
    await page.evaluate(() => sessionStorage.setItem('oh-kiosk-mode', '1'));
    await page.reload();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    return;
  }
  const trigger = page.locator('.oh-mobile-trigger').filter({ visible: true }).first();
  if (await trigger.count()) {
    await trigger.click();
    await page.locator('.oh-mobile-drawer-root').getByRole('button', { name: view.nav }).first().click();
    await expect(page.locator('.oh-mobile-drawer-root')).toHaveCSS('opacity', '0');
  } else if (/Einstellungen/.test(view.nav.source)) {
    await page.locator('header').getByRole('button', { name: /Einstellungen|Settings/ }).first().click();
  } else {
    await page.getByRole('tab', { name: view.nav }).first().click();
  }
  if (view.then) await page.getByRole('main').getByRole('button', { name: view.then }).or(page.getByRole('main').getByRole('tab', { name: view.then })).first().click();
}

async function audit(page: Page, baseUrl: string, device: (typeof DEVICES)[number], theme: 'square' | 'round') {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const snapshot = auditSnapshot();
  await page.route('**/api/weather**', (r) => r.fulfill({ json: { ok: true, weather: auditWeather() } }));
  await page.route('**/api/snapshot', (r) => r.fulfill({ json: snapshot }));
  await page.route('**/api/events', (r) =>
    r.fulfill({
      contentType: 'text/event-stream',
      body: `retry: 600000\nevent: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`,
    })
  );
  await page.route('**/api/hue/refresh', (r) => r.fulfill({ json: { ok: true, updated: false, snapshot } }));

  await page.goto(baseUrl);
  const gate = page.getByRole('dialog', { name: /Profil auswählen/ });
  await gate.getByRole('button', { name: /Verwaltung/ }).first().click();
  await page.getByLabel(/Administrator-Passwort/).fill(PASSWORD);
  await page.getByRole('button', { name: /Entsperren/ }).click();
  await expect(gate).toBeHidden();

  // The kiosk replaces the whole app, so it comes last
  for (const view of [...VIEWS.filter((v) => v.nav), ...VIEWS.filter((v) => !v.nav)]) {
    await test.step(view.name, async () => {
      await openView(page, view);
      // Let lazy data arrive and transitions end
      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(350);
      await page.evaluate(() => window.scrollTo(0, 0));

      const result = await page.evaluate(measure, { theme, checkHeight: device.key === 'Wand' });
      const primary = view.primary(page);
      const box = (await primary.count()) ? await primary.boundingBox() : null;
      if (theme === 'square') {
        for (const finding of result.layout) addLayout(view.name, device.key, finding);
        if (!box) addLayout(view.name, device.key, 'primäres Bedienelement nicht gefunden');
        else {
          const name = (await primary.innerText()).trim().slice(0, 24);
          const beside = Math.round(Math.max(box.x + box.width - device.width, -box.x));
          if (beside > 1) addLayout(view.name, device.key, `primäres Bedienelement "${name}" ${beside}px seitlich außerhalb`);
          else if (box.y + box.height > device.height) {
            addLayout(view.name, device.key, `primäres Bedienelement "${name}" erst nach Scrollen sichtbar`);
          }
        }
        const navigation = page.locator('.oh-mobile-trigger, [role="tab"]').filter({ visible: true });
        if (view.nav && (await navigation.count()) === 0) addLayout(view.name, device.key, 'keine Navigation sichtbar');
      }
      for (const [shape, found] of Object.entries(result.radii)) {
        const key = `${theme}|${view.name}|${shape}`;
        const entry = radiusFindings.get(key) ?? { count: 0, example: found.example };
        entry.count = Math.max(entry.count, found.count);
        radiusFindings.set(key, entry);
      }
    });
  }
  expect(errors).toEqual([]);
}

function report(): string {
  const lines = ['VIEWPORT-AUDIT (Zahlen in Klammern = px)', '', 'LAYOUT', 'View | Befund | Geräte'];
  const order = VIEWS.map((v) => v.name);
  const rows = Array.from(layoutFindings, ([key, devices]) => {
    const [view, finding] = key.split('|');
    return { view, line: `${view} | ${finding} | ${Array.from(devices).join(' ')}` };
  }).sort((a, b) => order.indexOf(a.view) - order.indexOf(b.view));
  lines.push(...(rows.length ? rows.map((r) => r.line) : ['keine Abweichungen']));

  for (const [theme, title] of [
    ['square', 'RADIEN, Standard-Design (Soll: eckig 0-2px; gelistet ist alles Runde außer Kreisen)'],
    ['round', 'RADIEN, Tageslicht Pastell (Soll: rund; gelistet sind eckige Boxen, nur Desktop)'],
  ]) {
    lines.push('', title, 'View | Anzahl×Form Klasse');
    for (const view of order) {
      const parts = Array.from(radiusFindings)
        .filter(([key]) => key.startsWith(`${theme}|${view}|`))
        .sort((a, b) => b[1].count - a[1].count)
        .map(([key, value]) => `${value.count}×${key.split('|')[2]}${value.example ? ` „${value.example}“` : ''}`);
      lines.push(`${view} | ${parts.length ? parts.slice(0, 7).join(', ') : '-'}${parts.length > 7 ? ` (+${parts.length - 7} weitere)` : ''}`);
    }
  }
  return lines.join('\n');
}

const servers: Partial<Record<'square' | 'round', IsolatedServer>> = {};

test.describe.serial('Viewport audit', () => {
  test.setTimeout(120_000);

  test.beforeAll(async () => {
    for (const theme of ['square', 'round'] as const) {
      const settings = createTestSettingsFixture({ adminPassword: PASSWORD });
      Object.assign(settings.dashboardPrefs, {
        designPreset: theme === 'round' ? 'classic' : 'swiss_grid',
        colorMode: theme === 'round' ? 'light' : 'dark',
        navLayout: theme === 'round' ? 'left' : 'top',
      });
      servers[theme] = await startIsolatedServer({
        serveDist: true,
        fixtures: { settings, profiles: createTestProfilesFixture(), hub: auditHub() },
      });
    }
  });

  test.afterAll(async () => {
    await servers.square?.stop();
    await servers.round?.stop();
  });

  test('A0. the measurement notices overlap, overflow, clipping and radii', async ({ page }) => {
    await page.setViewportSize({ width: 400, height: 600 });
    await page.setContent(`
      <style>body{margin:0} button{position:absolute;width:100px;height:40px;background:#ccc;border:0}</style>
      <button style="left:10px;top:10px">Unten</button>
      <button style="left:10px;top:10px">Oben</button>
      <button style="left:350px;top:80px">Rechts</button>
      <div style="position:absolute;top:150px;width:100px;height:50px;overflow:hidden"><div style="height:90px">Hoch</div></div>
      <div class="rounded-lg" style="position:absolute;top:250px;width:100px;height:60px;background:#ddd;border-radius:8px">Box</div>`);
    const result = await page.evaluate(measure, { theme: 'square' as const, checkHeight: true });
    const layout = result.layout.join('\n');
    expect(layout).toContain('verdeckt: button "Unten" von button "Oben"');
    expect(layout).toContain('ragt rechts 50px raus: button "Rechts"');
    expect(layout).toContain('unten abgeschnitten (40px)');
    expect(Object.keys(result.radii)).toEqual(['8px rounded-lg']);
  });

  DEVICES.forEach((device, index) => {
    test(`A${index + 1}. ${device.key} ${device.width}×${device.height}: all main views open without errors`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: device.width, height: device.height },
        hasTouch: device.touch,
        locale: 'de-DE',
      });
      await audit(await context.newPage(), servers.square!.baseUrl, device, 'square');
      await context.close();
    });
  });

  test('A5. radius inventory of the pastel design and report', async ({ browser }, testInfo) => {
    const desktop = DEVICES[3];
    const context = await browser.newContext({ viewport: { width: desktop.width, height: desktop.height }, locale: 'de-DE' });
    const page = await context.newPage();
    await audit(page, servers.round!.baseUrl, desktop, 'round');
    await expect(page.locator('html')).toHaveAttribute('data-theme-preset', 'classic');
    await context.close();

    const text = report();
    console.log(text);
    await fs.mkdir(testInfo.project.outputDir, { recursive: true });
    await fs.writeFile(`${testInfo.project.outputDir}/viewport-audit.txt`, `${text}\n`, 'utf8');
  });
});

/**
 * Card Board (default design): unlike the audit above this one fails. Every main and sub view has to
 * scroll vertically in one container, without clipped content and without sideways page scrolling.
 */
const SCROLL_DEVICES = [
  { key: 'iPhone', width: 390, height: 844, touch: true },
  { key: 'iPad hoch', width: 820, height: 1180, touch: true },
  { key: 'iPad quer', width: 1180, height: 820, touch: true },
  { key: 'Wand klein', width: 1366, height: 768, touch: true },
  { key: 'Wand', width: 1920, height: 1080, touch: true },
  { key: 'Desktop', width: 1440, height: 900, touch: false },
];

/** Views that are switched by a dropdown instead of tabs. */
const DROPDOWNS = [
  { trigger: 'calendar-view-dropdown-trigger', items: '[data-testid^="calendar-mode-"]' },
  { trigger: 'timetable-view-dropdown-trigger', items: '[data-testid^="timetable-mode-"]' },
];

const SUBVIEW_BUTTONS = /Prüfungen & HA|Mitteilungen|Klassenbuch|Schatztruhen|Verwalten|^\s*Rezepte|^\s*Monat\s*$/;

async function gotoNav(page: Page, id: string) {
  const burger = page.getByTestId('shell-hamburger');
  if (await burger.isVisible()) {
    await burger.click();
    await page.getByTestId('shell-drawer').getByTestId(`shell-nav-${id}`).click();
    await expect(page.getByTestId('shell-drawer')).toHaveAttribute('data-open', 'false');
  } else {
    await page.getByTestId(`shell-nav-${id}`).click();
  }
  await page.waitForTimeout(350);
}

test.describe('Scroll standard (Card Board)', () => {
  test.setTimeout(240_000);
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    const settings = createTestSettingsFixture({ adminPassword: PASSWORD });
    Object.assign(settings.dashboardPrefs, { designPreset: 'card_board', colorMode: 'light', navLayout: 'left' });
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: { settings, profiles: createTestProfilesFixture(), hub: auditHub() },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  for (const device of SCROLL_DEVICES) {
    test(`S. ${device.key} ${device.width}×${device.height}: every view scrolls in one container without clipping`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width: device.width, height: device.height },
        hasTouch: device.touch,
        locale: 'de-DE',
      });
      const page = await context.newPage();
      const snapshot = auditSnapshot();
      await page.route('**/api/weather**', (r) => r.fulfill({ json: { ok: true, weather: auditWeather() } }));
      await page.route('**/api/snapshot', (r) => r.fulfill({ json: snapshot }));
      await page.route('**/api/events', (r) =>
        r.fulfill({
          contentType: 'text/event-stream',
          body: `retry: 600000\nevent: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`,
        })
      );
      await page.route('**/api/hue/refresh', (r) => r.fulfill({ json: { ok: true, updated: false, snapshot } }));
  // Every answer that carries a snapshot has to carry the mocked one, or a later refresh empties the views
  await page.route('**/api/**', async (route) => {
    if (/\/api\/(events|weather|snapshot)/.test(route.request().url())) return route.fallback();
    const res = await route.fetch();
    const json = await res.json().catch(() => null);
    if (json?.calendarEvents) return route.fulfill({ response: res, json: snapshot });
    if (json?.snapshot) return route.fulfill({ response: res, json: { ...json, snapshot } });
    return route.fulfill({ response: res });
  });
      await page.goto(srv.baseUrl);
      const gate = page.getByRole('dialog', { name: /Profil auswählen/ });
      await gate.getByRole('button', { name: /Verwaltung/ }).first().click();
      await page.getByLabel(/Administrator-Passwort/).fill(PASSWORD);
      await page.getByRole('button', { name: /Entsperren/ }).click();
      await expect(gate).toBeHidden();

      const findings: string[] = [];
      const record = async (view: string) => {
        await page.waitForTimeout(200);
        const m = await page.evaluate(measureScroll);
        for (const [kind, list] of Object.entries(m)) {
          for (const entry of list as string[]) findings.push(`${view} | ${kind} | ${entry}`);
        }
      };

      /** Visits the view itself, its tabs and the entries of its view dropdowns. */
      const walk = async (name: string) => {
        await record(name);
        const tabs = page.locator('#onehome-main [role="tab"]').filter({ visible: true });
        const count = await tabs.count();
        for (let i = 0; i < count; i += 1) {
          if (!(await tabs.nth(i).isVisible())) continue;
          const tabName = (await tabs.nth(i).innerText()).trim().replace(/\s+/g, ' ').slice(0, 24);
          await tabs.nth(i).click();
          await record(`${name} › ${tabName}`);
        }
        // Sub views built as plain buttons (timetable tabs, task modes, recipes, month view, settings tabs)
        const extras = page
          .locator('#onehome-main button')
          .filter({ hasText: SUBVIEW_BUTTONS })
          .or(page.locator('#onehome-main .oh-tab-strip > button'))
          .filter({ visible: true });
        const labels = (await extras.allInnerTexts()).map((l) => l.trim().replace(/\s+/g, ' '));
        for (const label of labels) {
          const next = extras.filter({ hasText: label.replace(/\s*[0-9(].*$/, '') }).first();
          if (!(await next.count())) continue;
          await next.click();
          await record(` › ${label.slice(0, 24)}`);
        }
        for (const dropdown of DROPDOWNS) {
          const trigger = page.getByTestId(dropdown.trigger).filter({ visible: true }).first();
          if (!(await trigger.count())) continue;
          await trigger.click();
          const ids = await page.locator(dropdown.items).evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!));
          await page.keyboard.press('Escape');
          for (const id of ids) {
            if (!(await page.getByTestId(id).count())) await trigger.click();
            await page.getByTestId(id).click();
            await record(`${name} › ${id}`);
          }
        }
      };

      await expect(page.getByTestId('shell-nav-calendars').first()).toBeAttached();
      let navIds: string[];
      const burger = page.getByTestId('shell-hamburger');
      if (await burger.isVisible()) {
        navIds = await page
          .getByTestId('shell-drawer')
          .locator('[data-testid^="shell-nav-"]')
          .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.slice('shell-nav-'.length)));
      } else {
        navIds = await page
          .locator('[data-testid^="shell-nav-"]')
          .evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.slice('shell-nav-'.length)));
      }
      expect(navIds.length).toBeGreaterThan(5);

      for (const id of navIds) {
        await test.step(id, async () => {
          await gotoNav(page, id);
          await walk(id);
          // Guard against measuring empty views
          if (id === 'calendars' || id === 'overview') {
            await gotoNav(page, id === 'overview' ? 'calendars' : 'overview');
            await gotoNav(page, id);
            await expect(page.locator('#onehome-main')).toContainText(id === 'overview' ? 'Elternabend' : /Elternabend|Termin \d/);
          }
        });
      }

      await test.step('settings', async () => {
        await page.getByTestId('shell-toolbar-trigger').click();
        await page.getByTestId('toolbar-drawer-settings').click();
        await walk('settings');
      });

      // Overlays of the shell, the kiosk screensaver and the kiosk mode
      await test.step('overlays', async () => {
        await gotoNav(page, 'overview');
        await page.getByTestId('shell-toolbar-trigger').click();
        await record('toolbar drawer');
        await page.getByTestId('toolbar-drawer-kiosk').click();
        await expect(page.getByTestId('screensaver-kiosk')).toBeVisible();
        await record('screensaver');
        await page.getByTestId('screensaver-kiosk').click();
        await page.evaluate(() => sessionStorage.setItem('oh-kiosk-mode', '1'));
        await page.reload();
        await record('kiosk mode');
      });

      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await context.close();
      expect(Array.from(new Set(findings)).join('\n')).toBe('');
    });
  }
});
