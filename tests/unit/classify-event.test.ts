import { describe, expect, it } from 'vitest';
import { classifyEvent } from '../../shared/classifyEvent';
import type { CalendarEvent, CalendarSource } from '../../shared/types';

const event = (title: string, extra: Partial<CalendarEvent> = {}): CalendarEvent =>
  ({
    id: title,
    sourceId: 's',
    sourceName: 'Familie',
    sourceType: 'google_oauth',
    title,
    start: '2026-12-23T08:00:00',
    end: '2026-12-23T15:00:00',
    allDay: false,
    color: '#000000',
    ...extra,
  }) as CalendarEvent;

describe('classifyEvent', () => {
  it.each([
    ['TK Öffnungszeiten Weihnachtsferien', 'info'],
    ['Kita geschlossen', 'info'],
    ['Müll', 'info'],
    ['Restmüll', 'info'],
    ['Müllabfuhr', 'info'],
    ['Info: neue Zeiten', 'info'],
    ['Meeting Familienhilfe', 'appointment'],
    ['Frau Rentsch', 'appointment'],
    ['Termin bei Müller', 'appointment'],
  ])('%s -> %s', (title, kind) => {
    expect(classifyEvent(event(title))).toBe(kind);
  });

  it('keeps all-day personal entries as appointments', () => {
    for (const title of ['Geburtstag Oma', 'Urlaub', 'Ausflug Zoo']) {
      expect(classifyEvent(event(title, { allDay: true }))).toBe('appointment');
    }
  });

  it('knows holidays by their calendar', () => {
    const source = (name: string) => ({ id: 's', name }) as CalendarSource;
    expect(classifyEvent(event('Heiligabend'), source('Feiertage in Deutschland'))).toBe('holiday');
    expect(classifyEvent(event('Herbst'), source('Ferien'))).toBe('holiday');
    expect(classifyEvent(event('Besuch'), source('Ferienhaus'))).toBe('appointment');
  });

  it('never reads a task as a note', () => {
    expect(classifyEvent(event('Müll rausbringen', { meta: { entryType: 'task' } }))).toBe('appointment');
  });
});
