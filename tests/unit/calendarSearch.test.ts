import { describe, expect, it } from 'vitest';
import type { CalendarEvent } from '@shared/types';
import { matchesCalendarSearch } from '../../src/components/calendar/calendarUtils';

const sampleEvent: CalendarEvent = {
  id: 'ev-1',
  sourceId: 'cal-family',
  sourceName: 'Familienkalender',
  sourceType: 'google_oauth',
  title: 'Weihnachtsfeier TK Team',
  start: '2026-12-18T13:00:00.000Z',
  end: '2026-12-18T14:30:00.000Z',
  allDay: false,
  color: '#10b981',
  location: 'Kulturbrauerei Berlin',
  description: 'Wichtelgeschenk mitbringen',
};

describe('matchesCalendarSearch', () => {
  it('leere Suche trifft immer zu', () => {
    expect(matchesCalendarSearch(sampleEvent, '')).toBe(true);
    expect(matchesCalendarSearch(sampleEvent, '   ')).toBe(true);
  });

  it('filtert nach Titel, Beschreibung/Notizen, Ort und Kalendername (case-insensitive)', () => {
    expect(matchesCalendarSearch(sampleEvent, 'weihnachtsfeier')).toBe(true);
    expect(matchesCalendarSearch(sampleEvent, 'wichtelgeschenk')).toBe(true);
    expect(matchesCalendarSearch(sampleEvent, 'Kulturbrauerei')).toBe(true);
    expect(matchesCalendarSearch(sampleEvent, 'familienkalender')).toBe(true);
    expect(matchesCalendarSearch(sampleEvent, 'Zahnarzt')).toBe(false);
  });

  it('filtert auch über zugeordnete Personen-/Profilnamen', () => {
    expect(matchesCalendarSearch(sampleEvent, 'papa', ['Papa', 'Norman'])).toBe(true);
    expect(matchesCalendarSearch(sampleEvent, 'norman', ['Papa', 'Norman'])).toBe(true);
    expect(matchesCalendarSearch(sampleEvent, 'max', ['Papa', 'Norman'])).toBe(false);
  });
});
