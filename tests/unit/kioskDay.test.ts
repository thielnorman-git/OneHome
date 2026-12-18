import { describe, expect, it } from 'vitest';
import type { CalendarEvent, CalendarSource, FamilyProfile, NetworkSnapshot, WebUntisSourceExtras } from '../../shared/types.js';
import { filterSnapshotForProfile } from '../../server/profileStore.js';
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
  it('hides ended timed events today, keeps all-day/remaining today AND tomorrow (no WebUntis duplicates)', () => {
    const day = select([
      event('later', 'fam', at(16, 18), at(16, 19)),
      event('yesterday-allday', 'fam', at(15, 0), at(16, 0), { allDay: true }),
      event('holiday', 'fam', at(15, 0), at(18, 0), { allDay: true }),
      event('early', 'papa-cal', at(16, 8), at(16, 9)),
      event('exact-end', 'papa-cal', at(16, 9), at(16, 10)),
      event('ongoing', 'papa-cal', at(16, 9, 30), at(16, 10, 30)),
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
    expect(day.usingFutureFallback).toBe(false);
    expect(day.appointments.map((e) => e.id)).toEqual(['holiday', 'today-date-only', 'ongoing', 'later']);
    expect(day.tomorrowAppointments.map((e) => e.id)).toEqual([
      'holiday',
      'tomorrow-allday',
      'tomorrow-early',
      'tomorrow-late',
    ]);
    expect(day.upcomingAppointments.map((a) => [a.day, a.date, a.event.id])).toEqual([
      ['today', '2026-12-16', 'holiday'],
      ['today', '2026-12-16', 'today-date-only'],
      ['today', '2026-12-16', 'ongoing'],
      ['today', '2026-12-16', 'later'],
      ['tomorrow', '2026-12-17', 'holiday'],
      ['tomorrow', '2026-12-17', 'tomorrow-allday'],
      ['tomorrow', '2026-12-17', 'tomorrow-early'],
      ['tomorrow', '2026-12-17', 'tomorrow-late'],
    ]);
  });

  it('keeps today all-day events visible until midnight and hides them the next day', () => {
    const ev = event('allday', 'fam', '2026-12-16', '2026-12-17', { allDay: true });
    const lateToday = selectKioskDay({
      events: [ev],
      webUntisData: [],
      calendarSources: sources,
      profiles,
      now: new Date(2026, 11, 16, 23, 59, 59),
    });
    expect(lateToday.appointments.map((e) => e.id)).toEqual(['allday']);

    const nextMorning = selectKioskDay({
      events: [ev],
      webUntisData: [],
      calendarSources: sources,
      profiles,
      now: new Date(2026, 11, 17, 0, 0, 0),
    });
    expect(nextMorning.appointments).toEqual([]);
    expect(nextMorning.upcomingAppointments).toEqual([]);
  });

  it('falls back to the next future appointment(s) when neither today (remaining) nor tomorrow has any', () => {
    const day = select([
      event('past-today', 'fam', at(16, 7), at(16, 8)),
      event('future-2', 'fam', at(22, 14), at(22, 15), { title: 'Zahnarzt' }),
      event('future-1', 'papa-cal', at(19, 10), at(19, 11), { title: 'Fußball' }),
      event('future-hidden', 'hidden-cal', at(18, 10), at(18, 11), { title: 'Versteckt' }),
      event('future-bday', 'fam', '2026-12-18', '2026-12-19', { allDay: true, title: 'Oma Geburtstag' }),
    ]);

    expect(day.appointments).toEqual([]);
    expect(day.tomorrowAppointments).toEqual([]);
    expect(day.usingFutureFallback).toBe(true);
    expect(day.upcomingAppointments.map((a) => [a.day, a.date, a.event.id])).toEqual([
      ['future', '2026-12-19', 'future-1'],
      ['future', '2026-12-22', 'future-2'],
    ]);
  });

  it('does not trigger future fallback when tomorrow has an appointment', () => {
    const day = select([
      event('past-today', 'fam', at(16, 7), at(16, 8)),
      event('tomorrow-only', 'fam', at(17, 10), at(17, 11)),
      event('future-later', 'fam', at(20, 10), at(20, 11)),
    ]);

    expect(day.usingFutureFallback).toBe(false);
    expect(day.upcomingAppointments.map((a) => [a.day, a.event.id])).toEqual([['tomorrow', 'tomorrow-only']]);
  });

  it('merges and sorts calendar and WebUntis highlights chronologically within each day (all-day first, then start, end, title)', () => {
    const day = select([
      // Ended WebUntis highlight today (08:00-08:45 < NOW 10:00) -> must be excluded from upcomingItems
      lesson('wu-past', 8, { subject: 'Alt-Mathe', code: 'cancelled' }),
      // Regular WebUntis lesson today -> excluded from highlights
      lesson('wu-regular', 11, { subject: 'Musik', code: 'regular' }),
      // Timed calendar at 10:30-11:30
      event('cal-1030-long', 'fam', at(16, 10, 30), at(16, 11, 30), { title: 'Arzt' }),
      // Timed WebUntis highlight at 10:30-11:15 (same start, earlier end -> comes BEFORE cal-1030-long)
      event('wu-1030-short', 'wu-max', at(16, 10, 30), at(16, 11, 15), {
        meta: { entryType: 'lesson', subject: 'Physik', code: 'cancelled' },
      }),
      // Calendar at 12:00
      event('cal-1200', 'fam', at(16, 12, 0), at(16, 13, 0), { title: 'Mittagessen' }),
      // WebUntis exam at 11:15 (between 10:30 and 12:00)
      event('wu-1115', 'wu-ben', at(16, 11, 15), at(16, 12, 0), {
        meta: { entryType: 'exam', subject: 'Englisch-Test' },
      }),
      // All-day calendar today -> must appear FIRST (alphabetical tie-breaker)
      event('cal-allday-b', 'fam', '2026-12-16', '2026-12-17', { allDay: true, title: 'Sperrmüll' }),
      event('cal-allday-a', 'papa-cal', '2026-12-16', '2026-12-17', { allDay: true, title: 'Homeoffice' }),
      // Tomorrow: WebUntis at 09:00 interleaved between calendar 08:00 and 14:00
      event('cal-tmr-14', 'fam', at(17, 14, 0), at(17, 15, 0), { title: 'Training' }),
      event('wu-tmr-09', 'wu-max', at(17, 9, 0), at(17, 9, 45), {
        meta: { entryType: 'lesson', subject: 'Deutsch', code: 'irregular', substText: 'Vertretung' },
      }),
      event('cal-tmr-08', 'fam', at(17, 8, 0), at(17, 8, 30), { title: 'Bäcker' }),
    ]);

    expect(day.usingFutureFallback).toBe(false);
    expect(day.upcomingItems.map((i) => [i.day, i.kind, i.title])).toEqual([
      ['today', 'appointment', 'Homeoffice'],
      ['today', 'appointment', 'Sperrmüll'],
      ['today', 'school', 'Physik'],
      ['today', 'appointment', 'Arzt'],
      ['today', 'school', 'Englisch-Test'],
      ['today', 'appointment', 'Mittagessen'],
      ['tomorrow', 'appointment', 'Bäcker'],
      ['tomorrow', 'school', 'Deutsch'],
      ['tomorrow', 'appointment', 'Training'],
    ]);
  });

  it('merges future fallback calendar and WebUntis items before slicing to limit', () => {
    const day = select([
      event('f-cal-1', 'fam', at(20, 10), at(20, 11), { title: 'Cal 1' }),
      event('f-cal-2', 'fam', at(20, 14), at(20, 15), { title: 'Cal 2' }),
      event('f-cal-3', 'fam', at(21, 10), at(21, 11), { title: 'Cal 3' }),
      event('f-cal-4', 'fam', at(22, 10), at(22, 11), { title: 'Cal 4' }),
      event('f-cal-5', 'fam', at(23, 10), at(23, 11), { title: 'Cal 5' }),
      event('f-wu-early', 'wu-max', at(19, 8), at(19, 8, 45), {
        meta: { entryType: 'exam', subject: 'Bio-Arbeit' },
      }),
    ]);

    expect(day.usingFutureFallback).toBe(true);
    expect(day.upcomingItems).toHaveLength(5);
    expect(day.upcomingItems.map((i) => i.title)).toEqual(['Bio-Arbeit', 'Cal 1', 'Cal 2', 'Cal 3', 'Cal 4']);
  });

  it('does not truncate when there are many remaining appointments across today and tomorrow', () => {
    const many = [
      ...Array.from({ length: 5 }, (_, i) => event(`today-${i}`, 'fam', at(16, 11 + i), at(16, 12 + i))),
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

  it('provides full household familyCalendarData for kiosk & Alle view even when a restricted child profile is active (never for guests)', () => {
    const restrictedChild = {
      id: 'max',
      name: 'Max',
      role: 'member',
      assignedCalendarIds: ['fam'],
      assignedTimetableIds: ['wu-max'],
      permissions: { canViewCalendars: true, canViewTimetables: true },
    } as unknown as FamilyProfile;

    const fullSnapshot = {
      mode: 'live',
      scan: { running: false, phase: 'done', percent: 100, warnings: [] },
      devices: [],
      smartHome: [],
      services: [],
      automations: [],
      automationLogs: [],
      history: [],
      stats: {
        totalDevices: 0,
        onlineDevices: 0,
        untrustedDevices: 0,
        smartHomeCount: 0,
        activeLights: 0,
        powerDrawW: 0,
        solarGenW: 0,
        dashboardsCount: 0,
        webServicesCount: 0,
        upcomingEventsCount: 0,
        avgLatencyMs: 0,
      },
      calendarSources: sources,
      calendarEvents: [
        event('fam-event', 'fam', at(16, 15), at(16, 16), { title: 'Familienessen' }),
        event('papa-event', 'papa-cal', at(16, 17), at(16, 18), { title: 'Papa Elternabend' }),
        event('hidden-event', 'hidden-cal', at(16, 12), at(16, 13), { title: 'Versteckt' }),
        lesson('max-math', 8, { subject: 'Mathe', code: 'irregular', room: 'B2', originalRoom: 'A1' }),
        event('ben-bio', 'wu-ben', at(16, 9), at(16, 9, 45), {
          meta: { entryType: 'lesson', subject: 'Biologie', code: 'cancelled' },
        }),
      ],
      webUntisData: [
        extras('wu-max', { messages: [message('msg-max', '2026-12-16')] }),
        extras('wu-ben', {
          messages: [
            {
              id: 'msg-ben',
              sourceId: 'wu-ben',
              sourceName: 'Ben',
              date: '2026-12-16',
              targetDates: [],
              subject: 'Ausflug Ben',
              body: 'Wanderschuhe',
              unread: true,
            },
          ],
        }),
      ],
    } as unknown as NetworkSnapshot;

    // Guest gets no familyCalendarData at all
    const guestSnap = filterSnapshotForProfile(fullSnapshot, null, false, {});
    expect(guestSnap.familyCalendarData).toBeUndefined();
    expect(guestSnap.calendarEvents).toEqual([]);

    // Restricted child's regular snapshot stays isolated, while familyCalendarData holds the full visible household day
    const childSnap = filterSnapshotForProfile(fullSnapshot, restrictedChild, false, {});
    expect(childSnap.calendarSources.map((s) => s.id)).toEqual(['fam', 'wu-max']);
    expect(childSnap.familyCalendarData).toBeDefined();
    expect(childSnap.familyCalendarData!.calendarSources.map((s) => s.id)).toEqual([
      'fam',
      'papa-cal',
      'wu-max',
      'wu-ben',
    ]);

    const kioskDay = selectKioskDay({
      events: childSnap.familyCalendarData!.calendarEvents,
      webUntisData: childSnap.familyCalendarData!.webUntisData,
      calendarSources: childSnap.familyCalendarData!.calendarSources,
      profiles,
      now: NOW,
    });
    expect(kioskDay.appointments.map((e) => e.id)).toEqual(['fam-event', 'papa-event']);
    expect(kioskDay.children.map((c) => c.profile.id)).toEqual(['max', 'ben']);
    expect(kioskDay.children[1].lessons.map((l) => [l.subject, l.status])).toEqual([['Biologie', 'cancelled']]);
    expect(kioskDay.messages.map((m) => m.title)).toEqual(['msg-max', 'Ausflug Ben']);
  });
});
