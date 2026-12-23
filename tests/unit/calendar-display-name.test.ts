import { describe, expect, it } from 'vitest';
import { calendarDisplayName, calendarListLabels } from '../../shared/calendarDisplayName';
import type { FamilyProfile } from '../../shared/types';

const profile = (id: string, name: string, calendars: string[]) =>
  ({ id, name, assignedCalendarIds: calendars }) as unknown as FamilyProfile;

describe('calendarDisplayName', () => {
  it('drops names that hold an e-mail address', () => {
    expect(calendarDisplayName('someone@example.com')).toBeNull();
    expect(calendarDisplayName('Familie (someone@example.com)')).toBeNull();
    expect(calendarDisplayName('  ')).toBeNull();
    expect(calendarDisplayName(undefined)).toBeNull();
    expect(calendarDisplayName(' Familie ')).toBe('Familie');
  });
});

describe('calendarListLabels', () => {
  it('keeps ordinary names and falls back to the assigned profile, else a number', () => {
    const labels = calendarListLabels(
      [
        { id: 'a', name: 'Feiertage' },
        { id: 'b', name: 'b@example.com' },
        { id: 'c', name: 'c@example.com' },
      ],
      [profile('p1', 'Papa', ['b'])]
    );
    expect([...labels.values()]).toEqual(['Feiertage', 'Papa', 'Kalender 1']);
  });

  it('numbers calendars that would read alike', () => {
    const labels = calendarListLabels(
      [
        { id: 'a', name: 'a@example.com' },
        { id: 'b', name: 'b@example.com' },
        { id: 'c', name: 'Mama' },
        { id: 'd', name: 'd@example.com' },
      ],
      [profile('p1', 'Papa', ['a', 'b']), profile('p2', 'Mama', ['d'])]
    );
    expect(labels.get('a')).toBe('Papa 1');
    expect(labels.get('b')).toBe('Papa 2');
    expect(labels.get('d')).toBe('Mama 1');
    expect(new Set(labels.values()).size).toBe(4);
  });
});
