/**
 * Public Progress / Private Vault: what a viewer may see of the rewards data.
 * The server applies this to every response that carries rewards; the UI only renders what arrives.
 */
import type { MemberRewardAccount, RewardsStoreData } from './types.js';

/**
 * One account as sent to a client. `profileId`, `points`, `chestsOpened` and a running
 * `currentStreak` are public; the remaining streak fields are missing for other members unless the
 * viewer manages rewards.
 */
export type RewardAccountView = Pick<MemberRewardAccount, 'profileId' | 'points'> &
  Partial<Omit<MemberRewardAccount, 'profileId' | 'points'>> & { chestsOpened: number };

export type RewardsView = Omit<RewardsStoreData, 'accounts'> & { accounts: Record<string, RewardAccountView> };

/** Managers see everything. Anybody else owns one vault, named by `profileId`. */
export type RewardsViewer = { manager: boolean; profileId?: string };

/**
 * Chests, reward pool and streak rule are family-wide settings and stay visible to every profile.
 * `weekStart` (YYYY-MM-DD, Monday) ends streaks of earlier weeks, since others get no dates to tell.
 */
export function buildRewardsView(data: RewardsStoreData, viewer: RewardsViewer, weekStart: string): RewardsView {
  // Vouchers are never removed, so they count opened chests even after the ledger was trimmed
  const opened = new Map<string, number>();
  for (const v of data.vouchers ?? []) {
    if (v.source !== 'chest' && v.source !== 'streak_chest') continue;
    opened.set(v.profileId, (opened.get(v.profileId) ?? 0) + 1);
  }

  const isOwn = (profileId: string) => viewer.manager || profileId === viewer.profileId;
  const accounts: Record<string, RewardAccountView> = {};
  for (const id of new Set([...Object.keys(data.accounts), ...opened.keys()])) {
    const account = data.accounts[id];
    const progress = { profileId: id, points: account?.points ?? 0, chestsOpened: opened.get(id) ?? 0 };
    if (isOwn(id)) {
      accounts[id] = { ...account, ...progress };
      continue;
    }
    // A streak of 0 is left out entirely, so there is nothing to show as a deficit
    const running = !account?.lastCompletedDate || account.lastCompletedDate >= weekStart;
    const streak = running ? account?.currentStreak ?? 0 : 0;
    accounts[id] = streak > 0 ? { ...progress, currentStreak: streak } : progress;
  }

  return {
    ...data,
    accounts,
    vouchers: (data.vouchers ?? []).filter((v) => isOwn(v.profileId)),
    bonusChests: (data.bonusChests ?? []).filter((b) => isOwn(b.profileId)),
    ledger: (data.ledger ?? []).filter((e) => isOwn(e.profileId)),
  };
}
