/**
 * The overview's tasks: who a task belongs to, which day it is due next and in which order the rows stand.
 * Days are calendar days of the household zone.
 */
import type { FamilyProfile, TodoItem, TodoList } from '@shared/types';
import { addDaysIso, formatRecurrenceLabel, isRecurringRecurrence, needsApproval, parseIsoDateOnly } from '@shared/taskRules';
import { hasOwnSchedule, scheduleTaskOccurrences } from '@shared/todoSchedule';
import { calendarDisplayName } from '@shared/calendarDisplayName';
import { dayKeyInZone } from '@shared/timeZone';
import { taskAssigneeIds } from './calendarTasks';

/** Far enough for yearly tasks and long "every X days" intervals. */
const LOOKAHEAD_DAYS = 400;

export type TaskDueState = 'overdue' | 'today' | 'tomorrow' | 'future' | 'none';

export interface TaskDue {
  /** YYYY-MM-DD, `null` without any date */
  dayKey: string | null;
  state: TaskDueState;
}

/**
 * Open tasks of all lists. With a profile only the ones assigned to it (as in `filterTaskEventsForProfile`, unassigned
 * ones show in the family view only), without its own finished share of an 'individual' task.
 */
export function openTasksFor(todoLists: TodoList[], profileId: string | null) {
  return todoLists.flatMap((list) =>
    list.items
      .filter((item) => !item.done && item.status !== 'done')
      .filter(
        (item) =>
          !profileId ||
          (taskAssigneeIds(item).includes(profileId) && item.completionsByUser?.[profileId]?.status !== 'done')
      )
      .map((item) => ({ ...item, listId: list.id, listName: list.name }))
  );
}

/** The next day that matters for an open task. */
export function nextTaskDay(item: TodoItem, todayKey: string, zone: string): string | null {
  const due = parseIsoDateOnly(item.dueDate) ? item.dueDate!.trim() : '';
  const ticked = item.occurrenceDone ?? {};
  // Same rule as the calendar: these are ticked off day by day and keep their due date (see buildTaskEvents)
  const perDay = isRecurringRecurrence(item.recurrence) && (item.points ?? 0) <= 0 && !needsApproval(item);
  if (due && !perDay) return due;
  if (!due && !hasOwnSchedule(item)) return null;

  const from = due && due > todayKey ? due : todayKey;
  const dayKeyOf = (input: string | Date) => dayKeyInZone(new Date(input).getTime(), zone);
  // A past due date stays visible as overdue until a first day has been ticked off
  if (due && due < todayKey && Object.keys(ticked).length === 0) return due;
  const next = scheduleTaskOccurrences(item, from, addDaysIso(from, LOOKAHEAD_DAYS), todayKey, dayKeyOf).find(
    (o) => o.date >= from && !o.isPastCompletion && !ticked[o.date]
  );
  return next?.date ?? null;
}

export function taskDue(item: TodoItem, todayKey: string, zone: string): TaskDue {
  const dayKey = nextTaskDay(item, todayKey, zone);
  if (!dayKey) return { dayKey: null, state: 'none' };
  const state: TaskDueState =
    dayKey < todayKey ? 'overdue' : dayKey === todayKey ? 'today' : dayKey === addDaysIso(todayKey, 1) ? 'tomorrow' : 'future';
  return { dayKey, state };
}

/** Oldest first (overdue, today, tomorrow, later), undated last; equal days keep their order. */
export function sortByDue<T extends TodoItem>(items: T[], todayKey: string, zone: string): Array<{ item: T; due: TaskDue }> {
  return items
    .map((item) => ({ item, due: taskDue(item, todayKey, zone) }))
    .sort((a, b) => (a.due.dayKey ?? '9999-99-99').localeCompare(b.due.dayKey ?? '9999-99-99'));
}

/** "Überfällig · Gestern", "Heute · Täglich", "Sa., 26.12.", "Ohne Termin" */
export function taskDueText(
  due: TaskDue,
  item: Pick<TodoItem, 'recurrence' | 'recurrenceIntervalDays'>,
  todayKey: string,
  lang: 'de' | 'en',
  locale: string
): string {
  const de = lang === 'de';
  const date = (dayKey: string) =>
    new Date(`${dayKey}T12:00:00Z`).toLocaleDateString(locale, {
      weekday: 'short',
      day: '2-digit',
      month: '2-digit',
      year: dayKey.slice(0, 4) === todayKey.slice(0, 4) ? undefined : 'numeric',
      timeZone: 'UTC',
    });
  let text: string;
  if (!due.dayKey) text = de ? 'Ohne Termin' : 'No date';
  else if (due.state === 'today') text = de ? 'Heute' : 'Today';
  else if (due.state === 'tomorrow') text = de ? 'Morgen' : 'Tomorrow';
  else if (due.state === 'overdue') {
    const when = due.dayKey === addDaysIso(todayKey, -1) ? (de ? 'Gestern' : 'Yesterday') : date(due.dayKey);
    text = `${de ? 'Überfällig' : 'Overdue'} · ${when}`;
  } else text = date(due.dayKey);

  const repeats = isRecurringRecurrence(item.recurrence) || item.recurrence === 'bonus';
  return repeats ? `${text} · ${formatRecurrenceLabel(item, lang)}` : text;
}

export interface TaskAssignee {
  id: string;
  name: string;
  color: string;
}

/** Short names of the assigned profiles; deleted ones are left out, an e-mail address never shows. */
export function taskAssignees(ids: string[], profiles: FamilyProfile[]): TaskAssignee[] {
  return ids.flatMap((id) => {
    const profile = profiles.find((p) => p.id === id);
    if (!profile) return [];
    const name =
      calendarDisplayName(profile.displayName) ?? calendarDisplayName(profile.name)?.split(/\s+/)[0] ?? 'Profil';
    return [{ id, name, color: profile.color }];
  });
}
