/**
 * The overview's calendar module: entries grouped per day (today, tomorrow, the week after), and per day split into
 * notes (holiday, info), appointments and tasks. Grouping comes first, cutting a list short is up to the view.
 */
import type { CalendarEvent, CalendarSource } from '@shared/types';
import { classifyEvent, type EventKind } from '@shared/classifyEvent';
import { dayKeyInZone } from '@shared/timeZone';
import { firstDayKey, lastDayKey, sortCalendarEntries } from './calendarOrder';

/** Days shown after tomorrow. */
export const OUTLOOK_DAYS = 7;

export interface AgendaNote {
  event: CalendarEvent;
  kind: Exclude<EventKind, 'appointment'>;
}

export interface AgendaDay {
  dayKey: string;
  notes: AgendaNote[];
  appointments: CalendarEvent[];
  tasks: CalendarEvent[];
}

export interface Agenda {
  today: AgendaDay;
  tomorrow: AgendaDay;
  outlook: AgendaDay[];
  /** Appointments that start after the outlook, so that a quiet week does not look like an empty calendar. */
  later: CalendarEvent[];
}

export function shiftDayKey(dayKey: string, days: number): string {
  const [y, m, d] = dayKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** `entries` are already filtered (visible calendars, nothing finished or over). */
export function buildAgenda(
  entries: CalendarEvent[],
  sources: CalendarSource[],
  nowMs: number,
  zone: string
): Agenda {
  const sourceById = new Map(sources.map((s) => [s.id, s]));
  const todayKey = dayKeyInZone(nowMs, zone);
  const sorted = sortCalendarEntries(entries, zone);

  const day = (offset: number): AgendaDay => {
    const dayKey = shiftDayKey(todayKey, offset);
    const result: AgendaDay = { dayKey, notes: [], appointments: [], tasks: [] };
    for (const event of sorted) {
      // A multi-day entry belongs to every day it covers
      if (firstDayKey(event, zone) > dayKey || lastDayKey(event, zone) < dayKey) continue;
      if (event.meta?.task) {
        result.tasks.push(event);
        continue;
      }
      const kind = classifyEvent(event, sourceById.get(event.sourceId));
      if (kind === 'appointment') result.appointments.push(event);
      else result.notes.push({ event, kind });
    }
    return result;
  };

  const lastKey = shiftDayKey(todayKey, 1 + OUTLOOK_DAYS);
  return {
    today: day(0),
    tomorrow: day(1),
    outlook: Array.from({ length: OUTLOOK_DAYS }, (_, i) => day(2 + i)),
    later: sorted.filter(
      (ev) =>
        !ev.meta?.task &&
        firstDayKey(ev, zone) > lastKey &&
        classifyEvent(ev, sourceById.get(ev.sourceId)) === 'appointment'
    ),
  };
}
