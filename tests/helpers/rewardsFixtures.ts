/** Fixtures for deleting rewards and for which profile a task reaches and pays. */
import { createTestProfilesFixture, hashTestPin } from './fixtures.js';
import { createFeedbackProfiles, feedbackTask } from './feedbackFixtures.js';

/**
 * Admin (1111), Lina (1234, only `list-kids` assigned), Ben (2222), Paula (4321, parent) and
 * Peter, a parent without PIN.
 */
export function createRewardsProfiles(): ReturnType<typeof createTestProfilesFixture> {
  const profiles = createFeedbackProfiles();
  const list = profiles.profiles as Array<Record<string, unknown>>;
  const byId = (id: string) => list.find((p) => p.id === id)!;
  byId('profile-admin').pinHash = hashTestPin('1111');
  const kid = byId('profile-kid');
  kid.assignedTodoListIds = ['list-kids'];
  kid.permissions = { ...(kid.permissions as object), canEditTodos: true };
  list.push({ ...byId('profile-parent'), id: 'profile-parent-nopin', name: 'Peter Eltern', pinHash: undefined });
  return profiles;
}

const open = { requiresApproval: false };

export function createRewardsHub() {
  return {
    shoppingList: [],
    todoLists: [
      {
        id: 'list-kids',
        name: 'Kinder',
        color: '#0ea5e9',
        items: [feedbackTask('kid', ['profile-kid'], open)],
      },
      {
        id: 'list-home',
        name: 'Haushalt',
        color: '#10b981',
        items: [
          feedbackTask('elsewhere', ['profile-kid'], open),
          feedbackTask('sibling', ['profile-sibling'], open),
          feedbackTask('either', ['profile-kid', 'profile-sibling'], { ...open, assignmentMode: 'first_wins' }),
          feedbackTask('anyone', [], open),
        ],
      },
    ],
  };
}
