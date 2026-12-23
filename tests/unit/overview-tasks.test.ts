import { describe, expect, it } from 'vitest';
import type { FamilyProfile, TodoItem, TodoList } from '../../shared/types';
import { nextTaskDay, openTasksFor, sortByDue, taskAssignees, taskDue, taskDueText } from '../../src/overviewTasks';

const ZONE = 'Europe/Berlin';
const TODAY = '2026-12-23';

const task = (id: string, extra: Partial<TodoItem> = {}): TodoItem => ({
  id,
  title: id,
  done: false,
  createdAt: '2026-12-01T12:00:00Z',
  ...extra,
});

const text = (item: TodoItem) => taskDueText(taskDue(item, TODAY, ZONE), item, TODAY, 'de', 'de-DE');

describe('overview tasks: due day', () => {
  it('reads readable dates and names the state', () => {
    expect(text(task('a', { dueDate: '2026-12-19' }))).toBe('Überfällig · Sa., 19.12.');
    expect(text(task('b', { dueDate: '2026-12-22' }))).toBe('Überfällig · Gestern');
    expect(text(task('c', { dueDate: '2026-12-23' }))).toBe('Heute');
    expect(text(task('d', { dueDate: '2026-12-24' }))).toBe('Morgen');
    expect(text(task('e', { dueDate: '2026-12-26' }))).toBe('Sa., 26.12.');
    expect(text(task('f', { dueDate: '2027-01-02' }))).toBe('Sa., 02.01.2027');
    expect(text(task('g'))).toBe('Ohne Termin');
    expect(text(task('h', { recurrence: 'bonus' }))).toBe('Ohne Termin · Bei Bedarf / Bonus');
  });

  it('dates a routine without a due date from its own schedule', () => {
    expect(text(task('daily', { recurrence: 'daily' }))).toBe('Heute · Täglich');
    // 2026-12-23 is a Wednesday; this one runs on Saturdays
    expect(text(task('weekly', { recurrence: 'weekly', recurrenceDays: [6] }))).toBe('Sa., 26.12. · Wöchentlich');
  });

  it('moves on when today was ticked off', () => {
    const ticked = { [TODAY]: { at: `${TODAY}T08:00:00Z` } };
    expect(text(task('daily', { recurrence: 'daily', occurrenceDone: ticked }))).toBe('Morgen · Täglich');
    expect(text(task('old', { recurrence: 'daily', dueDate: '2026-12-01', occurrenceDone: ticked }))).toBe(
      'Morgen · Täglich'
    );
    // Never ticked: the missed due date stays visible
    expect(nextTaskDay(task('missed', { recurrence: 'daily', dueDate: '2026-12-20' }), TODAY, ZONE)).toBe('2026-12-20');
  });

  it('keeps the due date of a routine that pays points', () => {
    const paid = task('paid', { recurrence: 'daily', points: 5, dueDate: '2026-12-21' });
    expect(nextTaskDay(paid, TODAY, ZONE)).toBe('2026-12-21');
  });

  it('counts "every X days" from the creation day in the household zone', () => {
    // 23:30 UTC on the 21st is the 22nd in Berlin and Tokyo, but still the 21st in New York
    const item = task('x', { recurrence: 'custom', recurrenceIntervalDays: 2, createdAt: '2026-12-21T23:30:00Z' });
    expect(nextTaskDay(item, TODAY, 'Asia/Tokyo')).toBe('2026-12-24');
    expect(nextTaskDay(item, TODAY, 'America/New_York')).toBe('2026-12-23');
  });
});

describe('overview tasks: order', () => {
  it('lists overdue (oldest first), today, tomorrow, later, then undated', () => {
    const items = [
      task('none'),
      task('later', { dueDate: '2026-12-26' }),
      task('yesterday', { dueDate: '2026-12-22' }),
      task('tomorrow', { dueDate: '2026-12-24' }),
      task('oldest', { dueDate: '2026-12-19' }),
      task('today', { recurrence: 'daily' }),
    ];
    expect(sortByDue(items, TODAY, ZONE).map((r) => r.item.id)).toEqual([
      'oldest',
      'yesterday',
      'today',
      'tomorrow',
      'later',
      'none',
    ]);
  });
});

describe('overview tasks: assignees', () => {
  const profile = (id: string, name: string, displayName?: string) =>
    ({ id, name, displayName, color: '#112233' }) as FamilyProfile;
  const profiles = [
    profile('a', 'Lina Kind'),
    profile('b', 'Ben Kind', 'Benni'),
    profile('c', 'someone@example.com'),
    profile('d', 'Paula Eltern', 'paula@example.com'),
  ];

  it('gives short names, skips unknown ids and never shows an address', () => {
    expect(taskAssignees(['a', 'b', 'gone', 'c', 'd'], profiles).map((a) => a.name)).toEqual([
      'Lina',
      'Benni',
      'Profil',
      'Paula',
    ]);
    expect(taskAssignees([], profiles)).toEqual([]);
  });
});

describe('overview tasks: profile filter', () => {
  const list = (id: string, items: TodoItem[]) => ({ id, name: id, color: '#000000', items }) as TodoList;
  const lists = [
    list('one', [
      task('mine', { assignedUserIds: ['a'] }),
      task('legacy', { assignedToProfileId: 'a' }),
      task('theirs', { assignedUserIds: ['b'] }),
      task('open to all'),
      task('done', { assignedUserIds: ['a'], done: true }),
    ]),
    list('two', [
      task('shared', { assignedUserIds: ['a', 'b'] }),
      task('my share done', {
        assignedUserIds: ['a', 'b'],
        completionsByUser: { a: { status: 'done' } } as unknown as TodoItem['completionsByUser'],
      }),
    ]),
  ];
  const ids = (profileId: string | null) => openTasksFor(lists, profileId).map((i) => i.id);

  it('shows one profile only its own open tasks, across all lists', () => {
    expect(ids('a')).toEqual(['mine', 'legacy', 'shared']);
    expect(ids('nobody')).toEqual([]);
  });

  it('shows everything open in the family view', () => {
    expect(ids(null)).toEqual(['mine', 'legacy', 'theirs', 'open to all', 'shared', 'my share done']);
  });
});