import { describe, expect, it } from 'vitest';
import type { TodoItem, TodoList } from '../../shared/types.js';
import { buildTaskEvents } from '../../src/calendarTasks.js';

const list = (items: Partial<TodoItem>[]): TodoList[] => [
  {
    id: 'l',
    name: 'Familie',
    color: '#000000',
    items: items.map((item, i) => ({ id: `t${i}`, title: `T${i}`, done: false, createdAt: '2026-01-01', ...item })),
  },
];

describe('tasks as calendar entries', () => {
  it('shows due dates and marks later repetitions as previews', () => {
    const events = buildTaskEvents(list([{ recurrence: 'weekly', dueDate: '2026-05-04' }]), '2026-05-01', '2026-05-20');
    expect(events.map((e) => [e.start.slice(0, 10), e.meta?.task?.projected])).toEqual([
      ['2026-05-04', false],
      ['2026-05-11', true],
      ['2026-05-18', true],
    ]);
    expect(events[0]).toMatchObject({ allDay: true, sourceName: 'Familie', meta: { entryType: 'task' } });
  });

  it('places daily and weekday tasks without a due date from today on, one-offs nowhere', () => {
    const days = (items: Partial<TodoItem>[]) =>
      buildTaskEvents(list(items), '2026-05-01', '2026-05-10', '2026-05-07').map((e) => e.start.slice(8, 10));
    expect(days([{ recurrence: 'daily' }])).toEqual(['07', '08', '09', '10']);
    expect(days([{ recurrence: 'weekly', recurrenceDays: [6] }])).toEqual(['09']);
    expect(days([{ recurrence: 'once' }, { recurrence: 'weekly' }, { recurrence: 'monthly' }])).toEqual([]);
  });

  it('places "every 2 days" on every other day, with and without a due date, across the month end', () => {
    const days = (item: Partial<TodoItem>) =>
      buildTaskEvents(
        list([{ recurrence: 'custom', recurrenceIntervalDays: 2, ...item }]),
        '2026-04-27',
        '2026-05-06',
        '2026-04-28'
      ).map((e) => [e.start.slice(5, 10), e.meta?.task?.projected]);

    expect(days({ dueDate: '2026-04-29' })).toEqual([
      ['04-29', false],
      ['05-01', true],
      ['05-03', true],
      ['05-05', true],
    ]);
    // Without one it counts from the creation day and starts today
    expect(days({ createdAt: '2026-04-26T12:00:00' })).toEqual([
      ['04-28', false],
      ['04-30', true],
      ['05-02', true],
      ['05-04', true],
      ['05-06', true],
    ]);
    expect(days({ createdAt: '2026-04-27T12:00:00' })[0]).toEqual(['04-29', true]);
    // Created late in the evening: still that local day, no shift through UTC
    expect(days({ createdAt: new Date(2026, 3, 29, 23, 30).toISOString() })[0]).toEqual(['04-29', true]);
  });

  it('keeps the completion of a recurring task on the day it was done', () => {
    const events = buildTaskEvents(
      list([{ recurrence: 'daily', dueDate: '2026-05-08', done: true, status: 'done', completedAt: '2026-05-07T12:00:00Z' }]),
      '2026-05-07',
      '2026-05-08',
      '2026-05-07'
    );
    expect(events.map((e) => [e.start.slice(8, 10), e.meta?.task?.done, e.meta?.task?.projected])).toEqual([
      ['08', false, true],
      ['07', true, false],
    ]);
  });

  it('shows a finished one-off as done, a finished recurring task as a preview of its next date', () => {
    const [once, daily] = buildTaskEvents(
      list([
        { dueDate: '2026-05-10', done: true, status: 'done' },
        { dueDate: '2026-05-11', recurrence: 'daily', done: true, status: 'done' },
      ]),
      '2026-05-10',
      '2026-05-11'
    );
    expect(once.meta?.task).toMatchObject({ done: true, projected: false });
    expect(daily.meta?.task).toMatchObject({ done: false, projected: true });
  });
});
