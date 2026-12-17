/** Rules of a single task that server and UI must answer alike. */
import type { TodoItem, TodoRecurrence } from './types.js';

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export const ALL_TODO_RECURRENCES: readonly TodoRecurrence[] = [
  'once',
  'daily',
  'weekly',
  'monthly',
  'yearly',
  'custom',
  'bonus',
];

/**
 * Whether a member's completion waits for a parent. Tasks with points do unless this was switched off
 * on the task; without points only an explicit `true` holds them.
 */
export function needsApproval(item: Pick<TodoItem, 'points' | 'requiresApproval'>): boolean {
  if (item.requiresApproval === false) return false;
  return Boolean(item.requiresApproval) || Number(item.points ?? 0) > 0;
}

/** True for scheduled recurring rules (excludes one-off and on-demand bonus tasks). */
export function isRecurringRecurrence(recurrence?: TodoRecurrence): boolean {
  return (
    recurrence === 'daily' ||
    recurrence === 'weekly' ||
    recurrence === 'monthly' ||
    recurrence === 'yearly' ||
    recurrence === 'custom'
  );
}

/** Clamps a custom recurrence interval to an integer >= 1 (default 1). */
export function normalizeRecurrenceIntervalDays(value?: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 1;
  return Math.max(1, Math.min(3650, Math.floor(num)));
}

/** Parses `YYYY-MM-DD` to a UTC-safe date object anchored at UTC noon. */
export function parseIsoDateOnly(raw?: string): { year: number; month: number; day: number } | null {
  if (typeof raw !== 'string') return null;
  const m = ISO_DATE_RE.exec(raw.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1) return null;
  const maxDay = daysInMonth(year, month);
  if (day > maxDay) return null;
  return { year, month, day };
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function formatIsoDateOnly(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function addDaysIso(iso: string, days: number): string {
  const parsed = parseIsoDateOnly(iso);
  if (!parsed) return iso;
  const dt = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + Math.trunc(days)));
  return formatIsoDateOnly(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/**
 * Adds `months` to a calendar date and clamps the day to the target month's length
 * (e.g. Jan 31 + 1 month -> Feb 28/29; Feb 29 2024 + 12 months -> Feb 28 2025).
 */
export function addMonthsClampedIso(iso: string, months: number): string {
  const parsed = parseIsoDateOnly(iso);
  if (!parsed) return iso;
  const totalMonths = parsed.year * 12 + (parsed.month - 1) + Math.trunc(months);
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12 + 1;
  const targetDay = Math.min(parsed.day, daysInMonth(targetYear, targetMonth));
  return formatIsoDateOnly(targetYear, targetMonth, targetDay);
}

/** Day of week (0 = Sun .. 6 = Sat) for an ISO `YYYY-MM-DD` date. */
export function isoWeekday(iso: string): number {
  const parsed = parseIsoDateOnly(iso);
  if (!parsed) return 0;
  return new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day)).getUTCDay();
}

/**
 * Computes the next `YYYY-MM-DD` due date after completing a recurring task on `completedDateIso`.
 * Returns `undefined` for non-recurring tasks (`once`, `bonus`, or invalid dates).
 */
export function calculateNextDueDate(
  item: Pick<TodoItem, 'recurrence' | 'recurrenceDays' | 'recurrenceIntervalDays' | 'dueDate'>,
  completedDateIso: string
): string | undefined {
  const rec = item.recurrence ?? 'once';
  if (!isRecurringRecurrence(rec)) return undefined;
  const completed = parseIsoDateOnly(completedDateIso) ? completedDateIso.trim() : '';
  if (!completed) return undefined;

  const validDue = parseIsoDateOnly(item.dueDate) ? item.dueDate!.trim() : '';
  // If completed before or on the current due date, advance from the due date; otherwise from completion
  const anchor = validDue && validDue >= completed ? validDue : completed;

  if (rec === 'daily') {
    return addDaysIso(anchor, 1);
  }

  if (rec === 'custom') {
    const step = normalizeRecurrenceIntervalDays(item.recurrenceIntervalDays);
    return addDaysIso(anchor, step);
  }

  if (rec === 'weekly') {
    const days = Array.isArray(item.recurrenceDays)
      ? Array.from(new Set(item.recurrenceDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))).sort(
          (a, b) => a - b
        )
      : [];
    if (days.length === 0) {
      return addDaysIso(anchor, 7);
    }
    for (let offset = 1; offset <= 7; offset++) {
      const candidate = addDaysIso(anchor, offset);
      if (days.includes(isoWeekday(candidate))) return candidate;
    }
    return addDaysIso(anchor, 7);
  }

  if (rec === 'monthly' || rec === 'yearly') {
    const monthStep = rec === 'monthly' ? 1 : 12;
    const base = validDue || completed;
    for (let k = 1; k <= 1200; k++) {
      const candidate = addMonthsClampedIso(base, k * monthStep);
      if (candidate > completed) return candidate;
    }
    return addMonthsClampedIso(completed, monthStep);
  }

  return undefined;
}

/** Human-readable recurrence label shared across task lists and dialogs. */
export function formatRecurrenceLabel(
  item: Pick<TodoItem, 'recurrence' | 'recurrenceIntervalDays'>,
  lang: 'de' | 'en'
): string {
  const rec = item.recurrence ?? 'once';
  if (rec === 'daily') return lang === 'de' ? 'Täglich' : 'Daily';
  if (rec === 'weekly') return lang === 'de' ? 'Wöchentlich' : 'Weekly';
  if (rec === 'monthly') return lang === 'de' ? 'Monatlich' : 'Monthly';
  if (rec === 'yearly') return lang === 'de' ? 'Jährlich' : 'Yearly';
  if (rec === 'custom') {
    const n = normalizeRecurrenceIntervalDays(item.recurrenceIntervalDays);
    if (lang === 'de') return n === 1 ? 'Alle 1 Tag' : `Alle ${n} Tage`;
    return n === 1 ? 'Every 1 day' : `Every ${n} days`;
  }
  if (rec === 'bonus') return lang === 'de' ? 'Bei Bedarf / Bonus' : 'On demand / Bonus';
  return lang === 'de' ? 'Einmalig' : 'Once';
}

export interface TodoCalendarOccurrence {
  /** Local ISO date `YYYY-MM-DD`. */
  date: string;
  /** False for the task's actual current `dueDate`; true for future projected recurrences. */
  isProjected: boolean;
}

/**
 * Projects a task's actual due date and future recurring preview occurrences within the inclusive
 * ISO date range `[rangeStartIso, rangeEndIso]`. Tasks without a valid `dueDate` return `[]`.
 * For `monthly` and `yearly` tasks, projection anchors to the original `dueDate` so month-end dates
 * (e.g. Jan 31 -> Feb 28 -> Mar 31) do not drift downward across months.
 */
export function projectTaskOccurrencesInRange(
  item: Pick<TodoItem, 'recurrence' | 'recurrenceDays' | 'recurrenceIntervalDays' | 'dueDate'>,
  rangeStartIso: string,
  rangeEndIso: string
): TodoCalendarOccurrence[] {
  if (!parseIsoDateOnly(rangeStartIso) || !parseIsoDateOnly(rangeEndIso)) return [];
  const start = rangeStartIso.trim();
  const end = rangeEndIso.trim();
  if (start > end) return [];

  const due = parseIsoDateOnly(item.dueDate) ? item.dueDate!.trim() : '';
  if (!due) return [];

  const out: TodoCalendarOccurrence[] = [];
  const seen = new Set<string>();
  const push = (date: string, isProjected: boolean) => {
    if (date < start || date > end || seen.has(date)) return;
    seen.add(date);
    out.push({ date, isProjected });
  };

  push(due, false);

  const rec = item.recurrence ?? 'once';
  if (!isRecurringRecurrence(rec) || due >= end) {
    return out;
  }

  if (rec === 'monthly' || rec === 'yearly') {
    const monthStep = rec === 'monthly' ? 1 : 12;
    for (let k = 1; k <= 1200; k++) {
      const candidate = addMonthsClampedIso(due, k * monthStep);
      if (candidate > end) break;
      push(candidate, true);
    }
    return out;
  }

  let cursor = due;
  for (let step = 0; step < 1000; step++) {
    const next = calculateNextDueDate({ ...item, dueDate: undefined }, cursor);
    if (!next || next <= cursor || next > end) break;
    push(next, true);
    cursor = next;
  }

  return out;
}
