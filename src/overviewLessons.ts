/**
 * The overview's school module: what to show depends on how far away the next lesson is. One column per child,
 * double lessons bundled (never across a cancellation or a substitution).
 */
import type { CalendarEvent, CalendarSource, FamilyProfile, WebUntisSourceExtras } from '@shared/types';
import { classifyEvent } from '@shared/classifyEvent';
import { dayKeyInZone } from '@shared/timeZone';
import { firstDayKey, lastDayKey } from './calendarOrder';
import { shiftDayKey } from './overviewAgenda';

/** Pause up to which two equal lessons count as a double lesson. */
const DOUBLE_GAP_MS = 15 * 60_000;
/** From this many days on the module shows one line per child only. */
export const LONG_BREAK_DAYS = 4;

export type LessonsMode = 'today' | 'next' | 'break' | 'empty';

export interface LessonRow {
  /** The first lesson of the block, with `end` of the last one. */
  event: CalendarEvent;
  dayKey: string;
  /** Number of bundled lessons. */
  count: number;
}

export interface LessonColumn {
  id: string;
  name: string;
  color: string;
  profile?: FamilyProfile;
  rows: LessonRow[];
}

export interface LessonsView {
  mode: LessonsMode;
  todayKey: string;
  /** Day of the next lesson and its distance from today. */
  nextDayKey: string | null;
  deltaDays: number;
  /** Title of a school holiday entry between today and the next lesson; without one nothing is called "holidays". */
  holidayTitle: string | null;
  /** The columns do not all show the same day: every row then names its date. */
  mixedDays: boolean;
  columns: LessonColumn[];
}

export interface LessonsInput {
  events: CalendarEvent[];
  calendarSources: CalendarSource[];
  webUntisData: WebUntisSourceExtras[];
  profiles: FamilyProfile[];
  /** Timetables of the viewing profile, `null` for the family view. */
  assignedIds: ReadonlySet<string> | null;
  nowMs: number;
  zone: string;
}

function isPlainLesson(ev: CalendarEvent): boolean {
  const meta = ev.meta ?? {};
  return (
    (meta.code === undefined || meta.code === 'regular') &&
    !meta.originalTeacher &&
    !meta.originalRoom &&
    !meta.substText &&
    (meta.entryType === undefined || meta.entryType === 'lesson')
  );
}

function canBundle(a: CalendarEvent, b: CalendarEvent): boolean {
  if (!isPlainLesson(a) || !isPlainLesson(b)) return false;
  const gap = new Date(b.start).getTime() - new Date(a.end).getTime();
  return (
    gap >= 0 &&
    gap <= DOUBLE_GAP_MS &&
    (a.meta?.subject || a.title) === (b.meta?.subject || b.title) &&
    (a.meta?.room ?? '') === (b.meta?.room ?? '') &&
    (a.meta?.teacher ?? '') === (b.meta?.teacher ?? '')
  );
}

/** `lessons` of one child, sorted by start. */
export function bundleLessons(lessons: CalendarEvent[], zone: string): LessonRow[] {
  const rows: LessonRow[] = [];
  let last: CalendarEvent | null = null;
  for (const lesson of lessons) {
    const dayKey = dayKeyInZone(lesson.start, zone);
    const row = rows[rows.length - 1];
    if (row && last && row.dayKey === dayKey && canBundle(last, lesson)) {
      row.event = { ...row.event, end: lesson.end };
      row.count += 1;
    } else {
      rows.push({ event: lesson, dayKey, count: 1 });
    }
    last = lesson;
  }
  return rows;
}

function dayDistance(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Some schools enter the date range as the holiday's name ("23.12.2026-23.12.2026"); that names nothing. */
function isHolidayName(name: string | undefined): boolean {
  return Boolean(name) && !/^[\d.\s\-/\u2013\u2014]*$/.test(name!);
}

function findHolidayTitle(input: LessonsInput, fromKey: string, toKey: string): string | null {
  const untis = new Set(input.calendarSources.filter((s) => s.type === 'webuntis' && s.enabled).map((s) => s.id));
  for (const data of input.webUntisData) {
    if (!untis.has(data.sourceId)) continue;
    for (const h of data.holidays ?? []) {
      if (!(h.startDate < toKey && h.endDate >= fromKey && h.startDate < h.endDate)) continue;
      const name = [h.longName, h.name].find(isHolidayName);
      if (name) return name;
    }
  }
  const sourceById = new Map(input.calendarSources.map((s) => [s.id, s]));
  const entry = input.events.find(
    (ev) =>
      ev.sourceType !== 'webuntis' &&
      /ferien/i.test(ev.title) &&
      classifyEvent(ev, sourceById.get(ev.sourceId)) === 'holiday' &&
      firstDayKey(ev, input.zone) < toKey &&
      lastDayKey(ev, input.zone) >= fromKey
  );
  return entry?.title ?? null;
}

export function selectLessons(input: LessonsInput): LessonsView {
  const { events, calendarSources, profiles, assignedIds, nowMs, zone } = input;
  const todayKey = dayKeyInZone(nowMs, zone);
  const sources = new Map(
    calendarSources
      .filter((s) => s.type === 'webuntis' && s.enabled && (!assignedIds || assignedIds.has(s.id)))
      .map((s) => [s.id, s])
  );

  const children = new Map<string, { column: Omit<LessonColumn, 'rows'>; lessons: CalendarEvent[] }>();
  for (const ev of events) {
    if (ev.sourceType !== 'webuntis' || !(new Date(ev.end).getTime() > nowMs)) continue;
    const source = sources.get(ev.sourceId);
    if (!source) continue;
    const profile = profiles.find((p) => p.role === 'member' && (p.assignedTimetableIds ?? []).includes(source.id));
    const id = profile?.id ?? source.id;
    let child = children.get(id);
    if (!child) {
      child = {
        column: {
          id,
          name: profile ? profile.displayName || profile.name : source.name.replace(/^(webuntis|stundenplan)\s+/i, ''),
          color: profile?.color || source.color,
          profile,
        },
        lessons: [],
      };
      children.set(id, child);
    }
    child.lessons.push(ev);
  }

  const columns: LessonColumn[] = [];
  for (const { column, lessons } of children.values()) {
    lessons.sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
    columns.push({ ...column, rows: bundleLessons(lessons, zone) });
  }
  columns.sort((a, b) => a.name.localeCompare(b.name));

  if (columns.length === 0) {
    return { mode: 'empty', todayKey, nextDayKey: null, deltaDays: 0, holidayTitle: null, mixedDays: false, columns };
  }

  const nextDayKey = columns.map((c) => c.rows[0].dayKey).sort()[0];
  const deltaDays = dayDistance(todayKey, nextDayKey);
  const mode: LessonsMode = deltaDays <= 0 ? 'today' : deltaDays < LONG_BREAK_DAYS ? 'next' : 'break';

  // Each child's own next day; in a long break only its first lesson
  const shown = columns.map((c) => ({
    ...c,
    rows: mode === 'break' ? c.rows.slice(0, 1) : c.rows.filter((r) => r.dayKey === c.rows[0].dayKey),
  }));

  return {
    mode,
    todayKey,
    nextDayKey,
    deltaDays,
    holidayTitle: mode === 'break' ? findHolidayTitle(input, shiftDayKey(todayKey, 1), nextDayKey) : null,
    mixedDays: shown.some((c) => c.rows[0].dayKey !== nextDayKey),
    columns: shown,
  };
}
