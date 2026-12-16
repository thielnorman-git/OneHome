/** Mirrors WebUntis homework into the to-do lists, idempotently. */
import type {
  CalendarSource,
  FamilyProfile,
  TodoItem,
  TodoList,
  WebUntisHomeworkItem,
  WebUntisSourceExtras,
} from '../../shared/types.js';
import type { AppContext } from '../context.js';
import { openDatabase } from '../db/connection.js';
import { getValue, setValue, writeTodoLists } from '../db/repo.js';
import { logEvent } from '../logger.js';
import { getTaskAssignedUserIds, isIndividualMultiTask, todayDateIso } from '../rewardsStore.js';
import { sameStringList, syncAggregateIndividualStatus } from './todoRules.js';

export const HOMEWORK_LIST_ID = 'todo-webuntis-homework';
const LEDGER_KEY = 'webuntis.homeworkTasks';
/** Ledger entries are dropped this long after the due date. */
const LEDGER_KEEP_DAYS = 90;
const COMPLETED_BY = 'WebUntis';

/** Task id -> due date of every homework ever imported, so a deleted task stays deleted. */
export type HomeworkLedger = Record<string, string>;

export const homeworkTaskId = (homeworkId: string): string =>
  `webuntis-${homeworkId.replace(/[^A-Za-z0-9_-]+/g, '_')}`;

function taskTitle(hw: WebUntisHomeworkItem): string {
  const text = hw.text.replace(/\s+/g, ' ').trim();
  const full = text && text !== hw.subject ? `${hw.subject}: ${text}` : `${hw.subject}: Hausaufgabe`;
  return full.length > 120 ? `${full.slice(0, 119)}…` : full;
}

function taskNotes(hw: WebUntisHomeworkItem): string {
  return [
    hw.text,
    hw.remark,
    hw.teachers.length > 0 ? `Lehrkraft: ${hw.teachers.join(', ')}` : '',
    `Quelle: WebUntis (${hw.sourceName})`,
  ]
    .filter(Boolean)
    .join('\n');
}

function withAssignees(item: TodoItem, ids: string[]): TodoItem {
  return {
    ...item,
    assignedUserIds: ids,
    assignedToProfileId: ids.length === 1 ? ids[0] : undefined,
    assignmentMode: ids.length > 1 ? 'individual' : undefined,
  };
}

/** Completion reported by WebUntis. Never pays anything and leaves rewarded tasks to the parents. */
function completeFromSource(item: TodoItem, nowIso: string): TodoItem {
  if (item.done || item.status === 'pending_approval' || item.requiresApproval || Number(item.points ?? 0) > 0) {
    return item;
  }
  const next: TodoItem = { ...item };
  if (isIndividualMultiTask(next)) {
    const completions = { ...(next.completionsByUser ?? {}) };
    for (const id of getTaskAssignedUserIds(next)) {
      completions[id] ??= { status: 'done', completedAt: nowIso, completedByName: COMPLETED_BY, unpaid: true };
    }
    next.completionsByUser = completions;
    syncAggregateIndividualStatus(next);
    return next;
  }
  return { ...next, done: true, status: 'done', completedAt: nowIso, completedByName: COMPLETED_BY };
}

/**
 * A field is only overwritten when WebUntis (or the timetable assignment) changed it since the last
 * sync (`item.origin`), so manual edits and ticks survive.
 */
function updateTask(item: TodoItem, hw: WebUntisHomeworkItem, assignees: string[], nowIso: string): TodoItem {
  const seen = item.origin!;
  const title = taskTitle(hw);
  const notes = taskNotes(hw);
  const origin = {
    ...seen,
    sourceName: hw.sourceName,
    subject: hw.subject,
    title,
    notes,
    dueDate: hw.dueDate,
    completed: hw.completed,
    assignedIds: assignees.length > 0 ? assignees : seen.assignedIds,
  };
  if (JSON.stringify(origin) === JSON.stringify(seen)) return item;

  let next: TodoItem = { ...item, origin };
  if (title !== seen.title) next.title = title;
  if (notes !== seen.notes) next.notes = notes;
  if (hw.dueDate !== seen.dueDate) next.dueDate = hw.dueDate;
  if (assignees.length > 0 && !sameStringList(assignees, seen.assignedIds)) next = withAssignees(next, assignees);
  if (hw.completed && !seen.completed) next = completeFromSource(next, nowIso);
  return next;
}

function createTask(hw: WebUntisHomeworkItem, assignees: string[], nowIso: string): TodoItem {
  const title = taskTitle(hw);
  const notes = taskNotes(hw);
  const item = withAssignees(
    {
      id: homeworkTaskId(hw.id),
      title,
      notes,
      dueDate: hw.dueDate,
      done: false,
      status: 'open',
      priority: 'normal',
      category: 'school',
      points: 0,
      recurrence: 'once',
      requiresApproval: false,
      createdAt: nowIso,
      createdByName: COMPLETED_BY,
      origin: {
        kind: 'webuntis-homework',
        sourceId: hw.sourceId,
        sourceName: hw.sourceName,
        homeworkId: hw.id,
        subject: hw.subject,
        title,
        notes,
        dueDate: hw.dueDate,
        completed: hw.completed,
        assignedIds: assignees,
      },
    },
    assignees
  );
  return hw.completed ? completeFromSource(item, nowIso) : item;
}

/**
 * Pure merge. New tasks are created only for homework that is still due (today or later) and whose
 * timetable is assigned to at least one `member` profile. Nothing is ever removed.
 */
export function mergeHomeworkTasks(input: {
  todoLists: TodoList[];
  extras: WebUntisSourceExtras[];
  sources: CalendarSource[];
  profiles: FamilyProfile[];
  ledger: HomeworkLedger;
  now?: Date;
}): { todoLists: TodoList[]; ledger: HomeworkLedger; changed: boolean } {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const today = todayDateIso(now);
  const cutoff = todayDateIso(new Date(now.getTime() - LEDGER_KEEP_DAYS * 86_400_000));

  const activeSources = new Set(input.sources.filter((s) => s.type === 'webuntis' && s.enabled).map((s) => s.id));
  const homework = new Map<string, WebUntisHomeworkItem>();
  for (const extras of input.extras) {
    if (!activeSources.has(extras.sourceId)) continue;
    for (const hw of extras.homeworks ?? []) homework.set(homeworkTaskId(hw.id), hw);
  }

  const assigneesOf = (sourceId: string) =>
    input.profiles
      .filter((p) => p.role === 'member' && (p.assignedTimetableIds ?? []).includes(sourceId))
      .map((p) => p.id);

  const ledger: HomeworkLedger = { ...input.ledger };
  const existing = new Set<string>();
  let listsChanged = false;

  let todoLists = input.todoLists.map((list) => {
    let touched = false;
    const items = list.items.map((item) => {
      existing.add(item.id);
      const hw = homework.get(item.id);
      if (!hw || item.origin?.kind !== 'webuntis-homework') return item;
      ledger[item.id] = hw.dueDate;
      const next = updateTask(item, hw, assigneesOf(hw.sourceId), nowIso);
      if (next !== item) touched = true;
      return next;
    });
    if (!touched) return list;
    listsChanged = true;
    return { ...list, items };
  });

  const created: TodoItem[] = [];
  for (const [id, hw] of homework) {
    if (existing.has(id) || ledger[id] !== undefined || hw.dueDate < today) continue;
    const assignees = assigneesOf(hw.sourceId);
    if (assignees.length === 0) continue;
    created.push(createTask(hw, assignees, nowIso));
    ledger[id] = hw.dueDate;
  }

  if (created.length > 0) {
    listsChanged = true;
    if (!todoLists.some((l) => l.id === HOMEWORK_LIST_ID)) {
      todoLists = [...todoLists, { id: HOMEWORK_LIST_ID, name: 'Hausaufgaben (WebUntis)', color: '#f59e0b', items: [] }];
    }
    todoLists = todoLists.map((l) => (l.id === HOMEWORK_LIST_ID ? { ...l, items: [...l.items, ...created] } : l));
  }

  for (const [id, dueDate] of Object.entries(ledger)) {
    if (dueDate < cutoff && !homework.has(id)) delete ledger[id];
  }

  return { todoLists, ledger, changed: listsChanged || JSON.stringify(ledger) !== JSON.stringify(input.ledger) };
}

/**
 * Applies the merge to the stored lists. Synchronous on purpose: no request can interleave between
 * reading `state.hub` and writing it.
 */
export function createHomeworkSync(ctx: AppContext, deps: { broadcastHubChanged: () => void }) {
  const { state } = ctx;

  function syncHomeworkTasks(): void {
    try {
      const db = openDatabase();
      const merged = mergeHomeworkTasks({
        todoLists: state.hub.todoLists,
        extras: state.snapshot.webUntisData ?? [],
        sources: state.settings.calendars,
        profiles: state.hub.familyProfiles ?? [],
        ledger: getValue<HomeworkLedger>(db, LEDGER_KEY) ?? {},
      });
      if (!merged.changed) return;
      const listsChanged = JSON.stringify(merged.todoLists) !== JSON.stringify(state.hub.todoLists);
      db.transaction(() => {
        writeTodoLists(db, merged.todoLists);
        setValue(db, LEDGER_KEY, merged.ledger);
      })();
      if (!listsChanged) return;
      state.hub = { ...state.hub, todoLists: merged.todoLists };
      deps.broadcastHubChanged();
    } catch (err) {
      // A failed mirror must not break the calendar sync or loading the household data
      logEvent('warn', 'webuntis', `Homework tasks not synced: ${(err as Error).message}`);
    }
  }

  return { syncHomeworkTasks };
}
