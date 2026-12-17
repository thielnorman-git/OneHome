/** Fixtures for the task and suggestion feedback of children. */
import { createParentShoppingProfile, createTestProfilesFixture, hashTestPin } from './fixtures.js';

/** Admin, two children (Lina 1234, Ben 2222) and a parent (Paula 4321). */
export function createFeedbackProfiles() {
  const profiles = createTestProfilesFixture();
  const list = profiles.profiles as Array<Record<string, unknown>>;
  const kid = list.find((p) => p.id === 'profile-kid')!;
  list.push(
    { ...kid, id: 'profile-sibling', name: 'Ben Kind', pinHash: hashTestPin('2222') },
    createParentShoppingProfile()
  );
  // Specs written against the list view; the week is the default without this
  for (const p of list) p.userPreferences = { defaultTodoView: 'list' };
  return profiles;
}

export function feedbackTask(id: string, assignedUserIds: string[], extra: object = {}) {
  return {
    id,
    title: `Aufgabe ${id}`,
    done: false,
    status: 'open',
    points: 5,
    recurrence: 'once',
    requiresApproval: true,
    assignedUserIds: assignedUserIds.length ? assignedUserIds : undefined,
    assignedToProfileId: assignedUserIds.length === 1 ? assignedUserIds[0] : undefined,
    createdAt: new Date().toISOString(),
    ...extra,
  };
}
