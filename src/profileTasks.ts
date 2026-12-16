import type { FamilyProfile, TodoList } from '@shared/types';

/**
 * Zugewiesene Aufgaben eines Profils (gleiche Zuordnung wie die Fortschrittsringe der Kopfzeile):
 * Eine Aufgabe zählt, wenn sie dem Profil zugewiesen ist, sonst über die Zuweisung der Liste.
 * Erledigt ist sie, wenn sie abgehakt ist oder auf Freigabe wartet.
 */
export function countProfileTasks(
  profile: Pick<FamilyProfile, 'id' | 'assignedTodoListIds'>,
  todoLists: TodoList[] | undefined
): { total: number; done: number; open: number } {
  let total = 0;
  let done = 0;
  for (const list of todoLists ?? []) {
    const listAssigned = (profile.assignedTodoListIds ?? []).includes(list.id);
    for (const it of list.items ?? []) {
      const ids = it.assignedUserIds?.length
        ? it.assignedUserIds
        : it.assignedToProfileId
          ? [it.assignedToProfileId]
          : [];
      const belongs = ids.length > 0 ? ids.includes(profile.id) : listAssigned;
      if (!belongs) continue;
      total += 1;
      const completion = it.completionsByUser?.[profile.id];
      if (it.done || completion?.status === 'done' || completion?.status === 'pending_approval') done += 1;
    }
  }
  return { total, done, open: total - done };
}
