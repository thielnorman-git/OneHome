import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FamilyProfile, HubData } from '../../shared/types.js';
import { getFullTodoListIds } from '../../shared/profilePermissions.js';
import { createRewardsHub, createRewardsProfiles } from '../helpers/rewardsFixtures.js';

describe('which tasks a profile sees and may save', () => {
  let dir: string;
  let filterHubForProfile: typeof import('../../server/profileStore.js').filterHubForProfile;
  let cleanProfileRecord: typeof import('../../server/profileStore.js').cleanProfileRecord;
  let validateTodoListsWrite: typeof import('../../server/lib/todoRules.js').validateTodoListsWrite;

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'onehome-unit-tasks-'));
    vi.stubEnv('ONEHOME_DATA_DIR', dir);
    vi.resetModules();
    ({ filterHubForProfile, cleanProfileRecord } = await import('../../server/profileStore.js'));
    ({ validateTodoListsWrite } = await import('../../server/lib/todoRules.js'));
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await fs.rm(dir, { recursive: true, force: true });
  });

  const profile = (id: string): FamilyProfile =>
    cleanProfileRecord(createRewardsProfiles().profiles.find((p) => p.id === id) as Partial<FamilyProfile>);
  const hub = () => ({ ...createRewardsHub(), mediaPresets: [] }) as unknown as HubData;
  const titles = (lists: HubData['todoLists']) => lists.map((l) => [l.id, l.items.map((i) => i.id)]);

  it('restricts only profiles with assigned lists', () => {
    expect(getFullTodoListIds(profile('profile-kid'))).toEqual(new Set(['list-kids']));
    expect(getFullTodoListIds(profile('profile-sibling'))).toBeNull();
    expect(getFullTodoListIds({ ...profile('profile-admin'), assignedTodoListIds: ['list-kids'] })).toBeNull();
  });

  it('adds assigned tasks of other lists, and nothing else of them', () => {
    expect(titles(filterHubForProfile(hub(), profile('profile-kid'), false).todoLists)).toEqual([
      ['list-kids', ['kid']],
      ['list-home', ['elsewhere', 'either', 'daily', 'both', 'legacy', 'approval']],
    ]);
  });

  it('keeps the rest of a partly visible list when the profile saves what it sees', () => {
    const kid = profile('profile-kid');
    const stored = hub().todoLists;
    const seen = filterHubForProfile(hub(), kid, false).todoLists;
    const result = validateTodoListsWrite(stored, seen, { isAdmin: false, profile: kid });
    expect(result.ok && titles(result.todoLists)).toEqual(titles(stored));
  });

  it('refuses changes and new tasks in a list that is not assigned', () => {
    const kid = profile('profile-kid');
    const session = { isAdmin: false, profile: kid };
    const save = (change: (items: HubData['todoLists'][number]['items']) => void) => {
      const seen = structuredClone(filterHubForProfile(hub(), kid, false).todoLists);
      change(seen[1].items);
      return validateTodoListsWrite(hub().todoLists, seen, session).ok;
    };
    expect(save((items) => (items[0].title = 'geändert'))).toBe(false);
    expect(save((items) => items.push({ ...items[0], id: 'new', title: 'Notiz' }))).toBe(false);
  });
});
