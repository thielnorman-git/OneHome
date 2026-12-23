import { describe, expect, it } from 'vitest';
import { buildAgenda } from '../../src/overviewAgenda';
import { bundleLessons, selectLessons } from '../../src/overviewLessons';
import type { CalendarEvent, CalendarSource, FamilyProfile, WebUntisSourceExtras } from '../../shared/types';

const zone = 'Europe/Berlin';
const now = Date.parse('2026-12-23T07:00:00+01:00');

const entry = (id: string, start: string, end: string, extra: Partial<CalendarEvent> = {}): CalendarEvent =>
  ({
    id,
    sourceId: 's',
    sourceName: 'Familie',
    sourceType: 'google_oauth',
    title: id,
    start,
    end,
    allDay: false,
    color: '#000000',
    ...extra,
  }) as CalendarEvent;

describe('buildAgenda', () => {
  it('shows a multi-day entry on every day it covers and keeps tasks apart', () => {
    const agenda = buildAgenda(
      [
        entry('Urlaub', '2026-12-22', '2026-12-25', { allDay: true }),
        entry('Müll', '2026-12-24T08:00:00', '2026-12-24T09:00:00'),
        entry('Zahnarzt', '2027-01-20T10:00:00', '2027-01-20T11:00:00'),
        entry('task', '2026-12-23T00:00:00', '2026-12-23T23:59:00', { allDay: true, meta: { entryType: 'task', task: {} as never } }),
      ],
      [],
      now,
      zone
    );
    expect(agenda.today.appointments.map((e) => e.id)).toEqual(['Urlaub']);
    expect(agenda.today.tasks.map((e) => e.id)).toEqual(['task']);
    expect(agenda.tomorrow.appointments.map((e) => e.id)).toEqual(['Urlaub']);
    expect(agenda.tomorrow.notes.map((n) => [n.event.id, n.kind])).toEqual([['Müll', 'info']]);
    expect(agenda.outlook).toHaveLength(7);
    expect(agenda.later.map((e) => e.id)).toEqual(['Zahnarzt']);
  });
});

const lesson = (id: string, start: string, end: string, meta: CalendarEvent['meta'] = {}) =>
  entry(id, start, end, {
    sourceId: 'untis',
    sourceType: 'webuntis',
    meta: { subject: 'Englisch', room: 'L403', teacher: 'Oe', ...meta },
  });

describe('bundleLessons', () => {
  const pair = (second: CalendarEvent['meta']) =>
    bundleLessons(
      [lesson('a', '2027-01-04T08:00:00', '2027-01-04T08:45:00'), lesson('b', '2027-01-04T08:50:00', '2027-01-04T09:35:00', second)],
      zone
    );

  it('bundles a double lesson', () => {
    const rows = pair({});
    expect(rows).toHaveLength(1);
    expect(rows[0].count).toBe(2);
    expect(rows[0].event.end).toBe('2027-01-04T09:35:00');
  });

  it.each([
    ['cancelled', { code: 'cancelled' }],
    ['irregular', { code: 'irregular' }],
    ['substitute teacher', { originalTeacher: 'X' }],
    ['moved room', { originalRoom: 'A1' }],
    ['substitution text', { substText: 'Vertretung' }],
  ])('never bundles with a %s lesson', (_name, meta) => {
    expect(pair(meta as CalendarEvent['meta'])).toHaveLength(2);
  });

  it('keeps lessons apart after a longer pause', () => {
    expect(
      bundleLessons(
        [lesson('a', '2027-01-04T08:00:00', '2027-01-04T08:45:00'), lesson('b', '2027-01-04T09:01:00', '2027-01-04T09:45:00')],
        zone
      )
    ).toHaveLength(2);
  });
});

describe('selectLessons', () => {
  const sources = [{ id: 'untis', name: 'WebUntis Ben', type: 'webuntis', enabled: true, color: '#111111' }] as CalendarSource[];
  const profiles = [{ id: 'ben', name: 'Ben', role: 'member', assignedTimetableIds: ['untis'], color: '#222222' }] as unknown as FamilyProfile[];
  const select = (events: CalendarEvent[], webUntisData: WebUntisSourceExtras[] = []) =>
    selectLessons({ events, calendarSources: sources, webUntisData, profiles, assignedIds: null, nowMs: now, zone });
  const at = (day: string) => lesson(day, `${day}T08:00:00`, `${day}T08:45:00`);

  it('follows the distance of the next lesson', () => {
    expect(select([at('2026-12-23')]).mode).toBe('today');
    expect(select([at('2026-12-26')]).mode).toBe('next');
    expect(select([]).mode).toBe('empty');

    const far = select([at('2027-01-04'), lesson('later', '2027-01-04T09:00:00', '2027-01-04T09:45:00', { subject: 'Mathe' })]);
    expect(far.mode).toBe('break');
    expect(far.deltaDays).toBe(12);
    expect(far.columns[0].name).toBe('Ben');
    expect(far.columns[0].rows).toHaveLength(1);
    expect(far.holidayTitle).toBeNull();
  });

  it('calls it holidays only with an entry', () => {
    const data = [
      { sourceId: 'untis', holidays: [{ name: 'Wf', longName: 'Weihnachtsferien', startDate: '2026-12-23', endDate: '2027-01-02' }] },
    ] as unknown as WebUntisSourceExtras[];
    expect(select([at('2027-01-04')], data).holidayTitle).toBe('Weihnachtsferien');
  });

  it('never uses a bare date range as the name of the holidays', () => {
    const data = (longName: string, name: string) =>
      [{ sourceId: 'untis', holidays: [{ name, longName, startDate: '2026-12-23', endDate: '2027-01-02' }] }] as unknown as WebUntisSourceExtras[];
    const range = '23.12.2026-23.12.2026';
    expect(select([at('2027-01-04')], data(range, range)).holidayTitle).toBeNull();
    expect(select([at('2027-01-04')], data(range, 'Weihnachtsferien')).holidayTitle).toBe('Weihnachtsferien');
  });
});