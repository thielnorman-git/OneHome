import { test, expect, type Browser, type Locator, type Page } from '@playwright/test';
import { startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture, hashTestPin } from '../helpers/fixtures.js';
import { createFeedbackProfiles, feedbackTask } from '../helpers/feedbackFixtures.js';

/**
 * #31-#33: "Aufgaben" renders for every role without browser errors, also with stored values this
 * release does not know (the server keeps tasks as the clients sent them).
 */
test.describe.serial('Task view (E2E)', () => {
  let srv: IsolatedServer;

  test.beforeAll(async () => {
    const now = new Date().toISOString();
    const profiles = createFeedbackProfiles();
    (profiles.profiles[0] as Record<string, unknown>).pinHash = hashTestPin('1111');
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: 'TasksViewE2E!2026' }),
        profiles,
        hub: {
          shoppingList: [],
          todoLists: [
            {
              id: 'list',
              name: 'Familie',
              color: '#0ea5e9',
              items: [
                feedbackTask('plain', ['profile-kid']),
                feedbackTask('rejected', ['profile-kid'], {
                  reviews: { 'profile-kid': { status: 'rejected', at: now, byName: 'Paula Eltern' } },
                }),
                feedbackTask('each', ['profile-kid', 'profile-sibling'], {
                  assignmentMode: 'individual',
                  completionsByUser: { 'profile-kid': { status: 'pending_approval', completedAt: now } },
                }),
                feedbackTask('odd', ['profile-kid'], { recurrence: 'none', category: 'garden' }),
                feedbackTask('hw', ['profile-kid'], {
                  category: 'school',
                  points: 0,
                  dueDate: '2026-12-20',
                  origin: {
                    kind: 'webuntis-homework',
                    sourceId: 'wu-test-1',
                    sourceName: 'Stundenplan Lina',
                    homeworkId: 'hw-e2e-1',
                    subject: 'Mathematik',
                    title: 'Aufgabe hw',
                    notes: 'Seite 42 Nr. 3',
                    dueDate: '2026-12-20',
                    completed: false,
                    assignedIds: ['profile-kid'],
                  },
                }),
              ],
            },
          ],
        },
        files: {
          'rewards.json': {
            vouchers: [
              { id: 'v-1', profileId: 'profile-kid', rewardId: 'r-x', title: 'Kino', rarity: 'mythic', wonAt: now, redeemed: false },
            ],
          },
        },
      },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  async function openTasks(browser: Browser, profileName: string, pin: string) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors: string[] = [];
    await page.route('**/api/weather**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
    );
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('dialog').getByRole('button', { name: new RegExp(profileName) }).click();
    const pinPad = page.getByRole('dialog', { name: new RegExp(profileName) });
    for (const digit of pin) await pinPad.getByRole('button', { name: digit, exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // From here on; before the sign-in the guest view is refused some data with 403
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
    await page.getByRole('tab', { name: /^Aufgaben/ }).first().click();
    return { context, page, errors };
  }

  const cases: Array<[number, string, string, string[]]> = [
    [31, 'Norman Admin', '1111', ['plain', 'rejected', 'each', 'odd', 'hw']],
    [32, 'Paula Eltern', '4321', ['plain', 'rejected', 'each', 'odd', 'hw']],
    [33, 'Lina Kind', '1234', ['plain', 'rejected', 'odd', 'hw']],
  ];

  for (const [number, name, pin, tasks] of cases) {
    test(`${number}. ${name} opens tasks and treasure chests without browser errors`, async ({ browser }) => {
      const { context, page, errors } = await openTasks(browser, name, pin);
      for (const id of tasks) await expect(page.locator(`[data-task="Aufgabe ${id}"]`)).toBeVisible();
      const hwBadge = page.locator('[data-task="Aufgabe hw"]').getByTestId('todo-webuntis-badge');
      await expect(hwBadge).toBeVisible();
      await expect(hwBadge).toContainText('WebUntis');
      await expect(hwBadge).toContainText('Mathematik');

      await page.getByRole('button', { name: /Schatztruhen/ }).first().click();
      await expect(page.getByText('Kino').filter({ visible: true }).first()).toBeVisible();

      expect(errors).toEqual([]);
      await context.close();
    });
  }
});

/** Editing, recurrence, deleting and the calendar, with the admin password entered on this device. */
test.describe.serial('Task editing and calendar (E2E)', () => {
  const PASSWORD = 'TaskEditE2E!2026';
  let srv: IsolatedServer;
  const today = new Date().toLocaleDateString('sv-SE');
  /** On a Sunday the current week (Mo–So) has only today left: then the next week, where every day is open. */
  async function showWeekWithOpenDays(page: Page) {
    if (new Date().getDay() !== 0) return;
    await page.getByRole('button', { name: 'Nächster Zeitraum' }).filter({ visible: true }).first().click();
  }

  test.beforeAll(async () => {
    const profiles = createFeedbackProfiles();
    (profiles.profiles[0] as Record<string, unknown>).pinHash = hashTestPin('1111');
    const due = (id: string, extra: object = {}) =>
      feedbackTask(id, ['profile-kid'], { dueDate: today, points: 0, requiresApproval: false, ...extra });
    srv = await startIsolatedServer({
      serveDist: true,
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: PASSWORD }),
        profiles,
        hub: {
          shoppingList: [],
          todoLists: [
            {
              id: 'list',
              name: 'Familie',
              color: '#0ea5e9',
              items: [due('edit'), due('board'), due('week'), due('month', { recurrence: 'daily' }), due('tick')],
            },
            { id: 'other', name: 'Garten', color: '#10b981', items: [] },
          ],
        },
      },
    });
  });

  test.afterAll(async () => {
    await srv?.stop();
  });

  async function openAsAdmin(browser: Browser, tab: RegExp) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors: string[] = [];
    await page.route('**/api/weather**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
    );
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('dialog').getByRole('button', { name: /Norman Admin/ }).click();
    const pinPad = page.getByRole('dialog', { name: /Norman Admin/ });
    for (const digit of '1111') await pinPad.getByRole('button', { name: digit, exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    // The dialog closes before the app has stored the profile session: reading it too early loses the profile
    await expect
      .poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('oh-session-v2') ?? '{}').chosen))
      .toBe(true);
    await page.evaluate(async (password) => {
      await fetch('/api/admin/auth/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const stored = JSON.parse(sessionStorage.getItem('oh-session-v2') ?? '{}');
      sessionStorage.setItem('oh-session-v2', JSON.stringify({ ...stored, isAdmin: true }));
      // The fixtures assign every task to the child: these tests look at the view "All"
      sessionStorage.setItem('oh-family-all-view', '1');
    }, PASSWORD);
    await page.reload({ waitUntil: 'domcontentloaded' });
    page.on('pageerror', (err) => errors.push(err.message));
    await page.getByRole('tab', { name: tab }).first().click();
    return { context, page, errors };
  }

  const stored = (page: Page) =>
    page.evaluate(async () => (await (await fetch('/api/hub')).json()).todoLists) as Promise<
      Array<{ id: string; items: Array<Record<string, unknown>> }>
    >;

  async function expectTapTarget(locator: Locator) {
    const box = (await locator.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
  }

  async function deleteInEditor(page: Page, title: string) {
    const editor = page.getByRole('dialog', { name: 'Aufgabe bearbeiten' });
    await expectTapTarget(editor.getByTestId('todo-delete'));
    await editor.getByTestId('todo-delete').click();
    const confirm = page.getByRole('alertdialog', { name: 'Aufgabe löschen?' });
    await expect(confirm).toContainText(title);
    await page.getByTestId('todo-delete-confirm').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
  }

  test('typing keeps the focus and every field is saved', async ({ browser }) => {
    const { context, page, errors } = await openAsAdmin(browser, /^Aufgaben/);
    await page.getByTestId('todo-view-list').click();
    await page.locator('[data-task="Aufgabe edit"]').getByTestId('todo-open').click();
    const title = page.getByTestId('todo-title-input');
    await title.fill('');
    await title.pressSequentially('Rasen mähen');
    await expect(title).toHaveValue('Rasen mähen');
    await expect(title).toBeFocused();

    await page.getByTestId('todo-recurrence-select').selectOption('custom');
    const interval = page.getByTestId('todo-recurrence-interval-input');
    await interval.fill('');
    await interval.pressSequentially('14');
    await expect(interval).toHaveValue('14');
    await page.getByTestId('todo-time-of-day-select').selectOption('evening');
    await page.getByTestId('todo-list-select').selectOption('other');
    await page.getByRole('dialog').getByRole('button', { name: 'Speichern' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    const lists = await stored(page);
    expect(lists[1].items).toEqual([
      expect.objectContaining({ title: 'Rasen mähen', recurrence: 'custom', recurrenceIntervalDays: 14, timeOfDay: 'evening' }),
    ]);
    expect(lists[0].items.map((i) => i.id)).not.toContain('edit');
    expect(errors).toEqual([]);
    await context.close();
  });

  test('a repeating task is ticked off per day: struck through, kept after reload, undone again, other days untouched', async ({ browser }) => {
    const { context, page, errors } = await openAsAdmin(browser, /^Kalender/);
    const showOpenWeek = () => showWeekWithOpenDays(page);
    await showOpenWeek();
    const entries = page.getByRole('button', { name: /Aufgabe month/ });
    const box = (index: number) => entries.nth(index).getByTestId('calendar-task-checkbox');
    await expect(box(1)).toBeVisible();
    await expectTapTarget(box(0));
    await expect(box(0)).toHaveAttribute('data-done', 'false');
    const before = await entries.count();

    await box(0).click();
    // The tap ticks the day and does not open the dialog; the finished entry leaves the active calendar at once
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(entries).toHaveCount(before - 1);
    await expect(box(0)).toHaveAttribute('data-done', 'false');

    // Reload keeps exactly this one day (nothing deleted: the series and the other days stay)
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('tab', { name: /^Kalender/ }).first().click();
    await showOpenWeek();
    await expect(entries).toHaveCount(before - 1);
    const month = (await stored(page))[0].items.find((i) => i.id === 'month') as { done: boolean; occurrenceDone?: Record<string, unknown> };
    expect(month.done).toBe(false);
    const days = Object.keys(month.occurrenceDone ?? {});
    expect(days).toHaveLength(1);

    // Restorable: undoing the day (as the task list does) brings the entry back
    const undone = await page.evaluate(
      async (date) => (await fetch('/api/todos/list/items/month/occurrence', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date, done: false }) })).status,
      days[0]
    );
    expect(undone).toBe(200);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.getByRole('tab', { name: /^Kalender/ }).first().click();
    await showOpenWeek();
    await expect(entries).toHaveCount(before);
    expect(errors).toEqual([]);
    await context.close();
  });

  test('calendar and overview: a single profile sees only its own tasks, "All" sees every allowed task, ticking per day works in both', async ({ browser }) => {
    const { context, page, errors } = await openAsAdmin(browser, /^Kalender/);
    // An own task of the signed-in profile (copy of the repeating one, assigned to the admin profile)
    await page.evaluate(async () => {
      const hub = await (await fetch('/api/hub')).json();
      const month = hub.todoLists[0].items.find((i: { id: string }) => i.id === 'month');
      hub.todoLists[0].items.push({ ...month, id: 'mine', title: 'Aufgabe mine', assignedUserIds: ['profile-admin'], assignedToProfileId: 'profile-admin', occurrenceDone: undefined });
      await fetch('/api/hub', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ todoLists: hub.todoLists }) });
    });
    const switchView = async (all: boolean, tab: RegExp) => {
      await page.evaluate((on) => (on ? sessionStorage.setItem('oh-family-all-view', '1') : sessionStorage.removeItem('oh-family-all-view')), all);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.getByRole('tab', { name: tab }).first().click();
    };
    const entry = (name: string) => page.getByRole('button', { name: new RegExp(name) });

    // Single profile: only the own task, the child's and general ones are hidden
    await switchView(false, /^Kalender/);
    await showWeekWithOpenDays(page);
    await expect(entry('Aufgabe mine').first()).toBeVisible();
    await expect(entry('Aufgabe month')).toHaveCount(0);
    await expect(entry('Aufgabe tick')).toHaveCount(0);

    // Ticking one day works here
    const mine = entry('Aufgabe mine');
    const mineBefore = await mine.count();
    await mine.nth(0).getByTestId('calendar-task-checkbox').click();
    // The ticked day disappears at once, the other days stay
    await expect(mine).toHaveCount(mineBefore - 1);
    await expect(mine.nth(0).getByTestId('calendar-task-checkbox')).toHaveAttribute('data-done', 'false');

    // Overview widget: same filter
    await switchView(false, /^(Übersicht|Overview|Dashboard)/);
    const widgetTasks = page.getByTestId('overview-task-entry');
    await expect(widgetTasks.filter({ hasText: 'Aufgabe month' })).toHaveCount(0);

    // "All": everything the profile may see is back, the tick stays
    await switchView(true, /^Kalender/);
    // The one-off task is due today, so it is checked in the current week before moving on
    await expect(entry('Aufgabe tick').first()).toBeVisible();
    await showWeekWithOpenDays(page);
    await expect(entry('Aufgabe month').first()).toBeVisible();
    await expect(entry('Aufgabe mine').first()).toBeVisible();
    await expect(mine).toHaveCount(mineBefore - 1);
    // ... a second day can be ticked there as well, the series and the other tasks stay untouched
    await mine.nth(0).getByTestId('calendar-task-checkbox').click();
    await expect(mine).toHaveCount(mineBefore - 2);
    await expect(entry('Aufgabe month').first().getByTestId('calendar-task-checkbox')).toHaveAttribute('data-done', 'false');

    await page.evaluate(() => fetch('/api/todos/list/items/mine', { method: 'DELETE' }));
    expect(errors).toEqual([]);
    await context.close();
  });

  test('a task can be opened and deleted from board, week and month', async ({ browser }) => {
    const { context, page, errors } = await openAsAdmin(browser, /^Aufgaben/);
    await page.getByTestId('todo-view-board').click();
    await page.locator('[data-task="Aufgabe board"]').getByText('Aufgabe board').click();
    await deleteInEditor(page, 'Aufgabe board');
    await expect(page.locator('[data-task="Aufgabe board"]')).toHaveCount(0);

    await page.getByTestId('todo-view-week').click();
    await page.getByTestId('todo-cal-item').getByText('Aufgabe week').click();
    await deleteInEditor(page, 'Aufgabe week');
    await expect(page.getByText('Aufgabe week')).toHaveCount(0);

    await page.getByTestId('todo-view-month').click();
    // The month cell of today holds more than three entries at most until the deletions above
    await page.locator('[data-testid="todo-cal-item"][data-projected="false"]', { hasText: 'Aufgabe month' }).click();
    const editor = page.getByRole('dialog', { name: 'Aufgabe bearbeiten' });
    await editor.getByTestId('todo-delete').click();
    await expect(page.getByRole('alertdialog')).toContainText('ganze Serie');
    await page.getByTestId('todo-delete-confirm').click();
    await expect(page.getByText('Aufgabe month')).toHaveCount(0);

    expect((await stored(page))[0].items.map((i) => i.id)).toEqual(['tick']);
    expect(errors).toEqual([]);
    await context.close();
  });

  test('the calendar shows tasks by default, can hide them, ticks them off and opens the editor', async ({ browser }) => {
    const { context, page, errors } = await openAsAdmin(browser, /^Kalender/);
    const entry = page.getByRole('button', { name: /Aufgabe tick/ }).first();
    // On without any stored choice: an open task with a due date is there right away
    await expect(entry).toBeVisible();
    const toggle = page.getByTestId('calendar-tasks-toggle');
    const drawer = page.getByTestId('shell-toolbar-drawer');
    const openToolbar = async () => {
      if ((await drawer.count()) && (await drawer.getAttribute('data-open')) !== 'true') {
        await page.getByTestId('shell-toolbar-trigger').click();
      }
    };
    await openToolbar();
    await expectTapTarget(toggle);
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(entry).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    if (await drawer.count()) await page.keyboard.press('Escape');

    await expect(entry).toBeVisible();
    await expect(entry.getByTestId('calendar-task-marker')).toBeVisible();
    await expectTapTarget(entry);
    await entry.click();
    await page.getByTestId('calendar-task-open').click();
    await expect(page.getByRole('dialog', { name: 'Aufgabe bearbeiten' })).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Abbrechen' }).click();

    await page.getByRole('tab', { name: /^Kalender/ }).first().click();
    // The choice is remembered
    await entry.click();
    await page.getByTestId('calendar-task-complete').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect((await stored(page))[0].items[0]).toMatchObject({ id: 'tick', done: true });
    expect(errors).toEqual([]);
    await context.close();
  });

  test('the week is the default view and as wide as the board, without sidebar and quick bar', async ({ browser }) => {
    const { context, page, errors } = await openAsAdmin(browser, /^Aufgaben/);
    // The fixtures pin the list view; without a preference the week is shown
    await page.getByTestId('todo-view-week').click();
    const week = page.getByTestId('todo-calendar-view');
    await expect(week.getByTestId('todo-cal-day')).toHaveCount(7);
    await expect(page.getByText('Familien-Streaks & Punkte')).toHaveCount(0);
    await expect(page.getByTestId('todo-quick-recurrence')).toHaveCount(0);
    const first = (await week.getByTestId('todo-cal-day').first().boundingBox())!;
    const last = (await week.getByTestId('todo-cal-day').last().boundingBox())!;
    const view = (await week.boundingBox())!;
    expect(first.y).toBe(last.y);
    expect(last.x + last.width - first.x).toBeGreaterThan(view.width - 2);
    expect(view.width).toBeGreaterThan(1000);
    await page.screenshot({ path: 'test-results/todo-week.png', fullPage: true });

    const heading = week.getByTestId('todo-cal-heading');
    const current = await heading.innerText();
    const pills = week.getByTestId('todo-cal-week-pill');
    await expectTapTarget(pills.nth(1));
    await pills.nth(1).click();
    await expect(heading).not.toHaveText(current);
    await week.getByTestId('todo-cal-prev').click();
    await expect(heading).toHaveText(current);
    expect(errors).toEqual([]);
    await context.close();
  });

  test('board: a + per column instead of the quick bar; recurring tasks fill week and month', async ({ browser }) => {
    const { context, page, errors } = await openAsAdmin(browser, /^Aufgaben/);
    await page.getByTestId('todo-view-board').click();
    await expect(page.getByTestId('todo-quick-recurrence')).toHaveCount(0);
    for (const name of ['Familie', 'Lina Kind', 'Ben Kind']) {
      await expectTapTarget(page.getByRole('button', { name: `Aufgabe für ${name} hinzufügen` }));
    }

    await page.getByRole('button', { name: 'Aufgabe für Lina Kind hinzufügen' }).click();
    const editor = page.getByRole('dialog', { name: 'Neue Aufgabe' });
    await expect(editor.getByTestId('todo-due-date-input')).toHaveValue(today);
    await expect(editor.getByRole('button', { name: /Lina Kind/ }).first()).toHaveClass(/cyan/);
    await editor.getByTestId('todo-title-input').fill('Blumen gießen');
    await editor.getByTestId('todo-recurrence-select').selectOption('daily');
    await editor.getByTestId('todo-due-date-input').fill('');
    await editor.getByRole('button', { name: 'Speichern' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    const todayEntry = () =>
      page.locator(`[data-testid="todo-cal-day"][data-date="${today}"]`).getByText('Blumen gießen');
    for (const view of ['week', 'month']) {
      await page.getByTestId(`todo-view-${view}`).click();
      await expect(todayEntry()).toBeVisible();
    }
    // Ticking it off must not make the series disappear under "Offen"
    await page.getByTestId('todo-view-week').click();
    await page
      .locator(`[data-testid="todo-cal-day"][data-date="${today}"] [data-testid="todo-cal-item"]`, { hasText: 'Blumen' })
      .getByRole('button', { name: 'Abhaken' })
      .click();
    const recipient = page.getByRole('dialog', { name: 'Wer hat es erledigt?' });
    await recipient.getByRole('button', { name: /Lina Kind/ }).click();
    await page.getByTestId('todo-cal-next').click();
    await expect(page.locator('[data-testid="todo-cal-item"][data-projected="true"]').first()).toContainText(
      'Blumen gießen'
    );
    await page.getByTestId('todo-cal-today').click();
    await page.getByRole('button', { name: 'Erledigt', exact: true }).click();
    await expect(todayEntry()).toBeVisible();
    expect(errors).toEqual([]);
    await context.close();
  });

  test('the admin assigns a task, moves it to another profile and the board follows', async ({ browser }) => {
    const { context, page, errors } = await openAsAdmin(browser, /^Aufgaben/);
    await page.getByTestId('todo-view-board').click();
    const column = (id: string) => page.getByTestId(`todo-board-col-${id}`);
    const card = '[data-task="Müll rausbringen"]';

    await page.getByRole('button', { name: 'Aufgabe für Familie hinzufügen' }).click();
    const created = page.getByRole('dialog', { name: 'Neue Aufgabe' });
    const picker = created.getByTestId('todo-assignees');
    await expect(picker.getByRole('button', { name: /Familie/ })).toHaveAttribute('aria-pressed', 'true');
    await expectTapTarget(picker.getByRole('button', { name: /Lina Kind/ }));
    await picker.getByRole('button', { name: /Lina Kind/ }).click();
    await created.getByTestId('todo-title-input').fill('Müll rausbringen');
    await created.getByRole('button', { name: 'Speichern' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(column('profile-kid').locator(card)).toBeVisible();

    await column('profile-kid').locator(card).getByText('Müll rausbringen').click();
    const edited = page.getByRole('dialog', { name: 'Aufgabe bearbeiten' }).getByTestId('todo-assignees');
    await edited.getByRole('button', { name: /Lina Kind/ }).click();
    await edited.getByRole('button', { name: /Ben Kind/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Speichern' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(column('profile-sibling').locator(card)).toBeVisible();
    await expect(column('profile-kid').locator(card)).toHaveCount(0);

    const item = (await stored(page))[0].items.find((i) => i.title === 'Müll rausbringen');
    expect(item?.assignedUserIds).toEqual(['profile-sibling']);
    expect(errors).toEqual([]);
    await context.close();
  });

  test('a parent with PIN changes the assignment without the admin password', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.route('**/api/weather**', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, weather: null }) })
    );
    await page.goto(srv.baseUrl, { waitUntil: 'domcontentloaded' });
    await page.getByRole('dialog').getByRole('button', { name: /Paula Eltern/ }).click();
    const pinPad = page.getByRole('dialog', { name: /Paula Eltern/ });
    for (const digit of '4321') await pinPad.getByRole('button', { name: digit, exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('tab', { name: /^Aufgaben/ }).first().click();
    await page.getByTestId('todo-view-board').click();

    const card = '[data-task="Müll rausbringen"]';
    await page.getByTestId('todo-board-col-profile-sibling').locator(card).getByText('Müll rausbringen').click();
    const editor = page.getByRole('dialog', { name: 'Aufgabe bearbeiten' });
    const picker = editor.getByTestId('todo-assignees');
    await picker.getByRole('button', { name: /Ben Kind/ }).click();
    await picker.getByRole('button', { name: /Lina Kind/ }).click();
    await editor.getByRole('button', { name: 'Speichern' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByTestId('todo-board-col-profile-kid').locator(card)).toBeVisible();
    await expect(page.getByTestId('todo-board-col-profile-sibling').locator(card)).toHaveCount(0);
    await context.close();
  });

  test('"every 2 days" shows on exactly those days in board, week, month and calendar', async ({ browser }) => {
    const { context, page, errors } = await openAsAdmin(browser, /^Aufgaben/);
    const day = (offset: number) => {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return date.toLocaleDateString('sv-SE');
    };
    await page.getByTestId('todo-view-board').click();
    await page.getByRole('button', { name: 'Aufgabe für Familie hinzufügen' }).click();
    const editor = page.getByRole('dialog', { name: 'Neue Aufgabe' });
    await editor.getByTestId('todo-title-input').fill('Filter spülen');
    await editor.getByTestId('todo-due-date-input').fill('');
    await editor.getByTestId('todo-recurrence-select').selectOption('custom');
    await expect(editor.getByTestId('todo-due-date-input')).toHaveValue(today);
    await editor.getByTestId('todo-recurrence-interval-input').fill('2');
    await editor.getByRole('button', { name: 'Speichern' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect((await stored(page))[0].items.find((i) => i.title === 'Filter spülen')).toMatchObject({
      recurrence: 'custom',
      recurrenceIntervalDays: 2,
      dueDate: today,
    });

    const card = page.locator('[data-task="Filter spülen"]');
    await expect(card).toBeVisible();
    await card.getByText('Filter spülen').click();
    const again = page.getByRole('dialog', { name: 'Aufgabe bearbeiten' });
    await expect(again.getByTestId('todo-recurrence-interval-input')).toHaveValue('2');
    await again.getByRole('button', { name: 'Abbrechen' }).click();
    for (const offset of [1, 2, 3, 4]) {
      await page.getByTestId('todo-board-next').click();
      await expect(card).toHaveCount(offset % 2 === 0 ? 1 : 0);
    }

    for (const view of ['week', 'month']) {
      await page.getByTestId(`todo-view-${view}`).click();
      await page.getByTestId('todo-cal-today').click();
      // Every other day from today, among the days the view shows
      const cells = page.getByTestId('todo-cal-day');
      for (const date of await cells.evaluateAll((els) => els.map((el) => el.getAttribute('data-date') ?? ''))) {
        const distance = Math.round((Date.parse(date) - Date.parse(today)) / 86_400_000);
        if (view === 'month' && date.slice(0, 7) !== today.slice(0, 7)) continue;
        const entry = cells.and(page.locator(`[data-date="${date}"]`)).getByText('Filter spülen');
        const expected = distance >= 0 && distance % 2 === 0;
        // A month cell folds away more than three entries
        if (view === 'week' || !expected) await expect(entry).toHaveCount(expected ? 1 : 0);
        else await expect(entry.first()).toBeAttached();
      }
    }

    await page.getByRole('tab', { name: /^Kalender/ }).first().click();
    const toggle = page.getByTestId('calendar-tasks-toggle');
    if ((await page.getByTestId('shell-toolbar-drawer').count()) > 0) {
      await page.getByTestId('shell-toolbar-trigger').click();
    }
    if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: /Filter spülen/ }).first()).toBeVisible();
    expect(errors).toEqual([]);
    await context.close();
  });
});
