/**
 * What a calendar entry is: a public holiday / school holiday (by its calendar), a note for information
 * (opening hours, refuse collection) or an appointment. `classifySpecialDay` is the detection of the kiosk day
 * (`src/kioskDay.ts`), shared so that both views cannot drift apart.
 */
import type { CalendarEvent, CalendarSource } from './types.js';

export type EventKind = 'appointment' | 'holiday' | 'info';
export type SpecialDayKind = 'holiday' | 'birthday';

const BIRTHDAY_CALENDAR_RE = /geburtstag|birthdays?|#contacts@group\.v\.calendar\.google\.com/i;
const HOLIDAY_CALENDAR_RE = /feiertag|holidays?|schulferien|#holiday@group\.v\.calendar\.google\.com/i;
const BIRTHDAY_EVENT_RE = /\bgeburtstag\b|\bbirthday\b|🎂/i;
const HOLIDAY_EVENT_RE = /\bfeiertag\b|\bpublic holiday\b|\bbank holiday\b/i;
/** A calendar simply called "Ferien" (only for `classifyEvent`; the kiosk keeps its own rule). */
const VACATION_CALENDAR_RE = /\bferien\b/i;
// `\b` does not know umlauts, so the word boundaries are spelled out
const INFO_TITLE_RE =
  /(?<![\p{L}\p{N}])(?:öffnungszeiten|geschlossen|(?:rest|bio|sperr|papier)?müll(?:abfuhr)?|\p{L}*abfuhr|info:)(?![\p{L}\p{N}])/iu;

function sourceText(event: CalendarEvent, source?: CalendarSource): string {
  return [source?.name, source?.googleCalendarId, source?.url, event.sourceName].filter(Boolean).join(' ');
}

/**
 * Classifies calendar entries that represent a public holiday or birthday (by calendar name/ID/URL
 * or all-day event wording) so they can be shown separately from regular family appointments.
 */
export function classifySpecialDay(event: CalendarEvent, source?: CalendarSource): SpecialDayKind | null {
  const sourceHaystack = sourceText(event, source);
  if (BIRTHDAY_CALENDAR_RE.test(sourceHaystack)) return 'birthday';
  if (HOLIDAY_CALENDAR_RE.test(sourceHaystack)) return 'holiday';

  if (event.allDay) {
    const eventHaystack = [event.title, event.description].filter(Boolean).join(' ');
    if (BIRTHDAY_EVENT_RE.test(eventHaystack)) return 'birthday';
    if (HOLIDAY_EVENT_RE.test(eventHaystack)) return 'holiday';
  }
  return null;
}

/** Tasks are not calendar entries in this sense: callers keep them apart, here they are never "info". */
export function classifyEvent(event: CalendarEvent, source?: CalendarSource): EventKind {
  if (event.meta?.entryType === 'task') return 'appointment';
  const special = classifySpecialDay(event, source);
  if (special === 'holiday' || VACATION_CALENDAR_RE.test(sourceText(event, source))) return 'holiday';
  if (special !== 'birthday' && INFO_TITLE_RE.test(event.title)) return 'info';
  return 'appointment';
}
