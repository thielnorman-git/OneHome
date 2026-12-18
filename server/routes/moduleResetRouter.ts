import express from 'express';
import type { RewardsStoreData, TodoItem, TodoList } from '../../shared/types.js';
import type { AppContext } from '../context.js';
import { saveHubData } from '../hubStore.js';
import { logEvent } from '../logger.js';
import { saveRewardsStore } from '../rewardsStore.js';

interface Deps {
  requireAdminProfile: (req: express.Request, res: express.Response) => boolean;
  requireStepUp: (req: express.Request, res: express.Response) => boolean;
  broadcastHubChanged: () => void;
}

/** Back to a task that nobody has worked on yet. The task itself (title, plan, assignment) stays. */
export function resetTaskProgress(item: TodoItem): TodoItem {
  const next: TodoItem = { ...item, done: false, status: 'open' };
  delete next.reviews;
  delete next.awards;
  delete next.completionsByUser;
  delete next.temporaryAssignee;
  delete next.completedByProfileId;
  delete next.completedByName;
  delete next.completedAt;
  delete next.approvedByProfileId;
  delete next.approvedAt;
  return next;
}

/** Keeps the pool, chests and streak rule; empties everything earned (points, vouchers, chests, ledger). */
export function resetEarnedRewards(store: RewardsStoreData): RewardsStoreData {
  return { ...store, accounts: {}, vouchers: [], bonusChests: [], ledger: [] };
}

/**
 * Admin cleanup: reset one module on purpose. Needs the admin session, a fresh password/PIN
 * (step-up) and the exact `confirm` word in the body, so a stray request never wipes anything.
 */
export function createModuleResetRouter(ctx: AppContext, { requireAdminProfile, requireStepUp, broadcastHubChanged }: Deps) {
  const { state } = ctx;
  const router = express.Router();

  const guard = (req: express.Request, res: express.Response, word: string): boolean => {
    if (!requireAdminProfile(req, res) || !requireStepUp(req, res)) return false;
    if ((req.body as { confirm?: unknown } | undefined)?.confirm !== word) {
      res.status(400).json({ ok: false, error: `Confirmation word "${word}" is missing.` });
      return false;
    }
    return true;
  };

  /** Points, vouchers, chests and ledger back to zero; the reward pool and chest setup stay. */
  router.post('/api/admin/reset/rewards', async (req, res) => {
    if (!guard(req, res, 'rewards')) return;
    const accounts = Object.keys(state.rewards.accounts).length;
    const vouchers = state.rewards.vouchers.length;
    state.rewards = await saveRewardsStore(resetEarnedRewards(state.rewards));
    // A fresh start also lets tasks pay out again within their current cycle
    const todoLists: TodoList[] = state.hub.todoLists.map((list) => ({
      ...list,
      items: list.items.map((item) => {
        if (!item.awards) return item;
        const next = { ...item };
        delete next.awards;
        return next;
      }),
    }));
    state.hub = await saveHubData({ ...state.hub, todoLists });
    broadcastHubChanged();
    logEvent('warn', 'admin', `Rewards reset (${accounts} accounts, ${vouchers} vouchers)`);
    res.json({ ok: true, accounts, vouchers });
  });

  /**
   * `progress` (default): every task open again, the tasks stay. `all`: the lists are emptied
   * (the lists themselves stay).
   */
  router.post('/api/admin/reset/tasks', async (req, res) => {
    const mode = (req.body as { mode?: unknown } | undefined)?.mode === 'all' ? 'all' : 'progress';
    if (!guard(req, res, mode === 'all' ? 'tasks-all' : 'tasks')) return;
    const count = state.hub.todoLists.reduce((sum, list) => sum + list.items.length, 0);
    const todoLists: TodoList[] = state.hub.todoLists.map((list) => ({
      ...list,
      items: mode === 'all' ? [] : list.items.map(resetTaskProgress),
    }));
    state.hub = await saveHubData({ ...state.hub, todoLists });
    broadcastHubChanged();
    logEvent('warn', 'admin', `Tasks reset (${mode}, ${count} tasks)`);
    res.json({ ok: true, mode, tasks: count });
  });

  return router;
}