import { describe, expect, it } from 'vitest';
import {
  addMonthsClampedIso,
  calculateNextDueDate,
  formatRecurrenceLabel,
  normalizeRecurrenceIntervalDays,
  projectTaskOccurrencesInRange,
} from '../../shared/taskRules.js';
import { resetRecurringTasksForToday, rewardCycleKey } from '../../server/rewardsStore.js';
import type { TodoItem, TodoList } from '../../shared/types.js';

const baseTask = (extra: Partial<TodoItem>): TodoItem => ({
  id: 't1',
  title: 'Test',
  done: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...extra,
});

describe('task recurrence calculation', () => {
  it('projects "every 2 days" from the due date across month and year ends', () => {
    const item = { recurrence: 'custom' as const, recurrenceIntervalDays: 2, dueDate: '2026-12-29' };
    expect(projectTaskOccurrencesInRange(item, '2026-12-28', '2027-01-05').map((o) => o.date)).toEqual([
      '2026-12-29',
      '2026-12-31',
      '2027-01-02',
      '2027-01-04',
    ]);
    // A later window keeps the rhythm of the due date
    expect(projectTaskOccurrencesInRange(item, '2027-02-01', '2027-02-04').map((o) => o.date)).toEqual([
      '2027-02-01',
      '2027-02-03',
    ]);
  });

  it('returns undefined for non-recurring tasks', () => {
    expect(calculateNextDueDate(baseTask({ recurrence: 'once' }), '2026-05-10')).toBeUndefined();
    expect(calculateNextDueDate(baseTask({ recurrence: 'bonus' }), '2026-05-10')).toBeUndefined();
    expect(calculateNextDueDate(baseTask({}), '2026-05-10')).toBeUndefined();
  });

  it('calculates daily recurrence and advances from future dueDate when completed early', () => {
    expect(calculateNextDueDate(baseTask({ recurrence: 'daily' }), '2026-05-10')).toBe('2026-05-11');
    expect(calculateNextDueDate(baseTask({ recurrence: 'daily', dueDate: '2026-05-10' }), '2026-05-10')).toBe('2026-05-11');
    expect(calculateNextDueDate(baseTask({ recurrence: 'daily', dueDate: '2026-05-12' }), '2026-05-10')).toBe('2026-05-13');
    expect(calculateNextDueDate(baseTask({ recurrence: 'daily', dueDate: '2026-05-05' }), '2026-05-10')).toBe('2026-05-11');
  });

  it('calculates weekly recurrence with and without specific weekdays', () => {
    // 2026-12-16 is Wednesday (3)
    expect(calculateNextDueDate(baseTask({ recurrence: 'weekly' }), '2026-12-16')).toBe('2026-12-23');
    // Scheduled Wed (3) and Sat (6)
    expect(calculateNextDueDate(baseTask({ recurrence: 'weekly', recurrenceDays: [3, 6] }), '2026-12-16')).toBe('2026-12-19');
    expect(calculateNextDueDate(baseTask({ recurrence: 'weekly', recurrenceDays: [3, 6] }), '2026-12-19')).toBe('2026-12-23');
  });

  it('handles monthly month-end clamping (including leap years) and overdue tasks', () => {
    expect(addMonthsClampedIso('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonthsClampedIso('2024-01-31', 1)).toBe('2024-02-29');
    expect(calculateNextDueDate(baseTask({ recurrence: 'monthly', dueDate: '2026-01-31' }), '2026-01-31')).toBe('2026-02-28');
    expect(calculateNextDueDate(baseTask({ recurrence: 'monthly', dueDate: '2026-03-31' }), '2026-03-31')).toBe('2026-04-30');
    // Overdue completion on Feb 5 still targets Feb 28 (anchored to original dueDate Jan 31)
    expect(calculateNextDueDate(baseTask({ recurrence: 'monthly', dueDate: '2026-01-31' }), '2026-02-05')).toBe('2026-02-28');
  });

  it('handles yearly recurrence including Feb 29 leap day', () => {
    expect(calculateNextDueDate(baseTask({ recurrence: 'yearly', dueDate: '2024-02-29' }), '2024-02-29')).toBe('2025-02-28');
    expect(calculateNextDueDate(baseTask({ recurrence: 'yearly', dueDate: '2026-06-15' }), '2026-06-15')).toBe('2027-06-15');
  });

  it('handles custom interval (alle X Tage) and normalizes invalid intervals to >= 1', () => {
    expect(normalizeRecurrenceIntervalDays(0)).toBe(1);
    expect(normalizeRecurrenceIntervalDays(-5)).toBe(1);
    expect(normalizeRecurrenceIntervalDays(undefined)).toBe(1);
    expect(normalizeRecurrenceIntervalDays(3.9)).toBe(3);

    expect(
      calculateNextDueDate(baseTask({ recurrence: 'custom', recurrenceIntervalDays: 3 }), '2026-05-10')
    ).toBe('2026-05-13');
    expect(
      calculateNextDueDate(baseTask({ recurrence: 'custom', recurrenceIntervalDays: 0 }), '2026-05-10')
    ).toBe('2026-05-11');
    expect(
      calculateNextDueDate(baseTask({ recurrence: 'custom', recurrenceIntervalDays: 14, dueDate: '2026-05-20' }), '2026-05-18')
    ).toBe('2026-06-03');
  });

  it('formats recurrence labels cleanly in DE and EN', () => {
    expect(formatRecurrenceLabel({ recurrence: 'once' }, 'de')).toBe('Einmalig');
    expect(formatRecurrenceLabel({ recurrence: 'monthly' }, 'de')).toBe('Monatlich');
    expect(formatRecurrenceLabel({ recurrence: 'yearly' }, 'en')).toBe('Yearly');
    expect(formatRecurrenceLabel({ recurrence: 'custom', recurrenceIntervalDays: 4 }, 'de')).toBe('Alle 4 Tage');
    expect(formatRecurrenceLabel({ recurrence: 'custom', recurrenceIntervalDays: 1 }, 'de')).toBe('Alle 1 Tag');
    expect(formatRecurrenceLabel({ recurrence: 'custom', recurrenceIntervalDays: 4 }, 'en')).toBe('Every 4 days');
  });

  it('resets monthly, yearly, and custom recurring tasks when due date arrives', () => {
    const lists: TodoList[] = [
      {
        id: 'l1',
        name: 'Haus',
        color: '#06b6d4',
        items: [
          baseTask({
            id: 'm1',
            done: true,
            status: 'done',
            recurrence: 'monthly',
            lastResetDate: '2026-01-31',
            dueDate: '2026-02-28',
          }),
          baseTask({
            id: 'c1',
            done: true,
            status: 'done',
            recurrence: 'custom',
            recurrenceIntervalDays: 3,
            lastResetDate: '2026-02-20',
            dueDate: '2026-02-23',
          }),
        ],
      },
    ];

    const before = resetRecurringTasksForToday(lists, new Date(2026, 1, 22, 9));
    expect(before.changed).toBe(false);

    const onCustomDue = resetRecurringTasksForToday(lists, new Date(2026, 1, 23, 9));
    expect(onCustomDue.changed).toBe(true);
    expect(onCustomDue.lists[0].items.find((i) => i.id === 'c1')?.done).toBe(false);
    expect(onCustomDue.lists[0].items.find((i) => i.id === 'm1')?.done).toBe(true);

    const onMonthDue = resetRecurringTasksForToday(lists, new Date(2026, 1, 28, 9));
    expect(onMonthDue.lists[0].items.find((i) => i.id === 'm1')?.done).toBe(false);
  });

  it('computes rewardCycleKey for monthly, yearly, and custom tasks', () => {
    const d = new Date(2026, 4, 15, 12);
    expect(rewardCycleKey(baseTask({ recurrence: 'monthly' }), d)).toBe('2026-05');
    expect(rewardCycleKey(baseTask({ recurrence: 'yearly' }), d)).toBe('2026');
    expect(rewardCycleKey(baseTask({ recurrence: 'custom', recurrenceIntervalDays: 5, dueDate: '2026-05-15' }), d)).toBe(
      'custom:5:2026-05-15'
    );
  });

  it('projects one-off, undated, daily, weekly, and custom tasks into a date range', () => {
    expect(projectTaskOccurrencesInRange(baseTask({}), '2026-05-01', '2026-05-31')).toEqual([]);
    expect(projectTaskOccurrencesInRange(baseTask({ dueDate: '2026-05-10' }), '2026-05-01', '2026-05-31')).toEqual([
      { date: '2026-05-10', isProjected: false },
    ]);
    expect(projectTaskOccurrencesInRange(baseTask({ dueDate: '2026-04-10' }), '2026-05-01', '2026-05-31')).toEqual([]);

    // Daily: due May 10, range May 10..12
    expect(
      projectTaskOccurrencesInRange(baseTask({ recurrence: 'daily', dueDate: '2026-05-10' }), '2026-05-10', '2026-05-12')
    ).toEqual([
      { date: '2026-05-10', isProjected: false },
      { date: '2026-05-11', isProjected: true },
      { date: '2026-05-12', isProjected: true },
    ]);

    // Weekly on Wed (3) and Sat (6) starting Wed 2026-12-16
    expect(
      projectTaskOccurrencesInRange(
        baseTask({ recurrence: 'weekly', recurrenceDays: [3, 6], dueDate: '2026-12-16' }),
        '2026-12-14',
        '2026-12-27'
      )
    ).toEqual([
      { date: '2026-12-16', isProjected: false },
      { date: '2026-12-19', isProjected: true },
      { date: '2026-12-23', isProjected: true },
      { date: '2026-12-26', isProjected: true },
    ]);

    // Custom every 4 days starting May 2, projected into May 10..20
    expect(
      projectTaskOccurrencesInRange(
        baseTask({ recurrence: 'custom', recurrenceIntervalDays: 4, dueDate: '2026-05-02' }),
        '2026-05-10',
        '2026-05-20'
      )
    ).toEqual([
      { date: '2026-05-10', isProjected: true },
      { date: '2026-05-14', isProjected: true },
      { date: '2026-05-18', isProjected: true },
    ]);
  });

  it('projects monthly and yearly tasks preserving month-end anchor (Jan 31 -> Feb 28 -> Mar 31, leap year)', () => {
    expect(
      projectTaskOccurrencesInRange(
        baseTask({ recurrence: 'monthly', dueDate: '2026-01-31' }),
        '2026-01-01',
        '2026-04-30'
      )
    ).toEqual([
      { date: '2026-01-31', isProjected: false },
      { date: '2026-02-28', isProjected: true },
      { date: '2026-03-31', isProjected: true },
      { date: '2026-04-30', isProjected: true },
    ]);

    expect(
      projectTaskOccurrencesInRange(
        baseTask({ recurrence: 'yearly', dueDate: '2024-02-29' }),
        '2024-01-01',
        '2028-12-31'
      )
    ).toEqual([
      { date: '2024-02-29', isProjected: false },
      { date: '2025-02-28', isProjected: true },
      { date: '2026-02-28', isProjected: true },
      { date: '2027-02-28', isProjected: true },
      { date: '2028-02-29', isProjected: true },
    ]);
  });
});
