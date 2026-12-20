/** On which days a task appears (shared by the UI calendar views and the agent briefing). */
import type { TodoItem } from './types.js';
import {
  addDaysIso,
  isRecurringRecurrence,
  isoWeekday,
  normalizeRecurrenceIntervalDays,
  parseIsoDateOnly,
  projectTaskOccurrencesInRange,
} from './taskRules.js';

export interface ScheduledOccurrence {
  date: string;
  /** Preview of a later repetition: it cannot be ticked off yet. */
  isProjected: boolean;
  /** The completion of a recurring task that has already moved on to its next date. */
  isPastCompletion?: boolean;
}

/** Maps an instant to its day (YYYY-MM-DD). The UI passes the device-local day, the server the household zone. */
export type DayKeyOf = (input: string | Date) => string;

const localDayKey: DayKeyOf = (input) => {
  const d = new Date(input);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Daily, "every X days" and weekly tasks with chosen weekdays have a day even without a due date. */
export function hasOwnSchedule(item: TodoItem): boolean {
  return (
    item.recurrence === 'daily' ||
    item.recurrence === 'custom' ||
    (item.recurrence === 'weekly' && (item.recurrenceDays?.length ?? 0) > 0)
  );
}

/** "Every X days" without a due date counts from the day the task was created (else from today). */
function isIntervalDay(item: TodoItem, date: string, todayIso: string, dayKeyOf: DayKeyOf): boolean {
  const created = new Date(item.createdAt ?? '');
  const anchor = Number.isNaN(created.getTime()) ? todayIso : dayKeyOf(created);
  const days = Math.round((Date.parse(date) - Date.parse(anchor)) / 86_400_000);
  return days >= 0 && days % normalizeRecurrenceIntervalDays(item.recurrenceIntervalDays) === 0;
}

/** An empty result for the whole range of a task without due date and schedule means "any day". */
export function scheduleTaskOccurrences(
  item: TodoItem,
  startIso: string,
  endIso: string,
  todayIso: string,
  dayKeyOf: DayKeyOf = localDayKey
): ScheduledOccurrence[] {
  const done = item.done || item.status === 'done';
  const movedOn = done && isRecurringRecurrence(item.recurrence) && Boolean(parseIsoDateOnly(item.dueDate));
  const out: ScheduledOccurrence[] = [];

  if (parseIsoDateOnly(item.dueDate)) {
    for (const occurrence of projectTaskOccurrencesInRange(item, startIso, endIso)) {
      out.push({ date: occurrence.date, isProjected: occurrence.isProjected || movedOn });
    }
  } else if (hasOwnSchedule(item)) {
    const days = item.recurrenceDays ?? [];
    for (let date = todayIso > startIso ? todayIso : startIso; date <= endIso; date = addDaysIso(date, 1)) {
      const due =
        item.recurrence === 'custom'
          ? isIntervalDay(item, date, todayIso, dayKeyOf)
          : days.length === 0 || days.includes(isoWeekday(date));
      if (due) out.push({ date, isProjected: date !== todayIso });
    }
  }

  if (movedOn) {
    const stamps = [item.completedAt, ...Object.values(item.completionsByUser ?? {}).map((c) => c.completedAt)]
      .filter((value): value is string => Boolean(value))
      .sort();
    const last = stamps.length > 0 ? dayKeyOf(stamps[stamps.length - 1]) : '';
    if (last >= startIso && last <= endIso && !out.some((o) => o.date === last)) {
      out.push({ date: last, isProjected: false, isPastCompletion: true });
    }
  }
  return out;
}

/** An open task that falls on `todayIso` (not a preview, not already done). */
export function isTaskDueToday(item: TodoItem, todayIso: string, dayKeyOf: DayKeyOf = localDayKey): boolean {
  if (item.done || item.status === 'done') return false;
  return scheduleTaskOccurrences(item, todayIso, todayIso, todayIso, dayKeyOf).some(
    (o) => o.date === todayIso && !o.isProjected && !o.isPastCompletion
  );
}
