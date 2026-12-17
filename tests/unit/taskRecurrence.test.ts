import { describe, expect, it } from 'vitest';
import {
  addMonthsClampedIso,
  calculateNextDueDate,
  formatRecurrenceLabel,
  normalizeRecurrenceIntervalDays,
} from '../../shared/taskRules.js';
import { resetRecurringTasksForToday, rewardCycleKey } from '../../server/rewardsStore.js';
import { clampUserPreferences, resolveProfileDefaultView } from '../../shared/profilePermissions.js';
import type { FamilyProfile, TodoItem, TodoList } from '../../shared/types.js';

const baseTask = (extra: Partial<TodoItem>): TodoItem => ({
  id: 't1',
  title: 'Test',
  done: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...extra,
});

describe('task recurrence calculation', () => {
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
});

describe('profile default start view', () => {
  const member = (extra: Partial<FamilyProfile> = {}): FamilyProfile => ({
    id: 'p1',
    name: 'Mia',
    displayName: 'Mia',
    color: '#06b6d4',
    role: 'member',
    permissions: {
      canAccessAdmin: false,
      canExitKiosk: false,
      canManageProfiles: false,
      canManageSmartHome: false,
      canEditMeals: false,
      canEditShopping: false,
      canEditTodos: true,
      canViewCalendars: true,
      canViewTodos: true,
      canViewMeals: true,
      canViewTimetables: true,
      canUseMedia: true,
    },
    assignedCalendarIds: [],
    assignedTimetableIds: [],
    assignedTodoListIds: [],
    mealWishes: [],
    ...extra,
  });

  it('resolves allowed defaultView and falls back to overview when forbidden or unset', () => {
    expect(resolveProfileDefaultView(member(), false)).toBe('overview');
    expect(resolveProfileDefaultView(member({ userPreferences: { defaultView: 'calendars' } }), false)).toBe('calendars');
    // Smart home is forbidden for this member -> fallback
    expect(resolveProfileDefaultView(member({ userPreferences: { defaultView: 'smarthome' } }), false)).toBe('overview');
    // Admin session can access smarthome
    expect(resolveProfileDefaultView(member({ userPreferences: { defaultView: 'smarthome' } }), true)).toBe('smarthome');
    // Guest falls back to overview
    expect(resolveProfileDefaultView(null, false)).toBe('overview');
  });

  it('clamps userPreferences defaultView when module is hidden or disallowed', () => {
    const p = member();
    expect(clampUserPreferences(p, { hiddenModules: [], defaultView: 'todos' })).toEqual({
      hiddenModules: [],
      defaultView: 'todos',
    });
    expect(clampUserPreferences(p, { hiddenModules: ['todos'], defaultView: 'todos' })).toEqual({
      hiddenModules: ['todos'],
    });
    expect(clampUserPreferences(p, { hiddenModules: [], defaultView: 'smarthome' })).toEqual({
      hiddenModules: [],
    });
    expect(clampUserPreferences(p, { hiddenModules: [], defaultView: 'overview' })).toEqual({
      hiddenModules: [],
    });
  });
});
