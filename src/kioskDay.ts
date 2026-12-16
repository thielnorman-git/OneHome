/**
 * Today's data for the screensaver kiosk: appointments, the children's timetables and the school's
 * messages. Pure selector over the snapshot, so it shows only what the current session received.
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
  /** Sorted by start; empty on a free day */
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

export interface KioskDay {
  /** Local YYYY-MM-DD */
  date: string;
  /** Today's events of all calendars except WebUntis; all-day first, then by start */
  appointments: CalendarEvent[];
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

export function localDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isOnDay(event: CalendarEvent, dayStart: number, nextDay: number): boolean {
  const start = new Date(event.start).getTime();
  if (Number.isNaN(start) || start >= nextDay) return false;
  const end = new Date(event.end || event.start).getTime();
  // An end at midnight (all-day events) does not reach into the following day
  return start >= dayStart || end > dayStart;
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
  const date = localDateKey(now);
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();

  const enabled = calendarSources.filter((s) => s.enabled);
  const untisIds = new Set(enabled.filter((s) => s.type === 'webuntis').map((s) => s.id));

  const todays = events
    .filter((e) => isOnDay(e, dayStart, nextDay))
    .sort((a, b) => Number(Boolean(b.allDay)) - Number(Boolean(a.allDay)) || Date.parse(a.start) - Date.parse(b.start));

  const children: KioskChildDay[] = profiles.flatMap((profile) => {
    if (profile.role !== 'member') return [];
    const sourceIds = (profile.assignedTimetableIds ?? []).filter((id) => untisIds.has(id));
    // Without a visible timetable nothing can be said about the day, so no "free day" is claimed
    if (sourceIds.length === 0) return [];
    const lessons = todays
      .filter((e) => e.sourceType === 'webuntis' && sourceIds.includes(e.sourceId))
      .filter((e) => e.meta?.entryType !== 'homework' && e.meta?.entryType !== 'message')
      .map(toLesson);
    return [{ profile, sourceIds, lessons, hasChanges: lessons.some((l) => l.status !== 'regular') }];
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
    appointments: todays.filter((e) => e.sourceType !== 'webuntis'),
    children,
    messages: [...messages.values()],
  };
}
