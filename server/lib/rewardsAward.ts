/** Points, bonus chests and streaks for a completed task. */
import { type FamilyProfile, type HubData } from '../../shared/types.js';
import { appendLedger, evaluateMemberStreak, getOrCreateAccount, saveRewardsStore } from '../rewardsStore.js';
import { type AppContext } from '../context.js';

export function createRewardsAward(ctx: AppContext) {
  const { state } = ctx;

  async function awardCompletedTask(params: {
    item: HubData['todoLists'][number]['items'][number];
    memberProfileId: string;
    actorProfile?: FamilyProfile | null;
    /** From `claimTaskReward`: false if this cycle has paid out already. */
    payOut: boolean;
  }): Promise<{
    alreadyAwarded: boolean;
    pointsAwarded: number;
    streakUpdated: boolean;
    bonusChestsGranted: Array<{ id: string; chestName: string; reason: string }>;
  }> {
    const { item, memberProfileId, actorProfile, payOut } = params;
    const account = getOrCreateAccount(state.rewards, memberProfileId);
    const pts = payOut ? Math.max(0, Math.round(Number(item.points ?? 0))) : 0;
    const bonusChestsGranted: Array<{ id: string; chestName: string; reason: string }> = [];

    if (pts > 0) {
      account.points += pts;
      appendLedger(
        state.rewards,
        {
          profileId: memberProfileId,
          delta: pts,
          reason: `Aufgabe erledigt: ${item.title}`,
          source: 'task',
          taskId: item.id,
          actorProfileId: actorProfile?.id,
          actorName: actorProfile?.displayName || actorProfile?.name,
        },
        account.points
      );
    }

    // Optional direct bonus chest unlocked by a special task
    if (payOut && item.unlocksBonusChestId) {
      const chestCfg = state.rewards.chests.find((c) => c.id === item.unlocksBonusChestId && c.active);
      if (chestCfg) {
        const bonus = {
          id: `bchest-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          profileId: memberProfileId,
          chestId: chestCfg.id,
          chestName: chestCfg.name,
          reason: `Sonderaufgabe: ${item.title}`,
          grantedAt: new Date().toISOString(),
          opened: false,
        };
        state.rewards.bonusChests = [bonus, ...(state.rewards.bonusChests ?? [])];
        bonusChestsGranted.push({ id: bonus.id, chestName: bonus.chestName, reason: bonus.reason });
        appendLedger(
          state.rewards,
          {
            profileId: memberProfileId,
            delta: 0,
            reason: `Sonderaufgabe schaltet Truhe „${chestCfg.name}“ frei: ${item.title}`,
            source: 'task',
            taskId: item.id,
            chestId: chestCfg.id,
            actorProfileId: actorProfile?.id,
            actorName: actorProfile?.displayName || actorProfile?.name,
          },
          account.points
        );
      }
    }

    const streakRes = evaluateMemberStreak({
      store: state.rewards,
      profileId: memberProfileId,
      todoLists: state.hub.todoLists,
    });
    if (streakRes.bonusChestGranted) {
      bonusChestsGranted.push({
        id: streakRes.bonusChestGranted.id,
        chestName: streakRes.bonusChestGranted.chestName,
        reason: streakRes.bonusChestGranted.reason,
      });
    }

    state.rewards = await saveRewardsStore(state.rewards);
    return {
      alreadyAwarded: !payOut,
      pointsAwarded: pts,
      streakUpdated: streakRes.streakUpdated,
      bonusChestsGranted,
    };
  }

  return {
    awardCompletedTask,
  };
}
