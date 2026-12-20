/** Write rules for to-do lists and task assignments. */
import { type FamilyProfile, type HubData, type TodoReview } from '../../shared/types.js';
import { getTaskAssignedUserIds, getTaskAssignmentMode } from '../rewardsStore.js';
import { canManageTasks, getFullTodoListIds } from '../../shared/profilePermissions.js';
import {
  ALL_TODO_RECURRENCES,
  normalizeRecurrenceIntervalDays,
  parseIsoDateOnly,
} from '../../shared/taskRules.js';

export function sameStringList(a: string[], b: string[]): boolean {
  const sa = [...a].sort();
  const sb = [...b].sort();
  return sa.length === sb.length && sa.every((v, i) => v === sb[i]);
}

export function normalizeTodoItemAssignments(
  item: HubData['todoLists'][number]['items'][number]
): HubData['todoLists'][number]['items'][number] {
  const ids = getTaskAssignedUserIds(item);
  const mode = ids.length > 1 ? getTaskAssignmentMode(item) : 'first_wins';
  return {
    ...item,
    assignedUserIds: ids.length > 0 ? ids : undefined,
    assignedToProfileId: ids.length === 1 ? ids[0] : undefined,
    assignmentMode: ids.length > 1 ? mode : undefined,
  };
}

export function syncAggregateIndividualStatus(item: HubData['todoLists'][number]['items'][number]): void {
  const ids = getTaskAssignedUserIds(item);
  const map = item.completionsByUser ?? {};
  const allDone = ids.length > 0 && ids.every((uid) => map[uid]?.status === 'done');
  const anyPending = ids.some((uid) => map[uid]?.status === 'pending_approval');
  item.done = allDone;
  item.status = allDone ? 'done' : anyPending ? 'pending_approval' : 'open';
}

/** Records (or with `null` removes) the review of one member on a task. */
export function setTaskReview(
  item: HubData['todoLists'][number]['items'][number],
  profileId: string,
  review: TodoReview | null
): void {
  if (!profileId) return;
  const next = { ...(item.reviews ?? {}) };
  if (review) next[profileId] = review;
  else delete next[profileId];
  item.reviews = Object.keys(next).length > 0 ? next : undefined;
}

/** Name shown as the reviewer; an admin session on a child's screen is not the child. */
export function reviewerName(profile: FamilyProfile | null): string {
  return profile && profile.role !== 'member' ? profile.displayName || profile.name : 'Admin';
}

export function isProtectedTodoItem(
  item: HubData['todoLists'][number]['items'][number],
  profileId: string | undefined
): boolean {
  if (!profileId) return true;
  if ((item.points ?? 0) > 0) return true;
  if (item.requiresApproval) return true;
  if (item.linkedChestId || item.unlocksBonusChestId) return true;
  if (item.recurrence && item.recurrence !== 'once') return true;
  const ids = getTaskAssignedUserIds(item);
  if (ids.length > 1 || (ids.length === 1 && ids[0] !== profileId)) return true;
  if (item.assignmentMode && item.assignmentMode !== 'first_wins') return true;
  if (!item.createdByProfileId || item.createdByProfileId !== profileId) return true;
  return false;
}

export function sameTodoDays(a?: number[], b?: number[]): boolean {
  const arrA = Array.isArray(a) ? [...a].sort((x, y) => x - y) : [];
  const arrB = Array.isArray(b) ? [...b].sort((x, y) => x - y) : [];
  return arrA.length === arrB.length && arrA.every((v, i) => v === arrB[i]);
}

export function isTodoItemUnchanged(
  prev: HubData['todoLists'][number]['items'][number],
  next: HubData['todoLists'][number]['items'][number]
): boolean {
  return (
    prev.title === next.title &&
    (prev.points ?? 0) === (next.points ?? 0) &&
    (prev.category ?? 'household') === (next.category ?? 'household') &&
    (prev.timeOfDay ?? 'anytime') === (next.timeOfDay ?? 'anytime') &&
    (prev.recurrence ?? 'once') === (next.recurrence ?? 'once') &&
    sameTodoDays(prev.recurrenceDays, next.recurrenceDays) &&
    (prev.recurrenceIntervalDays ?? 0) === (next.recurrenceIntervalDays ?? 0) &&
    sameStringList(getTaskAssignedUserIds(prev), getTaskAssignedUserIds(next)) &&
    getTaskAssignmentMode(prev) === getTaskAssignmentMode(next) &&
    JSON.stringify(prev.completionsByUser ?? {}) === JSON.stringify(next.completionsByUser ?? {}) &&
    Boolean(prev.requiresApproval) === Boolean(next.requiresApproval) &&
    (prev.linkedChestId ?? '') === (next.linkedChestId ?? '') &&
    (prev.unlocksBonusChestId ?? '') === (next.unlocksBonusChestId ?? '') &&
    (prev.priority ?? 'normal') === (next.priority ?? 'normal') &&
    (prev.dueDate ?? '') === (next.dueDate ?? '') &&
    Boolean(prev.done) === Boolean(next.done) &&
    (prev.status ?? (prev.done ? 'done' : 'open')) === (next.status ?? (next.done ? 'done' : 'open'))
  );
}

type StoredTodoItem = HubData['todoLists'][number]['items'][number];

/**
 * Cleans the schedule fields a client has changed. Values that equal the stored ones stay as they are,
 * so older data this release does not know survives a whole-list save.
 */
export function sanitizeTodoSchedule(item: StoredTodoItem, prev?: StoredTodoItem): StoredTodoItem {
  const next = { ...item };
  if (next.recurrence !== prev?.recurrence && next.recurrence !== undefined) {
    if (!ALL_TODO_RECURRENCES.includes(next.recurrence)) next.recurrence = 'once';
  }
  if (next.recurrenceDays !== undefined && !sameTodoDays(next.recurrenceDays, prev?.recurrenceDays)) {
    const days = Array.isArray(next.recurrenceDays)
      ? Array.from(new Set(next.recurrenceDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)))
      : [];
    next.recurrenceDays = days.length > 0 ? days : undefined;
  }
  if (next.dueDate !== prev?.dueDate && !parseIsoDateOnly(next.dueDate)) next.dueDate = undefined;
  if (next.timeOfDay !== prev?.timeOfDay && next.timeOfDay !== 'morning' && next.timeOfDay !== 'evening') {
    next.timeOfDay = undefined;
  }
  next.recurrenceIntervalDays =
    next.recurrence === 'custom' ? normalizeRecurrenceIntervalDays(next.recurrenceIntervalDays) : undefined;
  return next;
}

/** First assignee a write adds that is no family profile; stored ones are left alone. */
export function findUnknownAssignee(
  existingLists: HubData['todoLists'],
  incomingLists: HubData['todoLists'],
  profileIds: string[]
): string | null {
  const known = new Set(profileIds);
  const stored = new Map(existingLists.flatMap((l) => l.items.map((it) => [it.id, getTaskAssignedUserIds(it)] as const)));
  for (const item of incomingLists.flatMap((l) => l.items ?? [])) {
    const before = stored.get(item.id) ?? [];
    const unknown = getTaskAssignedUserIds(item).find((id) => !known.has(id) && !before.includes(id));
    if (unknown) return unknown;
  }
  return null;
}

export function validateTodoListsWrite(
  existingLists: HubData['todoLists'],
  incomingLists: HubData['todoLists'],
  session: { isAdmin: boolean; profile: FamilyProfile | null }
): { ok: true; todoLists: HubData['todoLists'] } | { ok: false; error: string } {
  const manages = canManageTasks(session.profile, session.isAdmin);
  // A parent limited to some lists manages those; the others are treated like for everybody else below
  const scope = !session.isAdmin && session.profile ? getFullTodoListIds(session.profile) : null;
  if (manages) {
    // Reviews, temporary assignees, paid cycles and import origins are written by the server only, a whole-list save keeps the stored ones
    const storedItems = new Map(existingLists.flatMap((l) => l.items.map((it) => [it.id, it] as const)));
    const storedCreators = new Map(existingLists.map((l) => [l.id, l.createdByProfileId] as const));
    const normalize = (list: HubData['todoLists'][number]) => ({
      ...list,
      // Written by the server only: a payload never sets or changes the creator
      createdByProfileId: storedCreators.get(list.id),
      items: (list.items ?? []).map((it) => ({
        ...sanitizeTodoSchedule(normalizeTodoItemAssignments(it), storedItems.get(it.id)),
        reviews: storedItems.get(it.id)?.reviews,
        temporaryAssignee: storedItems.get(it.id)?.temporaryAssignee,
        awards: storedItems.get(it.id)?.awards,
        occurrenceDone: storedItems.get(it.id)?.occurrenceDone,
        origin: storedItems.get(it.id)?.origin,
      })),
    });
    if (scope === null) {
      // The creator is recorded by the server: it lets a profile assign its own new list to itself later
      const storedLists = new Map(existingLists.map((l) => [l.id, l]));
      return {
        ok: true,
        todoLists: incomingLists.map((l) => {
          const prev = storedLists.get(l.id);
          const creator = prev ? prev.createdByProfileId : (session.profile?.id ?? undefined);
          const next = normalize(l);
          if (creator) next.createdByProfileId = creator;
          else delete next.createdByProfileId;
          return next;
        }),
      };
    }

    const incoming = new Map(incomingLists.map((l) => [l.id, l]));
    const stored = new Set(existingLists.map((l) => l.id));
    if (incomingLists.some((l) => !stored.has(l.id))) {
      return { ok: false, error: 'Forbidden: Nur Eltern mit Zugriff auf alle Listen dürfen neue Aufgabenlisten erstellen.' };
    }
    const merged: HubData['todoLists'] = [];
    for (const existing of existingLists) {
      const next = incoming.get(existing.id);
      if (scope.has(existing.id)) {
        if (!next) return { ok: false, error: 'Forbidden: Aufgabenlisten löschen ist für dieses Profil nicht möglich.' };
        merged.push(normalize(next));
        continue;
      }
      const items = new Map(existing.items.map((it) => [it.id, it]));
      const changed = (next?.items ?? []).some((it) => {
        const prev = items.get(it.id);
        return !prev || !isTodoItemUnchanged(prev, it);
      });
      if (changed || (next && next.name !== existing.name)) {
        return { ok: false, error: 'Forbidden: Diese Aufgabenliste ist deinem Profil nicht zugewiesen.' };
      }
      merged.push(existing);
    }
    return { ok: true, todoLists: merged };
  }

  const profile = session.profile;
  if (!profile) {
    return { ok: false, error: 'Forbidden: guest mode is read-only.' };
  }

  const fullListIds = getFullTodoListIds(profile);
  const existingById = new Map(existingLists.map((l) => [l.id, l]));
  const incomingById = new Map(incomingLists.map((l) => [l.id, l]));

  // Non-admins may not create new lists
  for (const inc of incomingLists) {
    if (!existingById.has(inc.id)) {
      return { ok: false, error: 'Forbidden: Nur Eltern dürfen neue Aufgabenlisten erstellen.' };
    }
  }

  const mergedLists: HubData['todoLists'] = [];

  for (const existingList of existingLists) {
    const incomingList = incomingById.get(existingList.id);
    // Of a list it is not assigned to, the profile only holds its own tasks: keep the stored list and
    // refuse anything that differs from it
    if (fullListIds !== null && !fullListIds.has(existingList.id)) {
      const stored = new Map(existingList.items.map((it) => [it.id, it]));
      const changed = (incomingList?.items ?? []).some((it) => {
        const prev = stored.get(it.id);
        return !prev || !isTodoItemUnchanged(prev, it);
      });
      if (changed || (incomingList && incomingList.name !== existingList.name)) {
        return { ok: false, error: 'Forbidden: Diese Aufgabenliste ist deinem Profil nicht zugewiesen.' };
      }
      mergedLists.push(existingList);
      continue;
    }
    if (!incomingList) {
      return { ok: false, error: 'Forbidden: Nur Eltern dürfen Aufgabenlisten löschen.' };
    }

    if (incomingList.name !== existingList.name) {
      return { ok: false, error: 'Forbidden: Nur Eltern dürfen Aufgabenlisten umbenennen.' };
    }

    const existingItems = new Map(existingList.items.map((it) => [it.id, it]));
    const incomingItems = new Map(incomingList.items.map((it) => [it.id, it]));

    // Check deletions
    for (const prev of existingList.items) {
      if (!incomingItems.has(prev.id)) {
        if (isProtectedTodoItem(prev, profile.id) || !profile.permissions.canEditTodos) {
          return {
            ok: false,
            error: 'Forbidden: Nur Eltern dürfen zugewiesene oder geschützte Aufgaben löschen.',
          };
        }
      }
    }

    // Check edits and additions
    const validatedItems: HubData['todoLists'][number]['items'] = [];
    for (const next of incomingList.items) {
      const prev = existingItems.get(next.id);
      if (prev) {
        if (isTodoItemUnchanged(prev, next)) {
          validatedItems.push(prev);
          continue;
        }
        if (isProtectedTodoItem(prev, profile.id)) {
          return {
            ok: false,
            error: 'Forbidden: Nur Eltern dürfen Aufgaben oder Münz-/Punktewerte bearbeiten.',
          };
        }
        if (!profile.permissions.canEditTodos) {
          return { ok: false, error: 'Forbidden: Keine Berechtigung zum Bearbeiten von Aufgaben.' };
        }
        if (Number(next.points ?? 0) !== 0) {
          return {
            ok: false,
            error: 'Forbidden: Nur Eltern dürfen Münz-/Punktewerte festlegen oder ändern.',
          };
        }
        const nextAssigned = getTaskAssignedUserIds(next);
        if (
          (next.recurrence ?? 'once') !== 'once' ||
          Boolean(next.requiresApproval) ||
          Boolean(next.linkedChestId) ||
          Boolean(next.unlocksBonusChestId) ||
          nextAssigned.length > 1 ||
          (nextAssigned.length === 1 && nextAssigned[0] !== profile.id) ||
          (next.assignmentMode && next.assignmentMode !== 'first_wins') ||
          (next.completionsByUser && Object.keys(next.completionsByUser).length > 0)
        ) {
          return {
            ok: false,
            error: 'Forbidden: Nur Eltern dürfen Zuweisung, Wiederholung oder Belohnungsregeln ändern.',
          };
        }
        validatedItems.push({
          ...prev,
          title: String(next.title ?? '').trim() || prev.title,
          category: next.category ?? prev.category,
          priority: next.priority ?? prev.priority,
          dueDate: parseIsoDateOnly(next.dueDate) ? next.dueDate : undefined,
          timeOfDay: next.timeOfDay === 'morning' || next.timeOfDay === 'evening' ? next.timeOfDay : undefined,
          points: 0,
          recurrence: 'once',
          recurrenceDays: undefined,
          recurrenceIntervalDays: undefined,
          requiresApproval: false,
          linkedChestId: undefined,
          unlocksBonusChestId: undefined,
          assignedToProfileId: profile.id,
          assignedUserIds: [profile.id],
          assignmentMode: undefined,
        });
      } else {
        // Newly added task by non-admin: only allowed as personal 0-point note task
        if (!profile.permissions.canEditTodos) {
          return { ok: false, error: 'Forbidden: Keine Berechtigung zum Erstellen von Aufgaben.' };
        }
        if (Number(next.points ?? 0) !== 0) {
          return {
            ok: false,
            error: 'Forbidden: Nur Eltern dürfen Münz-/Punktewerte festlegen.',
          };
        }
        const nextAssigned = getTaskAssignedUserIds(next);
        if (
          (next.recurrence ?? 'once') !== 'once' ||
          Boolean(next.requiresApproval) ||
          Boolean(next.linkedChestId) ||
          Boolean(next.unlocksBonusChestId) ||
          nextAssigned.length > 1 ||
          (nextAssigned.length === 1 && nextAssigned[0] !== profile.id) ||
          (next.assignmentMode && next.assignmentMode !== 'first_wins') ||
          (next.completionsByUser && Object.keys(next.completionsByUser).length > 0)
        ) {
          return {
            ok: false,
            error: 'Forbidden: Nur Eltern dürfen zugewiesene, wiederkehrende oder Belohnungs-Aufgaben erstellen.',
          };
        }
        const title = String(next.title ?? '').trim();
        if (!title) continue;
        validatedItems.push({
          id: next.id || `task-${Date.now()}`,
          title,
          done: false,
          status: 'open',
          priority: next.priority ?? 'normal',
          category: next.category ?? 'personal',
          dueDate: parseIsoDateOnly(next.dueDate) ? next.dueDate : undefined,
          timeOfDay: next.timeOfDay === 'morning' || next.timeOfDay === 'evening' ? next.timeOfDay : undefined,
          points: 0,
          recurrence: 'once',
          recurrenceIntervalDays: undefined,
          requiresApproval: false,
          assignedToProfileId: profile.id,
          assignedUserIds: [profile.id],
          createdAt: next.createdAt || new Date().toISOString(),
          createdByProfileId: profile.id,
          createdByName: profile.displayName || profile.name,
        });
      }
    }

    mergedLists.push({
      ...existingList,
      items: validatedItems,
    });
  }

  return { ok: true, todoLists: mergedLists };
}

export function applyProfileTaskAssignments(
  todoLists: HubData['todoLists'],
  profileId: string,
  desiredTaskIds: string[]
): HubData['todoLists'] {
  const desiredSet = new Set(desiredTaskIds.map((x) => String(x).trim()).filter(Boolean));
  return todoLists.map((list) => ({
    ...list,
    items: (list.items ?? []).map((item) => {
      const currentIds = getTaskAssignedUserIds(item);
      const hadProfile = currentIds.includes(profileId);
      const wantsProfile = desiredSet.has(item.id);
      if (hadProfile === wantsProfile) return item;

      const nextIds = wantsProfile
        ? [...currentIds, profileId]
        : currentIds.filter((uid) => uid !== profileId);

      const nextMode =
        nextIds.length > 1
          ? item.assignmentMode ?? 'individual'
          : undefined;

      return {
        ...item,
        assignedUserIds: nextIds.length > 0 ? nextIds : undefined,
        assignedToProfileId: nextIds.length === 1 ? nextIds[0] : undefined,
        assignmentMode: nextMode,
      };
    }),
  }));
}
