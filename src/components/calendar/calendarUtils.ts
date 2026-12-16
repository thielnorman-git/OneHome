import type { CalendarEvent } from '@shared/types';

export type CalendarLayoutMode = 'week' | 'five_day' | 'month' | 'profiles' | 'day' | 'agenda';

/** ISO-8601 Monday-first weekday labels (weekStartsOn: 1, Mon–Sun). */
export const WEEKDAYS_SHORT_DE = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'] as const;
export const WEEKDAYS_SHORT_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export const WEEKDAYS_COMPACT_DE = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'] as const;
export const WEEKDAYS_COMPACT_EN = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'] as const;

/** Monday-first weekday descriptors mapping ISO order (Mo..So) to JS Date.getDay() values (1..6, 0). */
export const MONDAY_FIRST_WEEKDAYS: ReadonlyArray<{ jsDay: number; de: string; en: string }> = [
  { jsDay: 1, de: 'Mo', en: 'Mon' },
  { jsDay: 2, de: 'Di', en: 'Tue' },
  { jsDay: 3, de: 'Mi', en: 'Wed' },
  { jsDay: 4, de: 'Do', en: 'Thu' },
  { jsDay: 5, de: 'Fr', en: 'Fri' },
  { jsDay: 6, de: 'Sa', en: 'Sat' },
  { jsDay: 0, de: 'So', en: 'Sun' },
];

/** Local YYYY-MM-DD key without UTC midnight drift. */
export function toLocalDateKey(input: Date | string): string {
  const d = typeof input === 'string' ? new Date(input) : input;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Return a new Date normalized to local noon to avoid DST/midnight edge cases. */
export function atLocalNoon(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0, 0);
}

export function addDays(d: Date, days: number): Date {
  const next = new Date(d);
  next.setDate(next.getDate() + days);
  return next;
}

export function addMonths(d: Date, months: number): Date {
  return new Date(d.getFullYear(), d.getMonth() + months, 1, 12, 0, 0, 0);
}

/** Monday-first start of the week containing `d`. */
export function startOfIsoWeek(d: Date): Date {
  const noon = atLocalNoon(d);
  const day = noon.getDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  return addDays(noon, diff);
}

/** 7 dates (Mon..Sun) for the week containing `anchor`. */
export function getWeekDays(anchor: Date): Date[] {
  const start = startOfIsoWeek(anchor);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

/** 35 or 42 dates (Mon..Sun rows) covering the full month of `anchor`. */
export function getMonthGridDays(anchor: Date): Date[] {
  const firstOfMonth = new Date(anchor.getFullYear(), anchor.getMonth(), 1, 12, 0, 0, 0);
  const lastOfMonth = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0, 12, 0, 0, 0);
  const gridStart = startOfIsoWeek(firstOfMonth);
  const totalDays = Math.ceil(((lastOfMonth.getTime() - gridStart.getTime()) / 86400000 + 1) / 7) * 7;
  const cellCount = Math.max(35, totalDays);
  return Array.from({ length: cellCount }, (_, i) => addDays(gridStart, i));
}

export function minutesSinceMidnight(d: Date): number {
  return d.getHours() * 60 + d.getMinutes();
}

export function formatTimeShort(d: Date): string {
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export function formatDuration(startIso: string, endIso: string): string {
  const mins = Math.max(0, Math.round((new Date(endIso).getTime() - new Date(startIso).getTime()) / 60000));
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export function formatRelativeCountdown(targetMs: number, nowMs: number): string {
  const diffMin = Math.round((targetMs - nowMs) / 60000);
  if (diffMin <= 0) return 'now';
  if (diffMin < 60) return `in ${diffMin}m`;
  const h = Math.floor(diffMin / 60);
  const m = diffMin % 60;
  if (h < 24) return m > 0 ? `in ${h}h ${m}m` : `in ${h}h`;
  const days = Math.floor(h / 24);
  return `in ${days}d`;
}

export function formatRelativeAge(iso?: string): string {
  if (!iso) return 'Never';
  const diffSec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  return `${Math.floor(diffSec / 3600)}h ago`;
}

/**
 * Filtert einen Kalendertermin gegen Suchbegriff (Titel, Notizen/Beschreibung, Ort,
 * Kalendername, Stundenplan-Metadaten sowie zugeordnete Personen/Profile).
 */
export function matchesCalendarSearch(
  ev: CalendarEvent,
  rawQuery: string,
  assignedProfileNames: readonly string[] = []
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const haystack = [
    ev.title,
    ev.location,
    ev.description,
    ev.sourceName,
    ev.meta?.subject,
    ev.meta?.teacher,
    ev.meta?.room,
    ev.meta?.className,
    ...assignedProfileNames,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return haystack.includes(q);
}

export interface PositionedEvent {
  event: CalendarEvent;
  startMin: number;
  endMin: number;
  col: number;
  totalCols: number;
}

/**
 * Assign side-by-side columns to overlapping timed events on a single day
 * using connected overlap clusters so concurrent events never obscure each other.
 */
export function layoutDayTimedEvents(dayEvents: CalendarEvent[]): PositionedEvent[] {
  const timed = dayEvents
    .filter((ev) => !ev.allDay)
    .map((ev) => {
      const s = new Date(ev.start);
      const e = new Date(ev.end);
      const startMin = minutesSinceMidnight(s);
      const rawEnd = minutesSinceMidnight(e);
      const endMin = Math.max(startMin + 25, rawEnd > startMin ? rawEnd : startMin + 45);
      return { event: ev, startMin, endMin };
    })
    .sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);

  if (timed.length === 0) return [];

  // Partition into overlap clusters
  const clusters: Array<typeof timed> = [];
  let currentCluster: typeof timed = [];
  let clusterEnd = -1;

  for (const item of timed) {
    if (currentCluster.length === 0 || item.startMin < clusterEnd) {
      currentCluster.push(item);
      clusterEnd = Math.max(clusterEnd, item.endMin);
    } else {
      clusters.push(currentCluster);
      currentCluster = [item];
      clusterEnd = item.endMin;
    }
  }
  if (currentCluster.length > 0) clusters.push(currentCluster);

  const positioned: PositionedEvent[] = [];

  for (const cluster of clusters) {
    const colEnds: number[] = [];
    const assigned: Array<{ item: (typeof timed)[number]; col: number }> = [];

    for (const item of cluster) {
      let placedCol = colEnds.findIndex((end) => end <= item.startMin);
      if (placedCol === -1) {
        placedCol = colEnds.length;
        colEnds.push(item.endMin);
      } else {
        colEnds[placedCol] = item.endMin;
      }
      assigned.push({ item, col: placedCol });
    }

    const totalCols = Math.max(1, colEnds.length);
    for (const entry of assigned) {
      positioned.push({
        event: entry.item.event,
        startMin: entry.item.startMin,
        endMin: entry.item.endMin,
        col: entry.col,
        totalCols,
      });
    }
  }

  return positioned;
}

/** ISO week number (1..53) for header context. */
export function getIsoWeekNumber(d: Date): number {
  const target = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  return Math.ceil(((target.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}
