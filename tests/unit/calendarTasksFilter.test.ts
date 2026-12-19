import { describe, expect, it } from 'vitest';
import type { CalendarEvent } from '../../shared/types';
import { filterTaskEventsForProfile } from '../../src/calendarTasks';

const task = (id: string, assigneeIds: string[]) =>
  ({ id, meta: { entryType: 'task', task: { assigneeIds } } }) as unknown as CalendarEvent;

describe('filterTaskEventsForProfile', () => {
  const events = [task('a', ['papa']), task('b', ['max']), task('c', []), task('d', ['papa', 'max'])];

  it('a single profile sees only the tasks assigned to it, never general ones', () => {
    expect(filterTaskEventsForProfile(events, 'papa').map((e) => e.id)).toEqual(['a', 'd']);
    expect(filterTaskEventsForProfile(events, 'max').map((e) => e.id)).toEqual(['b', 'd']);
  });

  it('the view "All" (no profile) keeps every task', () => {
    expect(filterTaskEventsForProfile(events, null)).toHaveLength(4);
    expect(filterTaskEventsForProfile(events, undefined)).toHaveLength(4);
  });
});
