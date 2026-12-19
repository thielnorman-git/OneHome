import express from 'express';
import { calculateNextDueDate, isRecurringRecurrence, needsApproval, parseIsoDateOnly } from '../../shared/taskRules.js';
import type { AppContext } from '../context.js';
import { sanitizeHubForClient, saveHubData } from '../hubStore.js';
import type { createRewardsAward } from '../lib/rewardsAward.js';
import { rewardsForSession } from '../lib/rewardsView.js';
import {
  reviewerName,
  setTaskReview,
  syncAggregateIndividualStatus,
  validateTodoListsWrite,
} from '../lib/todoRules.js';
import { canManageTasks } from '../../shared/profilePermissions.js';
import { isRewardsManager, isStrictAdminSession } from '../middleware/sessionGuards.js';
import { extractRequestSession, filterHubForProfile } from '../profileStore.js';
import {
  DEFAULT_FAMILY_TASK_TEMPLATES,
  claimTaskReward,
  rememberPaidCompletions,
  getTaskAssignedUserIds,
  isIndividualMultiTask,
  resetRecurringTasksForToday,
  todayDateIso,
} from '../rewardsStore.js';

interface Deps extends ReturnType<typeof createRewardsAward> {
  broadcastHubChanged: () => void;
}

/** To-do workflow with four-eyes approval, plus the admin view and default templates. */
export function createTodosRouter(ctx: AppContext, { broadcastHubChanged, awardCompletedTask }: Deps) {
  const { state, sessionAuth } = ctx;
  const router = express.Router();

  // Action responses carry the lists as the caller may read them, never the stored whole
  const listsFor = (session: ReturnType<typeof extractRequestSession>) =>
    sanitizeHubForClient(filterHubForProfile(state.hub, session.profile, session.isAdmin)).todoLists;

  const nameOf = (profileId: string) => {
    const profile = (state.hub.familyProfiles ?? []).find((p) => p.id === profileId);
    return profile?.displayName || profile?.name;
  };

  /**
   * Who a parent or admin names as the one who did it: a family member, `null` for nobody, or
   * `undefined` to follow the assignment. `false` means an unknown profile. Members cannot name anybody.
   */
  const readAwardTo = (manager: boolean, value: unknown): string | null | undefined | false => {
    if (!manager || value === undefined) return undefined;
    if (value === null) return null;
    return typeof value === 'string' && (state.hub.familyProfiles ?? []).some((p) => p.id === value) ? value : false;
  };

  router.post('/api/todos/:listId/items/:itemId/complete', async (req, res) => {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    if (!session.profile && !session.isAdmin) {
      res.status(403).json({ ok: false, error: 'Gastmodus ist schreibgeschützt.' });
      return;
    }
    const { listId, itemId } = req.params;
    const body = (req.body ?? {}) as { profileId?: string; awardTo?: string | null };
    const list = state.hub.todoLists.find((l) => l.id === listId);
    const item = list?.items.find((it) => it.id === itemId);
    if (!list || !item) {
      res.status(404).json({ ok: false, error: 'Aufgabe nicht gefunden.' });
      return;
    }

    const manager = isRewardsManager(session);
    const awardTo = readAwardTo(manager, body.awardTo);
    if (awardTo === false) {
      res.status(400).json({ ok: false, error: 'Unbekanntes Familienmitglied.' });
      return;
    }
    const assignedIds = getTaskAssignedUserIds(item);
    const ownId = session.profile?.id ?? '';
    if (!manager && assignedIds.length > 0 && !assignedIds.includes(ownId)) {
      res.status(403).json({ ok: false, error: 'Diese Aufgabe ist anderen Familienmitgliedern zugewiesen.' });
      return;
    }

    // Points go to whoever did it: the person a parent names, else the assignment decides, never just
    // whoever ticks the box. With several assignees and none of them acting, nobody is credited.
    const claimedId = manager && body.profileId ? String(body.profileId).trim() : '';
    const assignedCompleter =
      assignedIds.length === 0
        ? claimedId || ownId
        : [claimedId, ownId].find((id) => assignedIds.includes(id)) ??
          (assignedIds.length === 1 ? assignedIds[0] : '');
    const completerId = awardTo === undefined ? assignedCompleter : awardTo ?? '';

    const completerProfile = (state.hub.familyProfiles ?? []).find((p) => p.id === completerId);
    const completerName =
      completerProfile?.displayName ||
      completerProfile?.name ||
      session.profile?.displayName ||
      session.profile?.name ||
      'Familie';
    const nowIso = new Date().toISOString();
    const today = todayDateIso();

    // Multi-assignee 'individual' mode: per-member completion & approval state
    if (isIndividualMultiTask(item)) {
      // `targetId` is whose share gets done, `recipientId` who is paid for it
      const targetId =
        [claimedId, completerId].find((id) => assignedIds.includes(id)) ||
        assignedIds.find((uid) => item.completionsByUser?.[uid]?.status !== 'done') ||
        assignedIds[0];
      const recipientId = awardTo === undefined ? targetId : completerId;
      const targetName = nameOf(targetId) || completerName;

      const prevEntry = item.completionsByUser?.[targetId];
      if (prevEntry?.status === 'done') {
        res.json({ ok: true, todoLists: listsFor(session), rewards: rewardsForSession(state.rewards, session), pointsAwarded: 0 });
        return;
      }

      item.completionsByUser = { ...(item.completionsByUser ?? {}) };

      if (needsApproval(item) && !manager) {
        item.completionsByUser[targetId] = {
          status: 'pending_approval',
          completedAt: nowIso,
          completedByName: targetName,
        };
        setTaskReview(item, targetId, { status: 'submitted', at: nowIso, byName: targetName });
        syncAggregateIndividualStatus(item);
        state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
        broadcastHubChanged();
        res.json({
          ok: true,
          pendingApproval: true,
          todoLists: listsFor(session),
          rewards: rewardsForSession(state.rewards, session),
          pointsAwarded: 0,
        });
        return;
      }

      item.completionsByUser[targetId] = {
        status: 'done',
        completedAt: nowIso,
        completedByName: nameOf(recipientId) || targetName,
        ...(manager ? { approvedByProfileId: session.profile?.id, approvedAt: nowIso } : {}),
        ...(recipientId ? {} : { unpaid: true }),
      };
      item.lastResetDate = today;
      const payOut = recipientId ? claimTaskReward(item, targetId, nowIso) : false;
      if (recipientId !== targetId) setTaskReview(item, targetId, null);
      setTaskReview(
        item,
        recipientId,
        needsApproval(item) ? { status: 'approved', at: nowIso, byName: reviewerName(session.profile) } : null
      );
      syncAggregateIndividualStatus(item);
      if (item.done && isRecurringRecurrence(item.recurrence)) {
        item.dueDate = calculateNextDueDate(item, today);
      }
      state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
      broadcastHubChanged();

      const award = recipientId
        ? await awardCompletedTask({ item, memberProfileId: recipientId, actorProfile: session.profile, payOut })
        : { pointsAwarded: 0, streakUpdated: false, bonusChestsGranted: [] };

      res.json({
        ok: true,
        pendingApproval: false,
        awardedToProfileId: recipientId || undefined,
        todoLists: listsFor(session),
        rewards: rewardsForSession(state.rewards, session),
        ...award,
      });
      return;
    }

    // Standard single-assignee OR 'first_wins' mode: first completion finishes for all
    if (item.done || item.status === 'done') {
      res.json({ ok: true, todoLists: listsFor(session), rewards: rewardsForSession(state.rewards, session), pointsAwarded: 0 });
      return;
    }

    // Four-eyes approval: if active and completed by a non-manager (`member`), hold for parent/admin confirmation
    if (needsApproval(item) && !manager) {
      item.done = false;
      item.status = 'pending_approval';
      item.completedByProfileId = completerId || undefined;
      item.completedByName = completerName;
      item.completedAt = nowIso;
      setTaskReview(item, completerId, { status: 'submitted', at: nowIso, byName: completerName });
      state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
      broadcastHubChanged();
      res.json({
        ok: true,
        pendingApproval: true,
        todoLists: listsFor(session),
        rewards: rewardsForSession(state.rewards, session),
        pointsAwarded: 0,
      });
      return;
    }

    item.done = true;
    item.status = 'done';
    item.completedByProfileId = completerId || undefined;
    item.completedByName = completerName;
    item.completedAt = nowIso;
    item.lastResetDate = today;
    if (manager) {
      item.approvedByProfileId = session.profile?.id;
      item.approvedAt = nowIso;
    }
    const payOut = completerId ? claimTaskReward(item, '*', nowIso) : false;
    if (isRecurringRecurrence(item.recurrence)) {
      item.dueDate = calculateNextDueDate(item, today);
    }
    // Somebody who had handed it in but did not get the credit keeps no open review
    for (const [profileId, review] of Object.entries(item.reviews ?? {})) {
      if (review.status === 'submitted' && profileId !== completerId) setTaskReview(item, profileId, null);
    }
    setTaskReview(
      item,
      completerId,
      needsApproval(item) ? { status: 'approved', at: nowIso, byName: reviewerName(session.profile) } : null
    );
    state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
    broadcastHubChanged();

    const award = completerId
      ? await awardCompletedTask({ item, memberProfileId: completerId, actorProfile: session.profile, payOut })
      : { pointsAwarded: 0, streakUpdated: false, bonusChestsGranted: [] };

    res.json({
      ok: true,
      pendingApproval: false,
      awardedToProfileId: completerId || undefined,
      todoLists: listsFor(session),
      rewards: rewardsForSession(state.rewards, session),
      ...award,
    });
  });

  /**
   * Ticks one day of a repeating task off (or back on). Only for tasks without points and approval:
   * it never touches done, the due date, rewards or any other day. Others use complete.
   */
  router.post('/api/todos/:listId/items/:itemId/occurrence', async (req, res) => {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    if (!session.profile && !session.isAdmin) {
      res.status(403).json({ ok: false, error: 'Gastmodus ist schreibgeschützt.' });
      return;
    }
    const { listId, itemId } = req.params;
    const body = (req.body ?? {}) as { date?: unknown; done?: unknown };
    const list = state.hub.todoLists.find((l) => l.id === listId);
    const item = list?.items.find((it) => it.id === itemId);
    if (!list || !item) {
      res.status(404).json({ ok: false, error: 'Aufgabe nicht gefunden.' });
      return;
    }
    // Same visibility as the lists the caller gets: a task they cannot see does not exist for them
    const visible = listsFor(session).find((l) => l.id === listId)?.items.some((it) => it.id === itemId);
    if (!visible) {
      res.status(404).json({ ok: false, error: 'Aufgabe nicht gefunden.' });
      return;
    }
    const date = typeof body.date === 'string' ? body.date.trim() : '';
    if (!parseIsoDateOnly(date) || typeof body.done !== 'boolean') {
      res.status(400).json({ ok: false, error: 'date (YYYY-MM-DD) und done (boolean) sind erforderlich.' });
      return;
    }
    if (!isRecurringRecurrence(item.recurrence) || (item.points ?? 0) > 0 || needsApproval(item)) {
      res.status(409).json({
        ok: false,
        code: 'occurrence_not_supported',
        error: 'Nur wiederkehrende Aufgaben ohne Punkte und Freigabe lassen sich pro Tag abhaken.',
      });
      return;
    }
    const assignedIds = getTaskAssignedUserIds(item);
    if (!isRewardsManager(session) && assignedIds.length > 0 && !assignedIds.includes(session.profile?.id ?? '')) {
      res.status(403).json({ ok: false, error: 'Diese Aufgabe ist anderen Familienmitgliedern zugewiesen.' });
      return;
    }
    const next = { ...(item.occurrenceDone ?? {}) };
    if (body.done) {
      next[date] = {
        at: new Date().toISOString(),
        ...(session.profile ? { byProfileId: session.profile.id, byName: session.profile.displayName || session.profile.name } : {}),
      };
    } else {
      delete next[date];
    }
    item.occurrenceDone = Object.keys(next).length > 0 ? next : undefined;
    state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
    broadcastHubChanged();
    res.json({ ok: true, todoLists: listsFor(session) });
  });

  router.post('/api/todos/:listId/items/:itemId/approve', async (req, res) => {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    if (!isRewardsManager(session)) {
      res.status(403).json({ ok: false, error: 'Nur Admin oder Eltern dürfen Aufgaben freigeben.' });
      return;
    }
    const { listId, itemId } = req.params;
    const body = (req.body ?? {}) as { profileId?: string; awardTo?: string | null };
    const list = state.hub.todoLists.find((l) => l.id === listId);
    const item = list?.items.find((it) => it.id === itemId);
    if (!list || !item) {
      res.status(404).json({ ok: false, error: 'Aufgabe nicht gefunden.' });
      return;
    }
    const awardTo = readAwardTo(true, body.awardTo);
    if (awardTo === false) {
      res.status(400).json({ ok: false, error: 'Unbekanntes Familienmitglied.' });
      return;
    }
    const nowIso = new Date().toISOString();

    if (isIndividualMultiTask(item)) {
      const assignedIds = getTaskAssignedUserIds(item);
      const targetId =
        (body.profileId ? String(body.profileId).trim() : '') ||
        assignedIds.find((uid) => item.completionsByUser?.[uid]?.status === 'pending_approval') ||
        '';
      if (!targetId) {
        res.json({ ok: true, todoLists: listsFor(session), rewards: rewardsForSession(state.rewards, session), pointsAwarded: 0 });
        return;
      }
      const prev = item.completionsByUser?.[targetId];
      if (prev?.status === 'done') {
        res.json({ ok: true, todoLists: listsFor(session), rewards: rewardsForSession(state.rewards, session), pointsAwarded: 0 });
        return;
      }
      const recipientId = awardTo === undefined ? targetId : awardTo ?? '';
      item.completionsByUser = { ...(item.completionsByUser ?? {}) };
      item.completionsByUser[targetId] = {
        status: 'done',
        completedAt: prev?.completedAt || nowIso,
        completedByName:
          recipientId === targetId ? prev?.completedByName || nameOf(targetId) : nameOf(recipientId) || nameOf(targetId),
        approvedByProfileId: session.profile?.id,
        approvedAt: nowIso,
        ...(recipientId ? {} : { unpaid: true }),
      };
      item.lastResetDate = todayDateIso();
      const payOut = recipientId ? claimTaskReward(item, targetId, prev?.completedAt || nowIso) : false;
      if (recipientId !== targetId) setTaskReview(item, targetId, null);
      setTaskReview(item, recipientId, { status: 'approved', at: nowIso, byName: reviewerName(session.profile) });
      syncAggregateIndividualStatus(item);
      if (item.done && isRecurringRecurrence(item.recurrence)) {
        item.dueDate = calculateNextDueDate(item, todayDateIso());
      }
      state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
      broadcastHubChanged();

      const award = recipientId
        ? await awardCompletedTask({ item, memberProfileId: recipientId, actorProfile: session.profile, payOut })
        : { pointsAwarded: 0, streakUpdated: false, bonusChestsGranted: [] };
      res.json({
        ok: true,
        awardedToProfileId: recipientId || undefined,
        todoLists: listsFor(session),
        rewards: rewardsForSession(state.rewards, session),
        ...award,
      });
      return;
    }

    if (item.done && item.status === 'done') {
      res.json({ ok: true, todoLists: listsFor(session), rewards: rewardsForSession(state.rewards, session), pointsAwarded: 0 });
      return;
    }
    const assignees = getTaskAssignedUserIds(item);
    const submittedBy = item.completedByProfileId || (assignees.length === 1 ? assignees[0] : '');
    const memberId = awardTo === undefined ? submittedBy : awardTo ?? '';
    if (awardTo !== undefined) {
      item.completedByProfileId = memberId || undefined;
      item.completedByName = nameOf(memberId) || item.completedByName;
    }
    item.completedAt = item.completedAt || nowIso;
    if (memberId !== submittedBy) setTaskReview(item, submittedBy, null);
    item.done = true;
    item.status = 'done';
    item.approvedByProfileId = session.profile?.id;
    item.approvedAt = nowIso;
    item.lastResetDate = todayDateIso();
    const payOut = memberId ? claimTaskReward(item, '*', item.completedAt) : false;
    if (isRecurringRecurrence(item.recurrence)) {
      item.dueDate = calculateNextDueDate(item, todayDateIso());
    }
    setTaskReview(item, memberId, { status: 'approved', at: nowIso, byName: reviewerName(session.profile) });
    state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
    broadcastHubChanged();

    const award = memberId
      ? await awardCompletedTask({ item, memberProfileId: memberId, actorProfile: session.profile, payOut })
      : { pointsAwarded: 0, streakUpdated: false, bonusChestsGranted: [] };

    res.json({
      ok: true,
      awardedToProfileId: memberId || undefined,
      todoLists: listsFor(session),
      rewards: rewardsForSession(state.rewards, session),
      ...award,
    });
  });

  router.post('/api/todos/:listId/items/:itemId/reject', async (req, res) => {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    if (!isRewardsManager(session)) {
      res.status(403).json({ ok: false, error: 'Nur Admin oder Eltern dürfen Freigaben zurücksetzen.' });
      return;
    }
    const { listId, itemId } = req.params;
    const body = (req.body ?? {}) as { profileId?: string };
    const list = state.hub.todoLists.find((l) => l.id === listId);
    const item = list?.items.find((it) => it.id === itemId);
    if (!list || !item) {
      res.status(404).json({ ok: false, error: 'Aufgabe nicht gefunden.' });
      return;
    }
    rememberPaidCompletions(item);
    if (isIndividualMultiTask(item)) {
      const assignedIds = getTaskAssignedUserIds(item);
      const targetId =
        (body.profileId ? String(body.profileId).trim() : '') ||
        assignedIds.find((uid) => item.completionsByUser?.[uid]?.status === 'pending_approval') ||
        '';
      if (targetId && item.completionsByUser?.[targetId]) {
        const nextMap = { ...item.completionsByUser };
        delete nextMap[targetId];
        item.completionsByUser = Object.keys(nextMap).length > 0 ? nextMap : undefined;
        setTaskReview(item, targetId, {
          status: 'rejected',
          at: new Date().toISOString(),
          byName: reviewerName(session.profile),
        });
        syncAggregateIndividualStatus(item);
      }
      state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
      broadcastHubChanged();
      res.json({ ok: true, todoLists: listsFor(session), rewards: rewardsForSession(state.rewards, session) });
      return;
    }
    const completerId = item.completedByProfileId;
    if (completerId) {
      setTaskReview(item, completerId, {
        status: 'rejected',
        at: new Date().toISOString(),
        byName: reviewerName(session.profile),
      });
      // An open-to-all task stays with whoever has to redo it, so the feedback reaches that child
      const openToAll = getTaskAssignedUserIds(item).length === 0;
      if (openToAll) {
        item.assignedUserIds = [completerId];
        item.assignedToProfileId = completerId;
      }
      // Recurring duties go back to everyone at the next reset, another rejection restarts that period
      const recurring = isRecurringRecurrence(item.recurrence);
      if (recurring && (openToAll || item.temporaryAssignee?.profileId === completerId)) {
        item.temporaryAssignee = { profileId: completerId, since: todayDateIso() };
      }
    }
    item.done = false;
    item.status = 'open';
    item.completedAt = undefined;
    item.completedByProfileId = undefined;
    item.completedByName = undefined;
    state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
    broadcastHubChanged();
    res.json({ ok: true, todoLists: listsFor(session), rewards: rewardsForSession(state.rewards, session) });
  });

  router.post('/api/todos/:listId/items/:itemId/reopen', async (req, res) => {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    if (!session.profile && !session.isAdmin) {
      res.status(403).json({ ok: false, error: 'Gastmodus ist schreibgeschützt.' });
      return;
    }
    const { listId, itemId } = req.params;
    const body = (req.body ?? {}) as { profileId?: string };
    const list = state.hub.todoLists.find((l) => l.id === listId);
    const item = list?.items.find((it) => it.id === itemId);
    if (!list || !item) {
      res.status(404).json({ ok: false, error: 'Aufgabe nicht gefunden.' });
      return;
    }

    // Records what was paid; that stays true even if the reopening is refused below
    rememberPaidCompletions(item);
    if (isIndividualMultiTask(item)) {
      const manager = isRewardsManager(session);
      const targetId =
        (manager && body.profileId ? String(body.profileId).trim() : session.profile?.id) || '';
      if (!targetId) {
        if (!manager) {
          res.status(403).json({ ok: false, error: 'Forbidden: Profil erforderlich.' });
          return;
        }
        // Manager reopening entire task when no specific profileId given
        item.completionsByUser = undefined;
        item.reviews = undefined;
        syncAggregateIndividualStatus(item);
        state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
        broadcastHubChanged();
        res.json({ ok: true, todoLists: listsFor(session), rewards: rewardsForSession(state.rewards, session) });
        return;
      }
      const entry = item.completionsByUser?.[targetId];
      if (entry?.status === 'done' && !manager) {
        res.status(403).json({
          ok: false,
          error: 'Forbidden: Bereits erledigte Aufgaben dürfen nur von Admin oder Eltern wieder geöffnet werden.',
        });
        return;
      }
      if (entry && item.completionsByUser) {
        const nextMap = { ...item.completionsByUser };
        delete nextMap[targetId];
        item.completionsByUser = Object.keys(nextMap).length > 0 ? nextMap : undefined;
        setTaskReview(item, targetId, null);
        syncAggregateIndividualStatus(item);
      }
      state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
      broadcastHubChanged();
      res.json({ ok: true, todoLists: listsFor(session), rewards: rewardsForSession(state.rewards, session) });
      return;
    }

    const isCurrentlyDone = Boolean(item.done || item.status === 'done');
    if (isCurrentlyDone && !isRewardsManager(session)) {
      res.status(403).json({
        ok: false,
        error: 'Forbidden: Bereits erledigte Aufgaben dürfen nur von Admin oder Eltern wieder geöffnet werden.',
      });
      return;
    }
    if (
      item.status === 'pending_approval' &&
      !isRewardsManager(session) &&
      item.completedByProfileId &&
      session.profile?.id &&
      item.completedByProfileId !== session.profile.id
    ) {
      res.status(403).json({
        ok: false,
        error: 'Forbidden: Nur eigene ausstehende Freigaben dürfen zurückgezogen werden.',
      });
      return;
    }
    setTaskReview(item, item.completedByProfileId ?? '', null);
    item.done = false;
    item.status = 'open';
    item.completedAt = undefined;
    item.completedByProfileId = undefined;
    item.completedByName = undefined;
    item.approvedAt = undefined;
    item.approvedByProfileId = undefined;
    state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
    broadcastHubChanged();
    res.json({ ok: true, todoLists: listsFor(session), rewards: rewardsForSession(state.rewards, session) });
  });

  // Removes one task (a recurring one with its whole series); same rights as a whole-list save
  router.delete('/api/todos/:listId/items/:itemId', async (req, res) => {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    if (!session.profile && !session.isAdmin) {
      res.status(403).json({ ok: false, error: 'Gastmodus ist schreibgeschützt.' });
      return;
    }
    const { listId, itemId } = req.params;
    const visible = listsFor(session).find((l) => l.id === listId);
    if (!visible?.items.some((it) => it.id === itemId)) {
      res.status(404).json({ ok: false, error: 'Aufgabe nicht gefunden.' });
      return;
    }
    const without = state.hub.todoLists.map((l) =>
      l.id === listId ? { ...l, items: l.items.filter((it) => it.id !== itemId) } : l
    );
    const validated = validateTodoListsWrite(state.hub.todoLists, without, session);
    if (!validated.ok) {
      res.status(403).json({ ok: false, error: validated.error });
      return;
    }
    // Lists not assigned to the profile are kept as stored, which also means: nothing was deleted
    if (validated.todoLists.some((l) => l.id === listId && l.items.some((it) => it.id === itemId))) {
      res.status(403).json({ ok: false, error: 'Forbidden: Diese Aufgabe darfst du nicht löschen.' });
      return;
    }
    state.hub = await saveHubData({ ...state.hub, todoLists: validated.todoLists });
    broadcastHubChanged();
    res.json({ ok: true, todoLists: listsFor(session) });
  });

  // Admin-only unfiltered list of ALL current To-Do lists & tasks (used by Admin Family Profile Editor)
  router.get('/api/admin/todo-lists', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    if (!isStrictAdminSession(session)) {
      res.status(403).json({ ok: false, error: 'Forbidden: Nur Administratoren dürfen alle Aufgabenlisten abrufen.' });
      return;
    }
    const reset = resetRecurringTasksForToday(state.hub.todoLists);
    if (reset.changed) {
      state.hub = await saveHubData({ ...state.hub, todoLists: reset.lists });
    }
    res.json({ ok: true, todoLists: state.hub.todoLists });
  });

  router.post('/api/todos/seed-defaults', async (req, res) => {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    if (!canManageTasks(session.profile, session.isAdmin)) {
      res.status(403).json({ ok: false, error: 'Forbidden: Nur Eltern dürfen Vorlagen mit Münzwerten importieren.' });
      return;
    }
    const body = (req.body ?? {}) as { listId?: string };
    const targetList =
      (body.listId ? state.hub.todoLists.find((l) => l.id === body.listId) : undefined) ??
      state.hub.todoLists[0];
    if (!targetList) {
      res.status(404).json({ ok: false, error: 'Keine Ziel-Liste vorhanden.' });
      return;
    }
    const existingTitles = new Set(targetList.items.map((it) => it.title.trim().toLowerCase()));
    const nowIso = new Date().toISOString();
    const today = todayDateIso();
    const added = DEFAULT_FAMILY_TASK_TEMPLATES.filter(
      (tpl) => !existingTitles.has(tpl.titleDe.trim().toLowerCase())
    ).map((tpl, idx) => ({
      id: `task-tpl-${tpl.id}-${Date.now()}-${idx}`,
      title: tpl.titleDe,
      done: false,
      status: 'open' as const,
      priority: tpl.points >= 20 ? ('high' as const) : ('normal' as const),
      category: tpl.category,
      points: tpl.points,
      recurrence: tpl.recurrence,
      ...(tpl.recurrenceDays ? { recurrenceDays: [...tpl.recurrenceDays] } : {}),
      requiresApproval: Boolean(tpl.requiresApproval),
      linkedChestId: tpl.linkedChestId,
      lastResetDate: today,
      createdAt: nowIso,
    }));
    targetList.items = [...targetList.items, ...added];
    state.hub = await saveHubData({ ...state.hub, todoLists: state.hub.todoLists });
    broadcastHubChanged();
    res.json({ ok: true, addedCount: added.length, todoLists: state.hub.todoLists });
  });

  return router;
}
