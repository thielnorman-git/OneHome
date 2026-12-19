import { describe, expect, it } from 'vitest';
import type { CalendarEvent } from '../../shared/types';
import { dayKeyInZone, isValidTimeZone, resolveTimeZone, deviceTimeZone } from '../../shared/timeZone';
import {
  capKeepingAppointments,
  hideFinishedAndExpired,
  isDayBlockEntry,
  isEntryExpired,
  sortCalendarEntries,
} from '../../src/calendarOrder';

const NY = 'America/New_York';
const TOKYO = 'Asia/Tokyo';

const ev = (id: string, start: string, end: string, extra: Partial<CalendarEvent> = {}): CalendarEvent =>
  ({ id, title: id, start, end, allDay: false, sourceId: 's', sourceName: 'S', sourceType: 'caldav', color: '#fff', ...extra }) as CalendarEvent;
const task = (id: string, date: string, done = false): CalendarEvent =>
  ev(id, `${date}T00:00:00`, `${date}T23:59:00`, {
    allDay: true,
    meta: { entryType: 'task', task: { listId: 'l', itemId: id, done, pending: false, projected: false, assigneeIds: [], date, perDay: false, recurring: false } },
  });

describe('time zone resolution (no fixed zone)', () => {
  it('uses the first valid zone, else the device zone', () => {
    expect(isValidTimeZone(NY)).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(resolveTimeZone('nope', TOKYO, NY)).toBe(TOKYO);
    expect(resolveTimeZone(undefined, '')).toBe(deviceTimeZone());
  });

  it('names the day of an instant in the zone, naive strings name their own day', () => {
    // 2026-12-19 15:00 UTC: still the 19th in New York, already the 20th in Tokyo
    const instant = Date.parse('2026-12-19T15:00:00Z');
    expect(dayKeyInZone(instant, NY)).toBe('2026-12-19');
    expect(dayKeyInZone(instant, TOKYO)).toBe('2026-12-20');
    expect(dayKeyInZone('2026-12-19T00:00:00', TOKYO)).toBe('2026-12-19');
    expect(dayKeyInZone('2026-12-19', NY)).toBe('2026-12-19');
  });
});

describe('day block on top, timed entries ascending below', () => {
  it.each([NY, TOKYO])('in %s', (zone) => {
    const list = [
      ev('late', '2026-12-19T20:00:00Z', '2026-12-19T21:00:00Z'),
      task('t-day', '2026-12-19'),
      ev('early', '2026-12-19T09:00:00Z', '2026-12-19T09:30:00Z'),
      ev('allday', '2026-12-19', '2026-12-20', { allDay: true }),
      ev('next-day', '2026-12-20T09:00:00Z', '2026-12-20T10:00:00Z'),
    ];
    const ids = sortCalendarEntries(list, zone).map((e) => e.id);
    const timed = ids.filter((id) => ['early', 'late', 'next-day'].includes(id));
    expect(timed).toEqual(['early', 'late', 'next-day']);
    // The day block of a day never sits behind a timed entry of the same day
    for (const day of ['allday', 't-day']) {
      const dayEntry = list.find((e) => e.id === day)!;
      const same = list.filter((e) => !isDayBlockEntry(e) && dayKeyInZone(e.start, zone) === dayKeyInZone(dayEntry.start, zone));
      for (const timedEntry of same) expect(ids.indexOf(day)).toBeLessThan(ids.indexOf(timedEntry.id));
    }
  });

  it('treats T00:00:00 .. T23:59:00 entries as day block, a short midnight event stays timed', () => {
    expect(isDayBlockEntry(ev('a', '2026-12-19T00:00:00', '2026-12-19T23:59:00'))).toBe(true);
    expect(isDayBlockEntry(ev('b', '2026-12-19T00:00:00', '2026-12-19T01:00:00'))).toBe(false);
  });
});

describe('expiry follows the end of the day in the zone', () => {
  it('the day block stays until the calendar day ends (zone dependent)', () => {
    const t = task('t', '2026-12-19');
    // 2026-12-19 23:30 in New York = 2026-12-20 04:30 UTC = 13:30 in Tokyo on the 20th
    const now = Date.parse('2026-12-20T04:30:00Z');
    expect(isEntryExpired(t, now, NY)).toBe(false);
    expect(isEntryExpired(t, now, TOKYO)).toBe(true);
    // One hour later the New York day is over as well
    expect(isEntryExpired(t, Date.parse('2026-12-20T05:30:00Z'), NY)).toBe(true);
  });

  it('timed entries: with end at the end, with only a start at the start', () => {
    const withEnd = ev('e', '2026-12-19T10:00:00Z', '2026-12-19T11:00:00Z');
    const startOnly = ev('s', '2026-12-19T10:00:00Z', '2026-12-19T10:00:00Z');
    expect(isEntryExpired(withEnd, Date.parse('2026-12-19T10:59:59Z'), NY)).toBe(false);
    expect(isEntryExpired(withEnd, Date.parse('2026-12-19T11:00:00Z'), NY)).toBe(true);
    expect(isEntryExpired(startOnly, Date.parse('2026-12-19T09:59:59Z'), NY)).toBe(false);
    expect(isEntryExpired(startOnly, Date.parse('2026-12-19T10:00:00Z'), NY)).toBe(true);
  });
});

describe('present view hides what is over or finished, history and past days show everything', () => {
  const now = Date.parse('2026-12-19T15:00:00Z'); // 19th in New York
  const list = [
    ev('over', '2026-12-19T10:00:00Z', '2026-12-19T11:00:00Z'),
    ev('running', '2026-12-19T14:00:00Z', '2026-12-19T16:00:00Z'),
    ev('later', '2026-12-19T20:00:00Z', '2026-12-19T21:00:00Z'),
    task('open', '2026-12-19'),
    task('ticked', '2026-12-19', true),
    task('ticked-tomorrow', '2026-12-20', true),
    task('ticked-yesterday', '2026-12-18', true),
    ev('over-yesterday', '2026-12-18T10:00:00Z', '2026-12-18T11:00:00Z'),
  ];

  it('hides expired and finished entries of today and later, keeps earlier days', () => {
    const ids = hideFinishedAndExpired(list, now, NY).map((e) => e.id);
    expect(ids).toEqual(['running', 'later', 'open', 'ticked-yesterday', 'over-yesterday']);
  });

  it('short lists never show anything past', () => {
    const ids = hideFinishedAndExpired(list, now, NY, { upcomingOnly: true }).map((e) => e.id);
    expect(ids).toEqual(['running', 'later', 'open']);
  });

  it('the same instant is another day in Tokyo: the 19th is already past there', () => {
    const ids = hideFinishedAndExpired(list, now, TOKYO, { upcomingOnly: true }).map((e) => e.id);
    expect(ids).not.toContain('open');
  });
});

describe('capKeepingAppointments', () => {
  it('cuts tasks before appointments and keeps the order', () => {
    const sorted = [task('t1', '2026-12-19'), task('t2', '2026-12-19'), ev('a', '2026-12-19T10:00:00Z', '2026-12-19T11:00:00Z'), ev('b', '2026-12-19T12:00:00Z', '2026-12-19T13:00:00Z')];
    expect(capKeepingAppointments(sorted, 3).map((e) => e.id)).toEqual(['t1', 'a', 'b']);
    expect(capKeepingAppointments(sorted, 2).map((e) => e.id)).toEqual(['a', 'b']);
    expect(capKeepingAppointments(sorted, 10)).toHaveLength(4);
  });
});
