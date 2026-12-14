import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createRewardsHub, createRewardsProfiles } from '../helpers/rewardsFixtures.js';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';

const PASSWORD = 'Visibility!2026';
const KID = 'profile-kid';
const SIBLING = 'profile-sibling';

describe('rewards: public progress, private vault', () => {
  let srv: IsolatedServer;
  let admin: string;
  let kid: string;
  let sibling: string;

  const call = async (method: string, url: string, cookie?: string, body?: unknown) => {
    const res = await fetch(`${srv.baseUrl}${url}`, {
      method,
      headers: { ...(cookie ? { Cookie: cookie } : {}), 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const rewardsFor = async (cookie: string) => (await call('GET', '/api/rewards', cookie)).body.rewards;

  /** Nothing of anybody else than `own` may be in a member's copy of the rewards data. */
  const expectPrivateVault = (rewards: any, own: string) => {
    for (const list of [rewards.vouchers, rewards.ledger, rewards.bonusChests]) {
      expect(list.filter((entry: any) => entry.profileId !== own)).toEqual([]);
    }
    for (const [id, account] of Object.entries<any>(rewards.accounts)) {
      if (id === own) continue;
      const { currentStreak, ...rest } = account;
      expect(Object.keys(rest).sort()).toEqual(['chestsOpened', 'points', 'profileId']);
      if (currentStreak !== undefined) expect(currentStreak).toBeGreaterThan(0);
    }
  };

  beforeAll(async () => {
    srv = await startIsolatedServer({
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: PASSWORD }),
        profiles: createRewardsProfiles(),
        hub: createRewardsHub(),
      },
    });
    admin = await loginAsAdmin(srv, PASSWORD);
    kid = await loginAsProfile(srv, KID, '1234');
    sibling = await loginAsProfile(srv, SIBLING, '2222');
    for (const profileId of [KID, SIBLING]) {
      await call('POST', '/api/rewards/points/adjust', admin, { profileId, delta: 300, reason: `Start ${profileId}` });
    }
    await call('POST', '/api/rewards/direct/redeem', sibling, { rewardId: 'rew-dinner-choice' });
    await call('POST', '/api/rewards/chests/open', sibling, { chestId: 'chest-bronze' });
    await call('POST', '/api/rewards/streak/adjust', admin, { profileId: SIBLING, currentStreak: 3 });
  });

  afterAll(async () => {
    await srv?.stop();
  });

  it('shows a child the own vault and only points, opened chests and streak of others', async () => {
    const own = await rewardsFor(sibling);
    expectPrivateVault(own, SIBLING);
    expect(own.vouchers).toHaveLength(2);
    expect(own.ledger).toHaveLength(3);

    const other = await rewardsFor(kid);
    expectPrivateVault(other, KID);
    expect(other.vouchers).toEqual([]);
    expect(other.ledger.map((e: any) => e.reason)).toEqual([`Start ${KID}`]);
    expect(other.accounts[SIBLING]).toEqual({ profileId: SIBLING, points: 180, chestsOpened: 1, currentStreak: 3 });
    // Without a streak there is no field that could be shown as 0
    expect((await rewardsFor(sibling)).accounts[KID]).toEqual({ profileId: KID, points: 300, chestsOpened: 0 });
    expect(JSON.stringify(other)).not.toContain(`Start ${SIBLING}`);
    // The family settings the chest view needs stay complete
    expect(other.chests.length).toBeGreaterThan(0);
    expect(other.rewards.length).toBeGreaterThan(0);
  });

  it('gives admins and parents with a PIN everything, a parent without PIN only member rights', async () => {
    for (const cookie of [admin, await loginAsProfile(srv, 'profile-parent', '4321')]) {
      const all = await rewardsFor(cookie);
      expect(all.vouchers.filter((v: any) => v.profileId === SIBLING)).toHaveLength(2);
      expect(all.ledger.length).toBeGreaterThanOrEqual(4);
      expect(all.accounts[SIBLING]).toHaveProperty('completedDaysHistory');
    }
    const pinless = await rewardsFor(await loginAsProfile(srv, 'profile-parent-nopin'));
    expectPrivateVault(pinless, 'profile-parent-nopin');
    expect(pinless.vouchers).toEqual([]);
  });

  it('filters the rewards that come with a member action', async () => {
    const redeemed = await call('POST', '/api/rewards/direct/redeem', kid, { rewardId: 'rew-screen-30' });
    const opened = await call('POST', '/api/rewards/chests/open', kid, { chestId: 'chest-bronze' });
    const completed = await call('POST', '/api/todos/list-home/items/elsewhere/complete', kid, {});
    await call('POST', '/api/todos/list-home/items/approval/complete', kid, {});
    // Only a submission still waiting for approval can be taken back by a child
    const reopened = await call('POST', '/api/todos/list-home/items/approval/reopen', kid, {});
    for (const res of [redeemed, opened, completed, reopened]) {
      expect(res.status).toBe(200);
      expectPrivateVault(res.body.rewards, KID);
    }
    expect(opened.body.rewards.accounts[KID].chestsOpened).toBe(1);
  });
});
