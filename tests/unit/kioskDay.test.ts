import { describe, expect, it } from 'vitest';
import type { CalendarEvent, CalendarSource, FamilyProfile, WebUntisSourceExtras } from '../../shared/types.js';
import { selectKioskDay } from '../../src/kioskDay.js';

const NOW = new Date(2026, 11, 16, 10, 0);
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();

const sources = [
  { id: 'fam', type: 'google_ics', enabled: true },
  { id: 'papa-cal', type: 'google_oauth', enabled: true },
  { id: 'hidden-cal', type: 'google_ics', enabled: false },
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
    sourceType: sourceId.startsWith('wu-') ? 'webuntis' : sourceId === 'papa-cal' ? 'google_oauth' : 'google_ics',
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
  it('captures all appointments for today AND tomorrow (all-day, multi-day, all visible calendars, no WebUntis duplicates)', () => {
    const day = select([
      event('later', 'fam', at(16, 18), at(16, 19)),
      event('yesterday-allday', 'fam', at(15, 0), at(16, 0), { allDay: true }),
      event('holiday', 'fam', at(15, 0), at(18, 0), { allDay: true }),
      event('early', 'papa-cal', at(16, 8), at(16, 9)),
      event('today-date-only', 'fam', '2026-12-16', '2026-12-17', { allDay: true }),
      event('tomorrow-early', 'fam', at(17, 7, 30), at(17, 8, 30)),
      event('tomorrow-late', 'papa-cal', at(17, 19), at(17, 20)),
      event('tomorrow-allday', 'fam', '2026-12-17', '2026-12-18', { allDay: true }),
      event('day-after', 'fam', at(18, 9), at(18, 10)),
      event('disabled-src', 'hidden-cal', at(16, 12), at(16, 13)),
      lesson('math', 8, { subject: 'Mathe' }),
      event('math-tomorrow', 'wu-max', at(17, 8), at(17, 8, 45), { meta: { entryType: 'lesson', subject: 'Mathe' } }),
    ]);

    expect(day.date).toBe('2026-12-16');
    expect(day.tomorrowDate).toBe('2026-12-17');
    expect(day.appointments.map((e) => e.id)).toEqual(['holiday', 'today-date-only', 'early', 'later']);
    expect(day.tomorrowAppointments.map((e) => e.id)).toEqual([
      'holiday',
      'tomorrow-allday',
      'tomorrow-early',
      'tomorrow-late',
    ]);
    expect(day.upcomingAppointments.map((a) => [a.day, a.date, a.event.id])).toEqual([
      ['today', '2026-12-16', 'holiday'],
      ['today', '2026-12-16', 'today-date-only'],
      ['today', '2026-12-16', 'early'],
      ['today', '2026-12-16', 'later'],
      ['tomorrow', '2026-12-17', 'holiday'],
      ['tomorrow', '2026-12-17', 'tomorrow-allday'],
      ['tomorrow', '2026-12-17', 'tomorrow-early'],
      ['tomorrow', '2026-12-17', 'tomorrow-late'],
    ]);
  });

  it('does not truncate when there are many appointments across today and tomorrow', () => {
    const many = [
      ...Array.from({ length: 5 }, (_, i) => event(`today-${i}`, 'fam', at(16, 8 + i), at(16, 9 + i))),
      ...Array.from({ length: 5 }, (_, i) => event(`tomorrow-${i}`, 'papa-cal', at(17, 8 + i), at(17, 9 + i))),
    ];
    const day = select(many);
    expect(day.appointments).toHaveLength(5);
    expect(day.tomorrowAppointments).toHaveLength(5);
    expect(day.upcomingAppointments).toHaveLength(10);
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

  it('separates holidays and birthdays into specialDays and keeps them out of regular appointments', () => {
    const extendedSources = [
      ...sources,
      { id: 'cal-holidays', name: 'Feiertage in Deutschland', type: 'google_ics', enabled: true },
      { id: 'cal-birthdays', name: 'Geburtstage', type: 'google_oauth', enabled: true },
    ] as CalendarSource[];

    const day = select(
      [
        event('regular-today', 'fam', at(16, 15), at(16, 16), { title: 'Arzttermin' }),
        event('party-timed', 'fam', at(16, 17), at(16, 19), { title: 'Geburtstagsfeier bei Oma' }),
        event('holiday-today', 'cal-holidays', '2026-12-16', '2026-12-17', {
          allDay: true,
          title: 'Buß- und Bettag',
          sourceName: 'Feiertage in Deutschland',
        }),
        event('holiday-tomorrow', 'cal-holidays', '2026-12-17', '2026-12-18', {
          allDay: true,
          title: 'Feiertag morgen',
          sourceName: 'Feiertage in Deutschland',
        }),
        event('birthday-today', 'cal-birthdays', '2026-12-16', '2026-12-17', {
          allDay: true,
          title: 'Oma Hilde',
          sourceName: 'Geburtstage',
        }),
        event('birthday-allday-fam', 'fam', '2026-12-16', '2026-12-17', {
          allDay: true,
          title: 'Onkel Tom Geburtstag',
          sourceName: 'Familie',
        }),
        event('regular-tomorrow', 'fam', at(17, 10), at(17, 11), { title: 'Elternabend' }),
      ],
      [],
      extendedSources
    );

    expect(day.appointments.map((e) => e.id)).toEqual(['regular-today', 'party-timed']);
    expect(day.tomorrowAppointments.map((e) => e.id)).toEqual(['regular-tomorrow']);
    expect(day.upcomingAppointments.map((a) => a.event.id)).toEqual(['regular-today', 'party-timed', 'regular-tomorrow']);
    expect(day.specialDays).toEqual([
      {
        id: 'holiday-today',
        kind: 'holiday',
        title: 'Buß- und Bettag',
        sourceId: 'cal-holidays',
        sourceName: 'Feiertage in Deutschland',
      },
      {
        id: 'birthday-today',
        kind: 'birthday',
        title: 'Oma Hilde',
        sourceId: 'cal-birthdays',
        sourceName: 'Geburtstage',
      },
      {
        id: 'birthday-allday-fam',
        kind: 'birthday',
        title: 'Onkel Tom Geburtstag',
        sourceId: 'fam',
        sourceName: 'Familie',
      },
    ]);
  });
});
