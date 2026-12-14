import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createRewardsHub, createRewardsProfiles } from '../helpers/rewardsFixtures.js';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';

const PASSWORD = 'Rewards!2026';

describe('deleting rewards and crediting tasks', () => {
  let srv: IsolatedServer;
  let admin: string;

  beforeEach(async () => {
    srv = await startIsolatedServer({
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: PASSWORD }),
        profiles: createRewardsProfiles(),
        hub: createRewardsHub(),
      },
    });
    admin = await loginAsAdmin(srv, PASSWORD);
  });

  afterEach(async () => {
    await srv?.stop();
  });

  const call = async (method: string, url: string, cookie?: string, body?: unknown) => {
    const res = await fetch(`${srv.baseUrl}${url}`, {
      method,
      headers: { ...(cookie ? { Cookie: cookie } : {}), 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const rewardsNow = async () => (await call('GET', '/api/rewards', admin)).body.rewards;
  const points = async (profileId: string) => (await rewardsNow()).accounts[profileId]?.points ?? 0;
  const complete = (itemId: string, cookie: string, body: object = {}, listId = 'list-home') =>
    call('POST', `/api/todos/${listId}/items/${itemId}/complete`, cookie, body);

  it('lets admin and parents delete one reward and keeps vouchers already won', async () => {
    const kid = await loginAsProfile(srv, 'profile-kid', '1234');
    const parent = await loginAsProfile(srv, 'profile-parent', '4321');
    const pinless = await loginAsProfile(srv, 'profile-parent-nopin');
    await call('POST', '/api/rewards/points/adjust', admin, { profileId: 'profile-kid', delta: 100 });
    await call('POST', '/api/rewards/direct/redeem', kid, { rewardId: 'rew-screen-30' });
    const before = (await rewardsNow()).rewards.map((r: any) => r.id);

    for (const cookie of [undefined, kid, pinless]) {
      expect((await call('DELETE', '/api/rewards/items/rew-screen-30', cookie)).status).toBe(403);
    }
    expect((await rewardsNow()).rewards.map((r: any) => r.id)).toEqual(before);

    expect((await call('DELETE', '/api/rewards/items/rew-screen-30', parent)).status).toBe(200);
    expect((await call('DELETE', '/api/rewards/items/rew-stay-up', admin)).status).toBe(200);
    expect((await call('DELETE', '/api/rewards/items/rew-stay-up', admin)).status).toBe(404);

    const after = await rewardsNow();
    expect(after.rewards.map((r: any) => r.id)).toEqual(
      before.filter((id: string) => id !== 'rew-screen-30' && id !== 'rew-stay-up')
    );
    expect(after.vouchers.map((v: any) => v.rewardId)).toEqual(['rew-screen-30']);
  });

  it('credits the assignee when a parent or an admin ticks the task off', async () => {
    const parent = await loginAsProfile(srv, 'profile-parent', '4321');
    // The web client always sends the id of the active profile
    await complete('elsewhere', parent, { profileId: 'profile-parent' });
    await complete('sibling', admin);
    expect(await points('profile-kid')).toBe(5);
    expect(await points('profile-sibling')).toBe(5);
    expect(await points('profile-parent')).toBe(0);
  });

  it('credits nobody when it is open which of several assignees did it', async () => {
    const parent = await loginAsProfile(srv, 'profile-parent', '4321');
    const res = await complete('either', parent, { profileId: 'profile-parent' });
    expect(res.body.pointsAwarded).toBe(0);
    expect(res.body.todoLists[1].items.find((i: any) => i.id === 'either')).toMatchObject({
      done: true,
      completedByName: 'Paula Eltern',
    });
    expect((await rewardsNow()).accounts).toEqual({});
  });

  it('credits the acting assignee, and whoever takes an open task', async () => {
    const sibling = await loginAsProfile(srv, 'profile-sibling', '2222');
    await complete('either', sibling);
    await complete('anyone', sibling);
    expect(await points('profile-sibling')).toBe(10);
    expect(await points('profile-kid')).toBe(0);
  });

  it('refuses a member who is not assigned', async () => {
    const kid = await loginAsProfile(srv, 'profile-kid', '1234');
    expect((await complete('sibling', kid)).status).toBe(403);
    expect((await complete('sibling', kid, { profileId: 'profile-sibling' })).status).toBe(403);
    expect((await rewardsNow()).accounts).toEqual({});
  });

  it('shows a task assigned from a list the profile does not have', async () => {
    const kid = await loginAsProfile(srv, 'profile-kid', '1234');
    const lists = (await call('GET', '/api/hub', kid)).body.todoLists;
    expect(lists.map((l: any) => [l.id, l.items.map((i: any) => i.id)])).toEqual([
      ['list-kids', ['kid']],
      ['list-home', ['elsewhere', 'either', 'daily', 'both', 'legacy', 'approval']],
    ]);
    expect((await call('PUT', '/api/hub', kid, { todoLists: lists })).status).toBe(200);
    const all = (await call('GET', '/api/hub', admin)).body.todoLists;
    expect(all[1].items).toHaveLength(8);
  });

  describe('paying once per cycle', () => {
    const act = (action: 'reopen' | 'reject' | 'approve', itemId: string, cookie: string, body: object = {}) =>
      call('POST', `/api/todos/list-home/items/${itemId}/${action}`, cookie, body);
    const stored = async (itemId: string) =>
      (await call('GET', '/api/hub', admin)).body.todoLists[1].items.find((i: any) => i.id === itemId);

    it('does not pay again after reopening, also not to somebody else', async () => {
      await complete('elsewhere', admin);
      await act('reopen', 'elsewhere', admin);
      const again = await complete('elsewhere', admin);
      expect(again.body).toMatchObject({ alreadyAwarded: true, pointsAwarded: 0 });
      expect(await points('profile-kid')).toBe(5);

      await complete('anyone', await loginAsProfile(srv, 'profile-sibling', '2222'));
      await act('reopen', 'anyone', admin);
      await complete('anyone', await loginAsProfile(srv, 'profile-kid', '1234'));
      expect(await points('profile-sibling')).toBe(5);
      expect(await points('profile-kid')).toBe(5);
    });

    it('does not pay again after a second approval or after rejecting a finished task', async () => {
      const kid = await loginAsProfile(srv, 'profile-kid', '1234');
      await complete('approval', kid);
      await act('approve', 'approval', admin);
      await act('reopen', 'approval', admin);
      await complete('approval', kid);
      expect((await act('approve', 'approval', admin)).body).toMatchObject({ alreadyAwarded: true });
      await act('reject', 'approval', admin);
      await complete('approval', admin);
      expect(await points('profile-kid')).toBe(5);
    });

    it('counts each member of an individual task separately', async () => {
      const kid = await loginAsProfile(srv, 'profile-kid', '1234');
      const sibling = await loginAsProfile(srv, 'profile-sibling', '2222');
      await complete('both', kid);
      await complete('both', sibling);
      await act('reopen', 'both', admin, { profileId: 'profile-kid' });
      await complete('both', kid);
      await act('reopen', 'both', admin);
      await complete('both', sibling);
      expect(await points('profile-kid')).toBe(5);
      expect(await points('profile-sibling')).toBe(5);
    });

    it('knows that a task finished before this was recorded has been paid', async () => {
      await act('reopen', 'legacy', admin);
      expect((await complete('legacy', admin)).body).toMatchObject({ alreadyAwarded: true });
      expect(await points('profile-kid')).toBe(0);
    });

    it('pays a daily task again in its next cycle, but once per day', async () => {
      await complete('daily', admin);
      await act('reopen', 'daily', admin);
      await complete('daily', admin);
      expect(await points('profile-kid')).toBe(5);
      expect((await stored('daily')).awards['*']).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it('pays whoever gets the credit first when nobody was credited before', async () => {
      await complete('either', admin);
      await act('reopen', 'either', admin);
      await complete('either', await loginAsProfile(srv, 'profile-kid', '1234'));
      expect(await points('profile-kid')).toBe(5);
    });

    it('keeps the record when a whole list is saved', async () => {
      await complete('elsewhere', admin);
      const lists = (await call('GET', '/api/hub', admin)).body.todoLists;
      for (const item of lists[1].items) delete item.awards;
      expect((await call('PUT', '/api/hub', admin, { todoLists: lists })).status).toBe(200);
      await act('reopen', 'elsewhere', admin);
      await complete('elsewhere', admin);
      expect(await points('profile-kid')).toBe(5);
    });
  });

  it('answers task actions with the lists the caller may see', async () => {
    const kid = await loginAsProfile(srv, 'profile-kid', '1234');
    const limited = await loginAsProfile(srv, 'profile-parent-limited', '5555');
    const seenBy = async (cookie: string) => (await call('GET', '/api/hub', cookie)).body.todoLists;
    const run = async (action: string, itemId: string, cookie: string) => {
      const res = await call('POST', `/api/todos/list-home/items/${itemId}/${action}`, cookie, {});
      expect(res.status).toBe(200);
      expect(res.body.todoLists).toEqual(await seenBy(cookie));
      expect(JSON.stringify(res.body.todoLists)).not.toContain('Aufgabe sibling');
    };
    await run('complete', 'approval', kid);
    await run('reopen', 'approval', kid);
    await run('complete', 'elsewhere', kid);
    await run('complete', 'elsewhere', kid);
    await run('complete', 'approval', kid);
    await run('reject', 'approval', limited);
    await run('complete', 'approval', kid);
    await run('approve', 'approval', limited);
  });

  it('removes a deleted profile from its tasks', async () => {
    expect((await call('DELETE', '/api/profiles/profile-sibling', admin)).status).toBe(200);
    const items = (await call('GET', '/api/hub', admin)).body.todoLists[1].items;
    const assigned = (id: string) => items.find((i: any) => i.id === id).assignedUserIds;
    expect(assigned('sibling')).toBeUndefined();
    expect(assigned('either')).toEqual(['profile-kid']);
  });
});
