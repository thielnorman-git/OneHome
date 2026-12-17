/** On which days a task appears in the week, month and main calendar. */
import type { TodoItem } from '@shared/types';
import {
  addDaysIso,
  isRecurringRecurrence,
  isoWeekday,
  parseIsoDateOnly,
  projectTaskOccurrencesInRange,
} from '@shared/taskRules';
import { toLocalDateKey } from './components/calendar/calendarUtils';

export interface ScheduledOccurrence {
  date: string;
  /** Preview of a later repetition: it cannot be ticked off yet. */
  isProjected: boolean;
  /** The completion of a recurring task that has already moved on to its next date. */
  isPastCompletion?: boolean;
}

/** Daily tasks, and weekly ones with chosen weekdays, have a day even without a due date. */
export function hasOwnSchedule(item: TodoItem): boolean {
  return item.recurrence === 'daily' || (item.recurrence === 'weekly' && (item.recurrenceDays?.length ?? 0) > 0);
}

/** An empty result for the whole range of a task without due date and schedule means "any day". */
export function scheduleTaskOccurrences(
  item: TodoItem,
  startIso: string,
  endIso: string,
  todayIso: string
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
      if (days.length === 0 || days.includes(isoWeekday(date))) out.push({ date, isProjected: date !== todayIso });
    }
  }

  if (movedOn) {
    const stamps = [item.completedAt, ...Object.values(item.completionsByUser ?? {}).map((c) => c.completedAt)]
      .filter((value): value is string => Boolean(value))
      .sort();
    const last = stamps.length > 0 ? toLocalDateKey(stamps[stamps.length - 1]) : '';
    if (last >= startIso && last <= endIso && !out.some((o) => o.date === last)) {
      out.push({ date: last, isProjected: false, isPastCompletion: true });
    }
  }
  return out;
}
