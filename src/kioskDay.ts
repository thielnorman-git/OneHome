/**
 * Today's (and tomorrow's appointments) data for the screensaver kiosk: appointments, the
 * children's timetables and the school's messages. Pure selector over the snapshot, so it shows
 * only what the current session received.
 */
import type { CalendarEvent, CalendarSource, FamilyProfile, WebUntisSourceExtras } from '@shared/types';

export type KioskLessonStatus = 'regular' | 'room_change' | 'substitution' | 'cancelled';

export interface KioskLesson {
  id: string;
  sourceId: string;
  /** ISO timestamps */
  start: string;
  end: string;
  subject: string;
  status: KioskLessonStatus;
  isExam: boolean;
  room?: string;
  originalRoom?: string;
  teacher?: string;
  originalTeacher?: string;
  /** Substitution text, else the lesson's info */
  note?: string;
}

export interface KioskChildDay {
  profile: FamilyProfile;
  sourceIds: string[];
  /** Sorted by start; empty when no lessons are scheduled */
  lessons: KioskLesson[];
  /** True if any lesson is not `regular` */
  hasChanges: boolean;
}

export interface KioskMessage {
  id: string;
  /** `message`: sent to the account, `news`: message of the day, `system`: school-wide notice */
  kind: 'message' | 'news' | 'system';
  title: string;
  body: string;
  sender?: string;
  sourceIds: string[];
  /** Children whose timetable received it */
  profileIds: string[];
}

export type KioskAppointmentDay = 'today' | 'tomorrow' | 'future';

export type KioskSpecialDayKind = 'holiday' | 'birthday';

export interface KioskSpecialDay {
  id: string;
  kind: KioskSpecialDayKind;
  title: string;
  sourceId: string;
  sourceName?: string;
}

export interface KioskAppointment {
  /** Stable per-day key so multi-day events can appear on both today and tomorrow */
  key: string;
  day: KioskAppointmentDay;
  /** Local YYYY-MM-DD */
  date: string;
  event: CalendarEvent;
}

export type KioskTimelineItem =
  | {
      kind: 'appointment';
      key: string;
      day: KioskAppointmentDay;
      date: string;
      allDay: boolean;
      startMs: number;
      endMs: number;
      title: string;
      sourceName: string;
      event: CalendarEvent;
    }
  | {
      kind: 'school';
      key: string;
      day: KioskAppointmentDay;
      date: string;
      allDay: boolean;
      startMs: number;
      endMs: number;
      title: string;
      sourceName: string;
      profile: FamilyProfile;
      lesson: KioskLesson;
    };

export interface KioskDay {
  /** Local YYYY-MM-DD (today) */
  date: string;
  /** Local YYYY-MM-DD (tomorrow) */
  tomorrowDate: string;
  /** Remaining regular events for today (excluding ended events, WebUntis, holidays & birthdays); all-day first, then by start */
  appointments: CalendarEvent[];
  /** Tomorrow's regular events of all visible calendars (excluding WebUntis, holidays & birthdays); all-day first, then by start */
  tomorrowAppointments: CalendarEvent[];
  /** Remaining regular calendar appointments for today followed by tomorrow; falls back to the next future appointment(s) when both are empty */
  upcomingAppointments: KioskAppointment[];
  /** Unified chronological list of regular calendar appointments AND WebUntis lesson highlights (merged before sorting and fallback limiting) */
  upcomingItems: KioskTimelineItem[];
  /** True when `upcomingAppointments` / `upcomingItems` contains fallback events beyond tomorrow */
  usingFutureFallback: boolean;
  /** Today's holidays and birthdays, separated from regular appointments */
  specialDays: KioskSpecialDay[];
  children: KioskChildDay[];
  messages: KioskMessage[];
}

export interface KioskDayInput {
  events: CalendarEvent[];
  webUntisData: WebUntisSourceExtras[];
  calendarSources: CalendarSource[];
  profiles: FamilyProfile[];
  now: Date;
}

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const BIRTHDAY_CALENDAR_RE = /geburtstag|birthdays?|#contacts@group\.v\.calendar\.google\.com/i;
const HOLIDAY_CALENDAR_RE = /feiertag|holidays?|schulferien|#holiday@group\.v\.calendar\.google\.com/i;
const BIRTHDAY_EVENT_RE = /\bgeburtstag\b|\bbirthday\b|🎂/i;
const HOLIDAY_EVENT_RE = /\bfeiertag\b|\bpublic holiday\b|\bbank holiday\b/i;

/**
 * Classifies calendar entries that represent a public holiday or birthday (by calendar name/ID/URL
 * or all-day event wording) so they can be shown separately from regular family appointments.
 */
export function classifySpecialDay(
  event: CalendarEvent,
  source?: CalendarSource
): KioskSpecialDayKind | null {
  const sourceHaystack = [source?.name, source?.googleCalendarId, source?.url, event.sourceName]
    .filter(Boolean)
    .join(' ');
  if (BIRTHDAY_CALENDAR_RE.test(sourceHaystack)) return 'birthday';
  if (HOLIDAY_CALENDAR_RE.test(sourceHaystack)) return 'holiday';

  if (event.allDay) {
    const eventHaystack = [event.title, event.description].filter(Boolean).join(' ');
    if (BIRTHDAY_EVENT_RE.test(eventHaystack)) return 'birthday';
    if (HOLIDAY_EVENT_RE.test(eventHaystack)) return 'holiday';
  }
  return null;
}

export function localDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Parses event timestamps without UTC drift for date-only strings (`YYYY-MM-DD`).
 * Full ISO timestamps are parsed via `Date.parse`.
 */
export function parseEventTimestamp(raw: string): number {
  const trimmed = raw.trim();
  const match = DATE_ONLY_RE.exec(trimmed);
  if (match) {
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 0, 0, 0, 0).getTime();
  }
  return new Date(trimmed).getTime();
}

/** Maximum number of future fallback appointments shown when neither today nor tomorrow has any. */
const FUTURE_FALLBACK_LIMIT = 5;

/**
 * Returns true if a timed calendar event has completely ended (`end <= nowMs`).
 * All-day events stay visible for the entire day and are only removed once the next day begins.
 */
export function isKioskEventEnded(event: CalendarEvent, nowMs: number): boolean {
  if (event.allDay) return false;
  const parsedEnd = event.end ? parseEventTimestamp(event.end) : Number.NaN;
  const parsedStart = parseEventTimestamp(event.start);
  const end = Number.isNaN(parsedEnd) ? parsedStart : parsedEnd;
  if (Number.isNaN(end)) return false;
  return end <= nowMs;
}

function isOnDay(event: CalendarEvent, dayStart: number, nextDay: number): boolean {
  const start = parseEventTimestamp(event.start);
  if (Number.isNaN(start) || start >= nextDay) return false;
  const parsedEnd = event.end ? parseEventTimestamp(event.end) : start;
  const end = Number.isNaN(parsedEnd) ? start : parsedEnd;
  // An end at exact midnight (exclusive all-day end) does not reach into the following day
  return start >= dayStart || end > dayStart;
}

function resolveEndMs(startMs: number, rawEnd?: string): number {
  const parsedEnd = rawEnd ? parseEventTimestamp(rawEnd) : Number.NaN;
  return Number.isNaN(parsedEnd) ? startMs : parsedEnd;
}

function compareDayEvents(a: CalendarEvent, b: CalendarEvent): number {
  const aAllDay = Boolean(a.allDay);
  const bAllDay = Boolean(b.allDay);
  if (aAllDay !== bAllDay) return Number(bAllDay) - Number(aAllDay);
  if (!aAllDay) {
    const aStart = parseEventTimestamp(a.start);
    const bStart = parseEventTimestamp(b.start);
    if (aStart !== bStart) return aStart - bStart;
    const aEnd = resolveEndMs(aStart, a.end);
    const bEnd = resolveEndMs(bStart, b.end);
    if (aEnd !== bEnd) return aEnd - bEnd;
  }
  return a.title.localeCompare(b.title) || (a.sourceName ?? '').localeCompare(b.sourceName ?? '');
}

/**
 * Strictly chronological comparator for merged calendar and WebUntis entries within the same day:
 * all-day first (title, source), then timed entries by startMs, endMs, title, source.
 */
export function compareKioskTimelineItems(a: KioskTimelineItem, b: KioskTimelineItem): number {
  if (a.date !== b.date) return a.date.localeCompare(b.date);
  if (a.allDay !== b.allDay) return Number(b.allDay) - Number(a.allDay);
  if (!a.allDay) {
    if (a.startMs !== b.startMs) return a.startMs - b.startMs;
    if (a.endMs !== b.endMs) return a.endMs - b.endMs;
  }
  return a.title.localeCompare(b.title) || a.sourceName.localeCompare(b.sourceName) || a.key.localeCompare(b.key);
}

function dedupeById(events: CalendarEvent[]): CalendarEvent[] {
  const seen = new Set<string>();
  const out: CalendarEvent[] = [];
  for (const ev of events) {
    if (seen.has(ev.id)) continue;
    seen.add(ev.id);
    out.push(ev);
  }
  return out;
}

function toLesson(event: CalendarEvent): KioskLesson {
  const meta = event.meta ?? {};
  const roomChanged = Boolean(meta.originalRoom);
  const substituted = Boolean(meta.originalTeacher || meta.substText) || (meta.code === 'irregular' && !roomChanged);
  return {
    id: event.id,
    sourceId: event.sourceId,
    start: event.start,
    end: event.end,
    subject: meta.subject || event.title,
    status:
      meta.code === 'cancelled' ? 'cancelled' : substituted ? 'substitution' : roomChanged ? 'room_change' : 'regular',
    isExam: meta.entryType === 'exam',
    room: meta.room,
    originalRoom: meta.originalRoom,
    teacher: meta.teacher,
    originalTeacher: meta.originalTeacher,
    note: meta.substText || meta.info,
  };
}

export function selectKioskDay({ events, webUntisData, calendarSources, profiles, now }: KioskDayInput): KioskDay {
  const todayDateObj = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const tomorrowDateObj = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const dayAfterDateObj = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2);

  const date = localDateKey(todayDateObj);
  const tomorrowDate = localDateKey(tomorrowDateObj);
  const dayStart = todayDateObj.getTime();
  const nextDay = tomorrowDateObj.getTime();
  const dayAfterTomorrow = dayAfterDateObj.getTime();

  const visibleSources = calendarSources.filter((s) => s.enabled && s.visible !== false && !s.hidden);
  const sourceById = new Map(calendarSources.map((s) => [s.id, s]));
  const hiddenOrDisabledIds = new Set(
    calendarSources.filter((s) => !s.enabled || s.visible === false || s.hidden).map((s) => s.id)
  );
  const untisIds = new Set(visibleSources.filter((s) => s.type === 'webuntis').map((s) => s.id));
  const allUntisIds = new Set(calendarSources.filter((s) => s.type === 'webuntis').map((s) => s.id));

  const isVisibleCalendarEvent = (e: CalendarEvent) =>
    e.sourceType !== 'webuntis' && !allUntisIds.has(e.sourceId) && !hiddenOrDisabledIds.has(e.sourceId);

  const todays = events.filter((e) => isOnDay(e, dayStart, nextDay)).sort(compareDayEvents);
  const todaysNonUntis = dedupeById(todays.filter(isVisibleCalendarEvent));
  const tomorrowsNonUntis = dedupeById(
    events.filter((e) => isVisibleCalendarEvent(e) && isOnDay(e, nextDay, dayAfterTomorrow)).sort(compareDayEvents)
  );

  const specialDayMap = new Map<string, KioskSpecialDay>();
  const nowMs = now.getTime();
  const appointments: CalendarEvent[] = [];
  for (const ev of todaysNonUntis) {
    const specialKind = classifySpecialDay(ev, sourceById.get(ev.sourceId));
    if (specialKind) {
      const dedupeKey = `${specialKind}|${ev.title.trim().toLowerCase()}`;
      if (!specialDayMap.has(dedupeKey)) {
        specialDayMap.set(dedupeKey, {
          id: ev.id,
          kind: specialKind,
          title: ev.title,
          sourceId: ev.sourceId,
          sourceName: ev.sourceName,
        });
      }
    } else if (!isKioskEventEnded(ev, nowMs)) {
      appointments.push(ev);
    }
  }

  const tomorrowAppointments = tomorrowsNonUntis.filter(
    (ev) => !classifySpecialDay(ev, sourceById.get(ev.sourceId))
  );
  const specialDays = [...specialDayMap.values()];

  const childTimetables = profiles.flatMap((profile) => {
    if (profile.role !== 'member') return [];
    const sourceIds = (profile.assignedTimetableIds ?? []).filter((id) => untisIds.has(id));
    return sourceIds.length > 0 ? [{ profile, sourceIds }] : [];
  });

  const isLessonEvent = (e: CalendarEvent) =>
    e.sourceType === 'webuntis' && e.meta?.entryType !== 'homework' && e.meta?.entryType !== 'message';

  const makeAppointmentItem = (
    event: CalendarEvent,
    day: KioskAppointmentDay,
    itemDate: string
  ): KioskTimelineItem => {
    const startMs = parseEventTimestamp(event.start);
    return {
      kind: 'appointment',
      key: `appt::${itemDate}::${event.id}`,
      day,
      date: itemDate,
      allDay: Boolean(event.allDay),
      startMs,
      endMs: resolveEndMs(startMs, event.end),
      title: event.title,
      sourceName: event.sourceName || sourceById.get(event.sourceId)?.name || '',
      event,
    };
  };

  const collectSchoolHighlights = (
    pool: CalendarEvent[],
    day: KioskAppointmentDay,
    resolveDate: (ev: CalendarEvent) => string,
    excludeEnded: boolean
  ): KioskTimelineItem[] => {
    const out: KioskTimelineItem[] = [];
    const seen = new Set<string>();
    for (const { profile, sourceIds } of childTimetables) {
      for (const ev of pool) {
        if (!isLessonEvent(ev) || !sourceIds.includes(ev.sourceId)) continue;
        if (excludeEnded && isKioskEventEnded(ev, nowMs)) continue;
        const lesson = toLesson(ev);
        if (lesson.status === 'regular' && !lesson.isExam) continue;
        const itemDate = resolveDate(ev);
        const dedupeKey = `${itemDate}::${profile.id}::${ev.id}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        const startMs = parseEventTimestamp(ev.start);
        out.push({
          kind: 'school',
          key: `school::${dedupeKey}`,
          day,
          date: itemDate,
          allDay: Boolean(ev.allDay),
          startMs,
          endMs: resolveEndMs(startMs, ev.end),
          title: lesson.subject,
          sourceName: profile.displayName || profile.name || ev.sourceName || '',
          profile,
          lesson,
        });
      }
    }
    return out;
  };

  const tomorrowsAll = events.filter((e) => isOnDay(e, nextDay, dayAfterTomorrow));
  const todaySchoolItems = collectSchoolHighlights(todays, 'today', () => date, true);
  const tomorrowSchoolItems = collectSchoolHighlights(tomorrowsAll, 'tomorrow', () => tomorrowDate, false);

  const todayMerged = [
    ...appointments.map((ev) => makeAppointmentItem(ev, 'today', date)),
    ...todaySchoolItems,
  ].sort(compareKioskTimelineItems);

  const tomorrowMerged = [
    ...tomorrowAppointments.map((ev) => makeAppointmentItem(ev, 'tomorrow', tomorrowDate)),
    ...tomorrowSchoolItems,
  ].sort(compareKioskTimelineItems);

  let usingFutureFallback = false;
  let upcomingItems: KioskTimelineItem[] = [...todayMerged, ...tomorrowMerged];
  let upcomingAppointments: KioskAppointment[] = [
    ...appointments.map((event) => ({
      key: `${date}::${event.id}`,
      day: 'today' as const,
      date,
      event,
    })),
    ...tomorrowAppointments.map((event) => ({
      key: `${tomorrowDate}::${event.id}`,
      day: 'tomorrow' as const,
      date: tomorrowDate,
      event,
    })),
  ];

  if (upcomingItems.length === 0) {
    const isFutureEvent = (ev: CalendarEvent) => {
      const start = parseEventTimestamp(ev.start);
      if (Number.isNaN(start)) return false;
      if (start >= dayAfterTomorrow) return true;
      const parsedEnd = ev.end ? parseEventTimestamp(ev.end) : start;
      const end = Number.isNaN(parsedEnd) ? start : parsedEnd;
      return end > dayAfterTomorrow;
    };
    const futureDateOf = (ev: CalendarEvent) =>
      localDateKey(new Date(Math.max(parseEventTimestamp(ev.start), dayAfterTomorrow)));

    const futureEvents = events.filter(isFutureEvent);
    const futureCalendarItems = dedupeById(
      futureEvents.filter((ev) => isVisibleCalendarEvent(ev) && !classifySpecialDay(ev, sourceById.get(ev.sourceId)))
    ).map((ev) => makeAppointmentItem(ev, 'future', futureDateOf(ev)));

    const futureSchoolItems = collectSchoolHighlights(futureEvents, 'future', futureDateOf, false);

    // Merge calendar and WebUntis items BEFORE sorting and slicing to FUTURE_FALLBACK_LIMIT
    const mergedFuture = [...futureCalendarItems, ...futureSchoolItems]
      .sort(compareKioskTimelineItems)
      .slice(0, FUTURE_FALLBACK_LIMIT);

    if (mergedFuture.length > 0) {
      usingFutureFallback = true;
      upcomingItems = mergedFuture;
      upcomingAppointments = mergedFuture
        .filter((item): item is Extract<KioskTimelineItem, { kind: 'appointment' }> => item.kind === 'appointment')
        .map((item) => ({
          key: `${item.date}::${item.event.id}`,
          day: 'future' as const,
          date: item.date,
          event: item.event,
        }));
    }
  }

  const children: KioskChildDay[] = childTimetables.map(({ profile, sourceIds }) => {
    const lessons = todays
      .filter((e) => isLessonEvent(e) && sourceIds.includes(e.sourceId))
      .map(toLesson);
    return { profile, sourceIds, lessons, hasChanges: lessons.some((l) => l.status !== 'regular') };
  });

  // The same notice reaches every child of a school: listed once, with all who got it
  const messages = new Map<string, KioskMessage>();
  const add = (sourceId: string, message: Omit<KioskMessage, 'sourceIds' | 'profileIds'>) => {
    const key = `${message.kind}|${message.title}|${message.body}`;
    const entry = messages.get(key) ?? { ...message, sourceIds: [], profileIds: [] };
    if (!entry.sourceIds.includes(sourceId)) entry.sourceIds.push(sourceId);
    for (const child of children) {
      if (child.sourceIds.includes(sourceId) && !entry.profileIds.includes(child.profile.id)) {
        entry.profileIds.push(child.profile.id);
      }
    }
    messages.set(key, entry);
  };

  for (const extras of webUntisData) {
    if (!untisIds.has(extras.sourceId)) continue;
    // News and the system notice belong to the day of the sync, an older cache must not repeat them
    if (localDateKey(new Date(extras.syncedAt)) === date) {
      if (extras.systemMessage) {
        add(extras.sourceId, { id: `system-${extras.sourceId}`, kind: 'system', title: '', body: extras.systemMessage });
      }
      for (const news of extras.newsOfDay ?? []) {
        add(extras.sourceId, { id: `news-${news.id}`, kind: 'news', title: news.subject, body: news.text });
      }
    }
    for (const message of extras.messages ?? []) {
      if (message.direction === 'sent') continue;
      if (message.date !== date && !(message.targetDates ?? []).includes(date)) continue;
      add(extras.sourceId, {
        id: message.id,
        kind: 'message',
        title: message.subject,
        body: message.body,
        sender: message.sender,
      });
    }
  }

  return {
    date,
    tomorrowDate,
    appointments,
    tomorrowAppointments,
    upcomingAppointments,
    upcomingItems,
    usingFutureFallback,
    specialDays,
    children,
    messages: [...messages.values()],
  };
}
