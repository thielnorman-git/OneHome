import { describe, expect, it } from 'vitest';
import { claimTaskReward, rememberPaidCompletions, rewardCycleKey } from '../../server/rewardsStore.js';
import type { TodoItem } from '../../shared/types.js';

const task = (extra: Partial<TodoItem>): TodoItem => ({
  id: 't',
  title: 't',
  done: false,
  points: 5,
  createdAt: '2026-12-01T00:00:00.000Z',
  ...extra,
});
/** Local noon; 2026-12-14 is a Monday. */
const on = (day: number) => new Date(2026, 11, day, 12);
const iso = (day: number) => on(day).toISOString();

describe('paying a task once per cycle', () => {
  it('knows the cycle of each recurrence', () => {
    expect(rewardCycleKey(task({ recurrence: 'once' }), on(16))).toBe('once');
    expect(rewardCycleKey(task({}), on(16))).toBe('once');
    expect(rewardCycleKey(task({ recurrence: 'daily' }), on(16))).toBe('2026-12-16');
    expect(rewardCycleKey(task({ recurrence: 'bonus' }), on(16))).toBe('2026-12-16');
  });

  it('starts a weekly cycle on Monday and on every configured weekday', () => {
    const weekly = task({ recurrence: 'weekly', recurrenceDays: [3, 6] });
    const keys = [14, 15, 16, 18, 19, 20, 21].map((day) => rewardCycleKey(weekly, on(day)));
    expect(keys).toEqual([
      '2026-12-14',
      '2026-12-14',
      '2026-12-16',
      '2026-12-16',
      '2026-12-19',
      '2026-12-19',
      '2026-12-21',
    ]);
  });

  it('claims a cycle only once, per slot', () => {
    const item = task({ recurrence: 'daily' });
    expect(claimTaskReward(item, '*', iso(14))).toBe(true);
    expect(claimTaskReward(item, '*', iso(14))).toBe(false);
    expect(claimTaskReward(item, 'kid', iso(14))).toBe(true);
    expect(claimTaskReward(item, '*', iso(15))).toBe(true);
  });

  it('remembers only completions that were paid', () => {
    const paid = task({ done: true, status: 'done', completedByProfileId: 'kid', completedAt: iso(14) });
    const nobody = task({ done: true, status: 'done', completedAt: iso(14) });
    const pending = task({ status: 'pending_approval', completedByProfileId: 'kid', completedAt: iso(14) });
    for (const item of [paid, nobody, pending]) rememberPaidCompletions(item);
    expect(paid.awards).toEqual({ '*': 'once' });
    expect(nobody.awards).toBeUndefined();
    expect(pending.awards).toBeUndefined();
  });
});