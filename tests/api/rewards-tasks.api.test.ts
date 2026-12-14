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
      ['list-home', ['elsewhere', 'either']],
    ]);
    expect((await call('PUT', '/api/hub', kid, { todoLists: lists })).status).toBe(200);
    const all = (await call('GET', '/api/hub', admin)).body.todoLists;
    expect(all[1].items).toHaveLength(4);
  });

  it('removes a deleted profile from its tasks', async () => {
    expect((await call('DELETE', '/api/profiles/profile-sibling', admin)).status).toBe(200);
    const items = (await call('GET', '/api/hub', admin)).body.todoLists[1].items;
    const assigned = (id: string) => items.find((i: any) => i.id === id).assignedUserIds;
    expect(assigned('sibling')).toBeUndefined();
    expect(assigned('either')).toEqual(['profile-kid']);
  });
});
