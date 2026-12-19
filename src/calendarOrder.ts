/**
 * Order and expiry of calendar entries (calendar, kiosk tile, overview widget), in the zone of the
 * household (see `shared/timeZone.ts`): day block on top, timed entries ascending below, expired and
 * finished entries gone in the present view.
 */
import type { CalendarEvent } from '@shared/types';
import { NAIVE_DATE_TIME, dayKeyInZone, previousDayKey } from '@shared/timeZone';

const DAY_MS = 86_400_000;

/** All-day entries and tasks, plus midnight-to-evening entries (`T00:00:00` .. `T23:59:00`) count as the day block. */
export function isDayBlockEntry(ev: CalendarEvent): boolean {
  if (ev.allDay || ev.meta?.task) return true;
  const start = new Date(ev.start);
  const end = new Date(ev.end);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return false;
  const midnight = /T00:00(?::00)?(?:\.0+)?$/.test(ev.start);
  return midnight && end.getTime() - start.getTime() >= DAY_MS - 3_600_000;
}

export function firstDayKey(ev: CalendarEvent, zone: string): string {
  return dayKeyInZone(ev.start, zone);
}

/** Last calendar day of an entry (an end at exactly midnight is exclusive). */
export function lastDayKey(ev: CalendarEvent, zone: string): string {
  const first = firstDayKey(ev, zone);
  const start = new Date(ev.start).getTime();
  const end = new Date(ev.end).getTime();
  if (Number.isNaN(end) || end <= start) return first;
  const naive = NAIVE_DATE_TIME.exec(ev.end.trim());
  let last: string;
  if (naive) {
    // Names a day, not an instant: a plain end at 00:00 is the start of the next day
    last = /T00:00(?::00)?(?:\.0+)?$/.test(ev.end.trim()) || !ev.end.includes('T') ? previousDayKey(naive[1]) : naive[1];
  } else {
    last = dayKeyInZone(end - 1, zone);
  }
  return last < first ? first : last;
}
/** Day by day: the day block first, then the timed entries strictly by start time. */
export function compareCalendarEntries(zone: string) {
  return (a: CalendarEvent, b: CalendarEvent): number => {
    const dayA = firstDayKey(a, zone);
    const dayB = firstDayKey(b, zone);
    if (dayA !== dayB) return dayA < dayB ? -1 : 1;
    const blockA = isDayBlockEntry(a);
    const blockB = isDayBlockEntry(b);
    if (blockA !== blockB) return blockA ? -1 : 1;
    const diff = new Date(a.start).getTime() - new Date(b.start).getTime();
    return diff !== 0 ? diff : a.title.localeCompare(b.title);
  };
}

export function sortCalendarEntries(list: CalendarEvent[], zone: string): CalendarEvent[] {
  return [...list].sort(compareCalendarEntries(zone));
}

/**
 * Over by time: with `end` once `now >= end`, with only a start once `now >= start`. The day block
 * stays until its calendar day ends.
 */
export function isEntryExpired(ev: CalendarEvent, nowMs: number, zone: string): boolean {
  if (isDayBlockEntry(ev)) return lastDayKey(ev, zone) < dayKeyInZone(nowMs, zone);
  const start = new Date(ev.start).getTime();
  const end = new Date(ev.end).getTime();
  return nowMs >= (Number.isNaN(end) || end <= start ? start : end);
}

/** A task ticked off, or the day of a repeating task ticked off (`occurrenceDone`, already folded into `done`). */
export function isEntryFinished(ev: CalendarEvent): boolean {
  return Boolean(ev.meta?.task?.done);
}

/**
 * The present view: what is finished or over disappears (nothing is deleted, the history shows it
 * again). Only today and later days are touched: past days that are navigated to stay complete.
 * `upcomingOnly` is for short lists (widget, kiosk tile) that never show anything past.
 */
export function hideFinishedAndExpired(
  list: CalendarEvent[],
  nowMs: number,
  zone: string,
  options: { upcomingOnly?: boolean } = {}
): CalendarEvent[] {
  const today = dayKeyInZone(nowMs, zone);
  return list.filter((ev) => {
    const day = firstDayKey(ev, zone);
    if (isEntryFinished(ev) && (options.upcomingOnly || day >= today)) return false;
    if (options.upcomingOnly) return !isEntryExpired(ev, nowMs, zone);
    return !(day === today && isEntryExpired(ev, nowMs, zone));
  });
}

/**
 * Short lists: at most `limit` entries, appointments before tasks when it has to be cut (a task never
 * pushes an appointment out); the kept ones stay in their sorted order.
 */
export function capKeepingAppointments(sorted: CalendarEvent[], limit: number): CalendarEvent[] {
  if (sorted.length <= limit) return sorted;
  const events = sorted.filter((ev) => !ev.meta?.task).slice(0, limit);
  const tasks = sorted.filter((ev) => ev.meta?.task).slice(0, Math.max(0, limit - events.length));
  const keep = new Set<CalendarEvent>([...events, ...tasks]);
  return sorted.filter((ev) => keep.has(ev));
}
