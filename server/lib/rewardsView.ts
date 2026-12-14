/** The rewards data as the session of a request may see it. */
import { buildRewardsView, type RewardsView } from '../../shared/rewardsVisibility.js';
import type { FamilyProfile, RewardsStoreData } from '../../shared/types.js';
import { isRewardsManager } from '../middleware/sessionGuards.js';
import { startOfIsoWeekIso } from '../rewardsStore.js';

export function rewardsForSession(
  rewards: RewardsStoreData,
  session: { isAdmin: boolean; profile: FamilyProfile | null }
): RewardsView {
  const viewer = { manager: isRewardsManager(session), profileId: session.profile?.id };
  return buildRewardsView(rewards, viewer, startOfIsoWeekIso());
}
