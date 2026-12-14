import express from 'express';
import type { AppContext } from '../context.js';
import { logEvent } from '../logger.js';
import { rewardsForSession } from '../lib/rewardsView.js';
import { isRewardsManager } from '../middleware/sessionGuards.js';
import { extractRequestSession } from '../profileStore.js';
import {
  DEFAULT_FAMILY_TASK_TEMPLATES,
  appendLedger,
  drawRewardFromChest,
  getOrCreateAccount,
  saveRewardsStore,
} from '../rewardsStore.js';

/** Points, streaks, treasure chests and vouchers. */
export function createRewardsRouter(ctx: AppContext) {
  const { state, sessionAuth } = ctx;
  const router = express.Router();

  // ── To-Do Workflow, Four-Eyes Approval, Points, 5-Day Streaks & Treasure Chests ──

  router.get('/api/rewards', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    if (!session.isAdmin && !session.profile) {
      res.status(403).json({ ok: false, error: 'Forbidden: guest mode cannot access rewards.' });
      return;
    }
    res.json({
      ok: true,
      rewards: rewardsForSession(state.rewards, session),
      templates: DEFAULT_FAMILY_TASK_TEMPLATES,
    });
  });

  router.put('/api/rewards/config', async (req, res) => {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    if (!isRewardsManager(session)) {
      res.status(403).json({ ok: false, error: 'Nur Admin oder Eltern dürfen Belohnungen & Schatztruhen konfigurieren.' });
      return;
    }
    const body = (req.body ?? {}) as {
      chests?: typeof state.rewards.chests;
      rewards?: typeof state.rewards.rewards;
      streakRule?: typeof state.rewards.streakRule;
    };
    state.rewards = await saveRewardsStore({
      ...state.rewards,
      ...(Array.isArray(body.chests) ? { chests: body.chests } : {}),
      ...(Array.isArray(body.rewards) ? { rewards: body.rewards } : {}),
      ...(body.streakRule
        ? {
            streakRule: {
              enabled: Boolean(body.streakRule.enabled),
              requiredDays: Math.max(1, Math.min(30, Number(body.streakRule.requiredDays) || 5)),
              bonusChestId: String(body.streakRule.bonusChestId || 'chest-streak'),
              onlyDailyTasks: body.streakRule.onlyDailyTasks !== false,
            },
          }
        : {}),
    });
    logEvent('info', 'rewards', 'Updated chests, reward pool, and streak configuration');
    res.json({ ok: true, rewards: rewardsForSession(state.rewards, session) });
  });

  // Removes one reward only, so a client with an outdated pool cannot bring others back or drop new
  // ones. Vouchers already won keep their own copy of title and icon.
  router.delete('/api/rewards/items/:id', async (req, res) => {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    if (!isRewardsManager(session)) {
      res.status(403).json({ ok: false, error: 'Nur Admin oder Eltern dürfen Belohnungen löschen.' });
      return;
    }
    const reward = state.rewards.rewards.find((r) => r.id === req.params.id);
    if (!reward) {
      res.status(404).json({ ok: false, error: 'Belohnung nicht gefunden.' });
      return;
    }
    state.rewards = await saveRewardsStore({
      ...state.rewards,
      rewards: state.rewards.rewards.filter((r) => r.id !== reward.id),
    });
    logEvent('info', 'rewards', `Deleted reward "${reward.title}"`);
    res.json({ ok: true, rewards: rewardsForSession(state.rewards, session) });
  });

  router.post('/api/rewards/points/adjust', async (req, res) => {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    if (!isRewardsManager(session)) {
      res.status(403).json({ ok: false, error: 'Nur Admin oder Eltern dürfen Punkte manuell anpassen.' });
      return;
    }
    const body = (req.body ?? {}) as { profileId?: string; delta?: number; reason?: string };
    const profileId = String(body.profileId || '').trim();
    const delta = Math.round(Number(body.delta ?? 0));
    if (!profileId || !Number.isFinite(delta) || delta === 0) {
      res.status(400).json({ ok: false, error: 'Ungültige Profil-ID oder Punkte-Differenz.' });
      return;
    }
    const account = getOrCreateAccount(state.rewards, profileId);
    account.points = Math.max(0, account.points + delta);
    appendLedger(
      state.rewards,
      {
        profileId,
        delta,
        reason: String(body.reason || '').trim() || (delta > 0 ? 'Manuelle Gutschrift' : 'Manuelle Korrektur'),
        source: 'manual_adjustment',
        actorProfileId: session.profile?.id,
        actorName: session.profile?.displayName || session.profile?.name || 'Admin',
      },
      account.points
    );
    state.rewards = await saveRewardsStore(state.rewards);
    res.json({ ok: true, rewards: rewardsForSession(state.rewards, session), account });
  });

  router.post('/api/rewards/streak/adjust', async (req, res) => {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    if (!isRewardsManager(session)) {
      res.status(403).json({ ok: false, error: 'Nur Admin oder Eltern dürfen den Streak korrigieren.' });
      return;
    }
    const body = (req.body ?? {}) as { profileId?: string; currentStreak?: number; reset?: boolean };
    const profileId = String(body.profileId || '').trim();
    if (!profileId) {
      res.status(400).json({ ok: false, error: 'Fehlende Profil-ID.' });
      return;
    }
    const account = getOrCreateAccount(state.rewards, profileId);
    if (body.reset) {
      account.currentStreak = 0;
      account.lastCompletedDate = undefined;
      account.lastStreakBonusCycleKey = undefined;
    } else if (typeof body.currentStreak === 'number' && Number.isFinite(body.currentStreak)) {
      account.currentStreak = Math.max(0, Math.round(body.currentStreak));
      account.longestStreak = Math.max(account.longestStreak, account.currentStreak);
    }
    state.rewards = await saveRewardsStore(state.rewards);
    res.json({ ok: true, rewards: rewardsForSession(state.rewards, session), account });
  });

  router.post('/api/rewards/chests/open', async (req, res) => {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    if (!session.profile && !session.isAdmin) {
      res.status(403).json({ ok: false, error: 'Bitte wähle zuerst ein Profil aus.' });
      return;
    }
    const body = (req.body ?? {}) as { chestId?: string; bonusChestId?: string; profileId?: string };
    const targetProfileId =
      (isRewardsManager(session) && body.profileId ? String(body.profileId).trim() : session.profile?.id) || '';
    if (!targetProfileId) {
      res.status(400).json({ ok: false, error: 'Kein aktives Mitgliedsprofil gewählt.' });
      return;
    }

    const account = getOrCreateAccount(state.rewards, targetProfileId);
    let chestId = String(body.chestId || '').trim();
    const bonusChest = body.bonusChestId
      ? state.rewards.bonusChests.find(
          (b) => b.id === body.bonusChestId && b.profileId === targetProfileId && !b.opened
        )
      : undefined;

    if (body.bonusChestId && !bonusChest) {
      res.status(404).json({ ok: false, error: 'Bonus-Truhe nicht gefunden oder bereits geöffnet.' });
      return;
    }
    if (bonusChest) {
      chestId = bonusChest.chestId;
    }

    const chest = state.rewards.chests.find((c) => c.id === chestId && c.active);
    if (!chest) {
      res.status(404).json({ ok: false, error: 'Schatztruhe nicht gefunden oder deaktiviert.' });
      return;
    }

    if (!bonusChest) {
      if (chest.tier === 'streak' && chest.cost <= 0) {
        res.status(400).json({ ok: false, error: 'Die Streak-Bonus-Truhe wird automatisch nach dem Wochen-Streak freigeschaltet.' });
        return;
      }
      if (account.points < chest.cost) {
        res.status(400).json({
          ok: false,
          error: `Nicht genug Punkte (${account.points}/${chest.cost} Pkt.).`,
        });
        return;
      }
    }

    const drawn = drawRewardFromChest({ store: state.rewards, profileId: targetProfileId, chestId: chest.id });
    if (!drawn.ok || !drawn.reward) {
      res.status(400).json({ ok: false, error: drawn.error || 'Keine Belohnung im Truhen-Pool.' });
      return;
    }

    const reward = drawn.reward;
    if (!bonusChest && chest.cost > 0) {
      account.points -= chest.cost;
      appendLedger(
        state.rewards,
        {
          profileId: targetProfileId,
          delta: -chest.cost,
          reason: `Truhe geöffnet: ${chest.name} → ${reward.title}`,
          source: 'chest',
          chestId: chest.id,
          rewardId: reward.id,
        },
        account.points
      );
    } else {
      appendLedger(
        state.rewards,
        {
          profileId: targetProfileId,
          delta: 0,
          reason: `Bonus-Truhe geöffnet: ${chest.name} → ${reward.title}`,
          source: 'streak_bonus',
          chestId: chest.id,
          rewardId: reward.id,
        },
        account.points
      );
    }

    if (typeof reward.stock === 'number' && reward.stock > 0) {
      reward.stock -= 1;
    }

    const voucher = {
      id: `vch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      profileId: targetProfileId,
      rewardId: reward.id,
      title: reward.title,
      description: reward.description,
      icon: reward.icon,
      rarity: reward.rarity,
      source: bonusChest ? ('streak_chest' as const) : ('chest' as const),
      chestName: chest.name,
      wonAt: new Date().toISOString(),
      redeemed: false,
    };
    state.rewards.vouchers = [voucher, ...(state.rewards.vouchers ?? [])];

    if (bonusChest) {
      bonusChest.opened = true;
      bonusChest.openedAt = new Date().toISOString();
      bonusChest.wonVoucherId = voucher.id;
    }

    state.rewards = await saveRewardsStore(state.rewards);
    logEvent('info', 'rewards', `Opened ${chest.name} for ${targetProfileId} -> ${reward.title}`);
    res.json({ ok: true, voucher, reward, chest, rewards: rewardsForSession(state.rewards, session) });
  });

  router.post('/api/rewards/direct/redeem', async (req, res) => {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    if (!session.profile && !session.isAdmin) {
      res.status(403).json({ ok: false, error: 'Bitte wähle zuerst ein Profil aus.' });
      return;
    }
    const body = (req.body ?? {}) as { rewardId?: string; profileId?: string };
    const targetProfileId =
      (isRewardsManager(session) && body.profileId ? String(body.profileId).trim() : session.profile?.id) || '';
    const reward = state.rewards.rewards.find(
      (r) => r.id === body.rewardId && r.active && r.directRedeemEnabled
    );
    if (!targetProfileId || !reward) {
      res.status(404).json({ ok: false, error: 'Direkt-Belohnung nicht verfügbar.' });
      return;
    }
    const cost = Math.max(1, Math.round(Number(reward.directCost ?? 0)));
    if (typeof reward.stock === 'number' && reward.stock <= 0) {
      res.status(400).json({ ok: false, error: 'Diese Belohnung ist aktuell vergriffen.' });
      return;
    }
    const account = getOrCreateAccount(state.rewards, targetProfileId);
    if (account.points < cost) {
      res.status(400).json({ ok: false, error: `Nicht genug Punkte (${account.points}/${cost} Pkt.).` });
      return;
    }

    account.points -= cost;
    if (typeof reward.stock === 'number' && reward.stock > 0) {
      reward.stock -= 1;
    }
    const voucher = {
      id: `vch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      profileId: targetProfileId,
      rewardId: reward.id,
      title: reward.title,
      description: reward.description,
      icon: reward.icon,
      rarity: reward.rarity,
      source: 'direct' as const,
      wonAt: new Date().toISOString(),
      redeemed: false,
    };
    state.rewards.vouchers = [voucher, ...(state.rewards.vouchers ?? [])];
    appendLedger(
      state.rewards,
      {
        profileId: targetProfileId,
        delta: -cost,
        reason: `Direkt eingelöst: ${reward.title}`,
        source: 'direct_reward',
        rewardId: reward.id,
      },
      account.points
    );
    state.rewards = await saveRewardsStore(state.rewards);
    res.json({ ok: true, voucher, rewards: rewardsForSession(state.rewards, session) });
  });

  router.post('/api/rewards/vouchers/:id/fulfill', async (req, res) => {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    if (!isRewardsManager(session)) {
      res.status(403).json({ ok: false, error: 'Nur Admin oder Eltern dürfen Gutscheine abhaken.' });
      return;
    }
    const voucher = state.rewards.vouchers.find((v) => v.id === req.params.id);
    if (!voucher) {
      res.status(404).json({ ok: false, error: 'Gutschein nicht gefunden.' });
      return;
    }
    voucher.redeemed = true;
    voucher.redeemedAt = new Date().toISOString();
    voucher.redeemedByProfileId = session.profile?.id;
    voucher.redeemedByName = session.profile?.displayName || session.profile?.name || 'Admin';
    state.rewards = await saveRewardsStore(state.rewards);
    res.json({ ok: true, voucher, rewards: rewardsForSession(state.rewards, session) });
  });

  return router;
}
