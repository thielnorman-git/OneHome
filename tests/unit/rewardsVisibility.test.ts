import { describe, expect, it } from 'vitest';
import { buildRewardsView } from '../../shared/rewardsVisibility.js';
import type { MemberVoucher, RewardsStoreData } from '../../shared/types.js';

const account = (profileId: string, points: number) => ({
  profileId,
  points,
  currentStreak: 3,
  longestStreak: 4,
  lastCompletedDate: '2026-12-14',
  lastStreakBonusCycleKey: '2026-W51',
  completedDaysHistory: ['2026-12-14'],
});

const voucher = (id: string, profileId: string, source: MemberVoucher['source']): MemberVoucher => ({
  id,
  profileId,
  rewardId: 'r',
  title: `Gutschein ${id}`,
  source,
  wonAt: '2026-12-14T10:00:00.000Z',
  redeemed: false,
});

const WEEK = '2026-12-14';

const store = (): RewardsStoreData => ({
  version: 1,
  updatedAt: '2026-12-14T10:00:00.000Z',
  chests: [],
  rewards: [],
  streakRule: { enabled: true, requiredDays: 5, bonusChestId: 'chest-streak', onlyDailyTasks: true },
  accounts: { a: account('a', 10), b: account('b', 0) },
  vouchers: [voucher('1', 'a', 'chest'), voucher('2', 'b', 'streak_chest'), voucher('3', 'b', 'direct'), voucher('4', 'c', 'chest')],
  bonusChests: ['a', 'b'].map((profileId) => ({
    id: `bonus-${profileId}`,
    profileId,
    chestId: 'chest-streak',
    chestName: 'Streak',
    reason: 'Test',
    grantedAt: '2026-12-14T10:00:00.000Z',
    opened: false,
  })),
  ledger: ['a', 'b'].map((profileId) => ({
    id: `led-${profileId}`,
    profileId,
    delta: 5,
    balanceAfter: 5,
    reason: 'Test',
    source: 'task' as const,
    createdAt: '2026-12-14T10:00:00.000Z',
  })),
});

describe('rewards visibility', () => {
  it('keeps the own vault complete and reduces others to points, opened chests and streak', () => {
    const view = buildRewardsView(store(), { manager: false, profileId: 'a' }, WEEK);
    expect(view.accounts.a).toEqual({ ...account('a', 10), chestsOpened: 1 });
    expect(view.accounts.b).toEqual({ profileId: 'b', points: 0, chestsOpened: 1, currentStreak: 3 });
    // A chest won without a stored account still counts
    expect(view.accounts.c).toEqual({ profileId: 'c', points: 0, chestsOpened: 1 });
    expect(view.vouchers.map((v) => v.id)).toEqual(['1']);
    expect(view.bonusChests.map((b) => b.id)).toEqual(['bonus-a']);
    expect(view.ledger.map((e) => e.id)).toEqual(['led-a']);
  });

  it('leaves out a streak of 0 and one from an earlier week', () => {
    const viewer = { manager: false, profileId: 'a' };
    const none = store();
    none.accounts.b.currentStreak = 0;
    expect(buildRewardsView(none, viewer, WEEK).accounts.b).not.toHaveProperty('currentStreak');
    const nextWeek = buildRewardsView(store(), viewer, '2026-12-21');
    expect(nextWeek.accounts.b).not.toHaveProperty('currentStreak');
    // The own account stays as stored
    expect(nextWeek.accounts.a.currentStreak).toBe(3);
  });

  it('gives managers every record', () => {
    const data = store();
    const view = buildRewardsView(data, { manager: true }, WEEK);
    expect(view.vouchers).toEqual(data.vouchers);
    expect(view.bonusChests).toEqual(data.bonusChests);
    expect(view.ledger).toEqual(data.ledger);
    expect(view.accounts.b).toEqual({ ...account('b', 0), chestsOpened: 1 });
  });

  it('opens no vault without a profile and never changes the stored data', () => {
    const data = store();
    const view = buildRewardsView(data, { manager: false }, WEEK);
    expect(view.vouchers).toEqual([]);
    expect(view.ledger).toEqual([]);
    expect(data).toEqual(store());
  });
});
