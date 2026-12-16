import { describe, expect, it } from 'vitest';
import type { CalendarEvent, CalendarSource, FamilyProfile, WebUntisSourceExtras } from '../../shared/types.js';
import { selectKioskDay } from '../../src/kioskDay.js';

const NOW = new Date(2026, 11, 16, 10, 0);
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();

const sources = [
  { id: 'fam', type: 'google_ics', enabled: true },
  { id: 'wu-max', type: 'webuntis', enabled: true },
  { id: 'wu-ben', type: 'webuntis', enabled: true },
] as CalendarSource[];

const profiles = [
  { id: 'max', role: 'member', assignedTimetableIds: ['wu-max'] },
  { id: 'ben', role: 'member', assignedTimetableIds: ['wu-ben'] },
  { id: 'papa', role: 'parent', assignedTimetableIds: ['wu-max'] },
] as FamilyProfile[];

const event = (id: string, sourceId: string, start: string, end: string, patch: Partial<CalendarEvent> = {}) =>
  ({
    id,
    sourceId,
    sourceType: sourceId === 'fam' ? 'google_ics' : 'webuntis',
    title: id,
    start,
    end,
    ...patch,
  }) as CalendarEvent;

const lesson = (id: string, hour: number, meta: CalendarEvent['meta']) =>
  event(id, 'wu-max', at(16, hour), at(16, hour, 45), { meta: { entryType: 'lesson', ...meta } });

const extras = (sourceId: string, patch: Partial<WebUntisSourceExtras> = {}) =>
  ({ sourceId, syncedAt: at(16, 6), messages: [], ...patch }) as WebUntisSourceExtras;

const message = (id: string, date: string, targetDates: string[] = []) => ({
  id,
  sourceId: 'wu-max',
  sourceName: 'Max',
  date,
  targetDates,
  subject: id,
  body: 'Text',
  unread: true,
});

const select = (events: CalendarEvent[], webUntisData: WebUntisSourceExtras[] = [], calendarSources = sources) =>
  selectKioskDay({ events, webUntisData, calendarSources, profiles, now: NOW });

describe('selectKioskDay', () => {
  it('lists only today, all-day first, without WebUntis lessons', () => {
    const day = select([
      event('later', 'fam', at(16, 18), at(16, 19)),
      event('yesterday-allday', 'fam', at(15, 0), at(16, 0), { allDay: true }),
      event('holiday', 'fam', at(15, 0), at(18, 0), { allDay: true }),
      event('early', 'fam', at(16, 8), at(16, 9)),
      event('tomorrow', 'fam', at(17, 0), at(17, 1)),
      lesson('math', 8, { subject: 'Mathe' }),
    ]);
    expect(day.date).toBe('2026-12-16');
    expect(day.appointments.map((e) => e.id)).toEqual(['holiday', 'early', 'later']);
  });

  it('groups lessons per child and classifies the changes', () => {
    const day = select([
      lesson('d', 11, { subject: 'Sport', code: 'cancelled', originalRoom: 'A1' }),
      lesson('a', 8, { subject: 'Mathe', code: 'regular', room: 'A1' }),
      lesson('b', 9, { subject: 'Deutsch', code: 'irregular', room: 'B2', originalRoom: 'A1' }),
      lesson('c', 10, { subject: 'Englisch', code: 'irregular', teacher: 'Neu', originalTeacher: 'Alt' }),
    ]);
    expect(day.children.map((c) => c.profile.id)).toEqual(['max', 'ben']);
    expect(day.children[0].lessons.map((l) => [l.subject, l.status])).toEqual([
      ['Mathe', 'regular'],
      ['Deutsch', 'room_change'],
      ['Englisch', 'substitution'],
      ['Sport', 'cancelled'],
    ]);
    expect(day.children[0].hasChanges).toBe(true);
    expect(day.children[1]).toMatchObject({ lessons: [], hasChanges: false });
  });

  it('omits a child whose timetable the session does not receive', () => {
    const day = select([], [], sources.filter((s) => s.id !== 'wu-ben'));
    expect(day.children.map((c) => c.profile.id)).toEqual(['max']);
    expect(select([], [], []).children).toEqual([]);
  });

  it("collects today's messages and merges school-wide news", () => {
    const news = [{ id: '1', subject: 'Hitzefrei', text: 'ab 12 Uhr' }];
    const day = select(
      [],
      [
        extras('wu-max', {
          newsOfDay: news,
          messages: [
            message('today', '2026-12-16'),
            message('refers-to-today', '2026-12-10', ['2026-12-16']),
            message('old', '2026-12-10'),
          ],
        }),
        extras('wu-ben', { newsOfDay: news }),
      ]
    );
    expect(day.messages.map((m) => m.title)).toEqual(['Hitzefrei', 'today', 'refers-to-today']);
    expect(day.messages[0]).toMatchObject({ kind: 'news', sourceIds: ['wu-max', 'wu-ben'], profileIds: ['max', 'ben'] });
  });

  it('does not repeat the news of an older sync', () => {
    const day = select(
      [],
      [extras('wu-max', { syncedAt: at(15, 6), systemMessage: 'alt', newsOfDay: [{ id: '1', subject: 's', text: 't' }] })]
    );
    expect(day.messages).toEqual([]);
  });
});
