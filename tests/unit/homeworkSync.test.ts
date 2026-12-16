import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  CalendarSource,
  FamilyProfile,
  TodoList,
  WebUntisHomeworkItem,
  WebUntisSourceExtras,
} from '../../shared/types.js';
import { HOMEWORK_LIST_ID, mergeHomeworkTasks, type HomeworkLedger } from '../../server/lib/homeworkSync.js';
import { validateTodoListsWrite } from '../../server/lib/todoRules.js';

const NOW = new Date(2026, 11, 16, 10, 0);

const source = { id: 'wu', name: 'Max', type: 'webuntis', enabled: true, color: '#000' } as CalendarSource;
const profile = (id: string, role: FamilyProfile['role'], timetables: string[]) =>
  ({ id, role, name: id, assignedTimetableIds: timetables }) as FamilyProfile;
const profiles = [profile('max', 'member', ['wu']), profile('papa', 'parent', ['wu'])];

const homework = (patch: Partial<WebUntisHomeworkItem> = {}): WebUntisHomeworkItem => ({
  id: 'wu-hw-1',
  sourceId: 'wu',
  sourceName: 'Max',
  subject: 'Mathematik',
  text: 'Buch S. 12',
  teachers: ['Frau Sommer'],
  dueDate: '2026-12-18',
  completed: false,
  ...patch,
});
const extras = (...homeworks: WebUntisHomeworkItem[]) =>
  [{ sourceId: 'wu', sourceName: 'Max', homeworks }] as unknown as WebUntisSourceExtras[];

const manual: TodoList[] = [
  {
    id: 'todo-home',
    name: 'Haushalt',
    color: '#111',
    items: [{ id: 'manual', title: 'Müll', done: true, status: 'done', createdAt: '2026-12-01T00:00:00Z' }],
  },
];

function sync(todoLists: TodoList[], ledger: HomeworkLedger, ...items: WebUntisHomeworkItem[]) {
  return mergeHomeworkTasks({ todoLists, ledger, extras: extras(...items), sources: [source], profiles, now: NOW });
}
const tasks = (lists: TodoList[]) => lists.find((l) => l.id === HOMEWORK_LIST_ID)?.items ?? [];
const withTask = (lists: TodoList[], patch: object): TodoList[] =>
  lists.map((l) => ({
    ...l,
    items: l.items.map((it) => (it.id === 'webuntis-wu-hw-1' ? { ...it, ...patch } : it)),
  }));

describe('mergeHomeworkTasks', () => {
  it('creates one task for the child and leaves manual tasks alone', () => {
    const result = sync(manual, {}, homework());
    expect(result.changed).toBe(true);
    expect(result.todoLists[0]).toBe(manual[0]);
    expect(tasks(result.todoLists)).toEqual([
      expect.objectContaining({
        id: 'webuntis-wu-hw-1',
        title: 'Mathematik: Buch S. 12',
        dueDate: '2026-12-18',
        category: 'school',
        points: 0,
        requiresApproval: false,
        assignedUserIds: ['max'],
        assignedToProfileId: 'max',
        done: false,
      }),
    ]);
    expect(tasks(result.todoLists)[0].notes).toContain('Quelle: WebUntis (Max)');
    expect(tasks(result.todoLists)[0].origin).toMatchObject({ kind: 'webuntis-homework', subject: 'Mathematik' });
  });

  it('is idempotent, also with the same homework twice in one payload', () => {
    const first = sync(manual, {}, homework(), homework());
    const second = sync(first.todoLists, first.ledger, homework());
    expect(tasks(second.todoLists)).toHaveLength(1);
    expect(second.changed).toBe(false);
  });

  it('keeps a tick and a manual edit, and takes over what changed in WebUntis', () => {
    const first = sync(manual, {}, homework());
    const edited = withTask(first.todoLists, { title: 'Mathe!', done: true, status: 'done' });
    const same = sync(edited, first.ledger, homework());
    expect(same.changed).toBe(false);

    const moved = sync(edited, first.ledger, homework({ dueDate: '2026-12-21' }));
    expect(tasks(moved.todoLists)[0]).toMatchObject({ title: 'Mathe!', done: true, dueDate: '2026-12-21' });
  });

  it('completes once when WebUntis reports it, and respects a later reopen', () => {
    const first = sync(manual, {}, homework());
    const done = sync(first.todoLists, first.ledger, homework({ completed: true }));
    expect(tasks(done.todoLists)[0]).toMatchObject({ done: true, status: 'done', completedByName: 'WebUntis' });

    const reopened = withTask(done.todoLists, { done: false, status: 'open' });
    const again = sync(reopened, done.ledger, homework({ completed: true }));
    expect(tasks(again.todoLists)[0].done).toBe(false);
  });

  it('does not let WebUntis complete a task a parent put points on', () => {
    const first = sync(manual, {}, homework());
    const paid = withTask(first.todoLists, { points: 10 });
    const result = sync(paid, first.ledger, homework({ completed: true }));
    expect(tasks(result.todoLists)[0].done).toBe(false);
  });

  it('does not recreate a deleted task', () => {
    const first = sync(manual, {}, homework());
    const result = sync(manual, first.ledger, homework());
    expect(tasks(result.todoLists)).toHaveLength(0);
    expect(result.changed).toBe(false);
  });

  it('finds a task that was moved to another list', () => {
    const first = sync(manual, {}, homework());
    const moved = [{ ...manual[0], items: [...manual[0].items, ...tasks(first.todoLists)] }];
    const result = sync(moved, {}, homework());
    expect(result.todoLists.flatMap((l) => l.items)).toHaveLength(2);
  });

  it('skips past homework, disabled sources and timetables without a child', () => {
    expect(tasks(sync(manual, {}, homework({ dueDate: '2026-12-15' })).todoLists)).toHaveLength(0);
    const base = { todoLists: manual, ledger: {}, extras: extras(homework()), now: NOW };
    expect(mergeHomeworkTasks({ ...base, sources: [{ ...source, enabled: false }], profiles }).changed).toBe(false);
    expect(mergeHomeworkTasks({ ...base, sources: [source], profiles: [profiles[1]] }).changed).toBe(false);
  });

  it('keeps the stored origin when an admin saves whole lists', () => {
    const { todoLists } = sync(manual, {}, homework());
    const incoming = withTask(todoLists, { origin: undefined });
    const result = validateTodoListsWrite(todoLists, incoming, { isAdmin: true, profile: null });
    expect(result.ok && tasks(result.todoLists)[0].origin?.homeworkId).toBe('wu-hw-1');
  });
});

describe('createHomeworkSync', () => {
  let dir = '';
  let close: (() => void) | undefined;

  afterEach(() => {
    close?.();
    delete process.env.ONEHOME_DATA_DIR;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('stores tasks and ledger once and signals only real changes', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onehome-hw-'));
    process.env.ONEHOME_DATA_DIR = dir;
    vi.resetModules();
    const { createHomeworkSync } = await import('../../server/lib/homeworkSync.js');
    const { openDatabase, closeDatabases } = await import('../../server/db/connection.js');
    const { readTodoLists } = await import('../../server/db/repo.js');
    close = closeDatabases;

    const state = {
      hub: { todoLists: [] as TodoList[], familyProfiles: profiles },
      settings: { calendars: [source] },
      snapshot: { webUntisData: extras(homework({ dueDate: '2099-01-10' })) },
    };
    const broadcastHubChanged = vi.fn();
    const { syncHomeworkTasks } = createHomeworkSync({ state } as never, { broadcastHubChanged });

    syncHomeworkTasks();
    syncHomeworkTasks();
    expect(broadcastHubChanged).toHaveBeenCalledTimes(1);
    expect(tasks(readTodoLists(openDatabase()))).toHaveLength(1);

    // Deleted by the family: the stored ledger keeps it away
    state.hub = { ...state.hub, todoLists: [] };
    syncHomeworkTasks();
    expect(state.hub.todoLists).toHaveLength(0);
  });
});
