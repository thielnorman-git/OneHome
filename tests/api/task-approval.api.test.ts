import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { feedbackTask } from '../helpers/feedbackFixtures.js';
import { createRewardsProfiles } from '../helpers/rewardsFixtures.js';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';

const PASSWORD = 'Approval!2026';
const KID = 'profile-kid';
const SIBLING = 'profile-sibling';
/** No `requiresApproval` on the task, as in data from before the default. */
const unset = { requiresApproval: undefined };
const each = { ...unset, assignmentMode: 'individual' };

describe('approval per task and who gets the points', () => {
  let srv: IsolatedServer;
  let admin: string;
  let parent: string;
  let kid: string;

  beforeEach(async () => {
    srv = await startIsolatedServer({
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: PASSWORD }),
        profiles: createRewardsProfiles(),
        hub: {
          shoppingList: [],
          todoLists: [
            {
              id: 'list',
              name: 'Familie',
              color: '#0ea5e9',
              items: [
                feedbackTask('default', [KID], unset),
                feedbackTask('direct', [KID], { requiresApproval: false }),
                feedbackTask('pointless', [KID], { ...unset, points: 0 }),
                feedbackTask('open', [], unset),
                feedbackTask('each', [KID, SIBLING], each),
              ],
            },
          ],
        },
      },
    });
    admin = await loginAsAdmin(srv, PASSWORD);
    parent = await loginAsProfile(srv, 'profile-parent', '4321');
    kid = await loginAsProfile(srv, KID, '1234');
  });

  afterEach(async () => {
    await srv?.stop();
  });

  const call = async (method: string, url: string, cookie: string, body?: unknown) => {
    const res = await fetch(`${srv.baseUrl}${url}`, {
      method,
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const act = (action: string, itemId: string, cookie: string, body: object = {}) =>
    call('POST', `/api/todos/list/items/${itemId}/${action}`, cookie, body);
  const rewards = async () => (await call('GET', '/api/rewards', admin)).body.rewards;
  const points = async () =>
    Object.fromEntries(
      Object.entries<any>((await rewards()).accounts)
        .map(([id, account]) => [id, account.points])
        .filter(([, value]) => value > 0)
    );
  const stored = async (itemId: string) =>
    (await call('GET', '/api/hub', admin)).body.todoLists[0].items.find((i: any) => i.id === itemId);

  it('holds a task with points until a parent approves it, unless the task says otherwise', async () => {
    expect((await act('complete', 'default', kid)).body).toMatchObject({ pendingApproval: true, pointsAwarded: 0 });
    expect(await points()).toEqual({});
    expect((await act('complete', 'direct', kid)).body).toMatchObject({ pendingApproval: false, pointsAwarded: 5 });
    expect((await act('complete', 'pointless', kid)).body).toMatchObject({ pendingApproval: false });
    expect((await act('approve', 'default', parent)).body).toMatchObject({
      awardedToProfileId: KID,
      pointsAwarded: 5,
    });
    expect(await points()).toEqual({ [KID]: 10 });
  });

  it('lets parents and admins pay anybody in the family, members only themselves', async () => {
    // Without a PIN a parent only has member rights
    const pinless = await loginAsProfile(srv, 'profile-parent-nopin');
    expect((await act('complete', 'open', kid, { awardTo: SIBLING })).body).toMatchObject({ pendingApproval: true });
    expect((await stored('open')).completedByProfileId).toBe(KID);
    expect((await act('approve', 'open', pinless, { awardTo: 'profile-parent-nopin' })).status).toBe(403);
    expect((await act('approve', 'open', parent, { awardTo: 'profile-nobody' })).status).toBe(400);
    expect(await points()).toEqual({});

    expect((await act('complete', 'direct', parent, { awardTo: SIBLING })).body).toMatchObject({
      awardedToProfileId: SIBLING,
      pointsAwarded: 5,
    });
    expect(await stored('direct')).toMatchObject({ completedByProfileId: SIBLING, completedByName: 'Ben Kind' });
    expect(await points()).toEqual({ [SIBLING]: 5 });
  });

  it('moves the points and the feedback to the recipient chosen at approval', async () => {
    await act('complete', 'default', kid);
    const res = await act('approve', 'default', admin, { awardTo: SIBLING });
    expect(res.body).toMatchObject({ awardedToProfileId: SIBLING, pointsAwarded: 5 });
    const item = await stored('default');
    expect(item).toMatchObject({ status: 'done', completedByProfileId: SIBLING });
    expect(Object.keys(item.reviews)).toEqual([SIBLING]);
    expect(await points()).toEqual({ [SIBLING]: 5 });

    // The task has paid for this cycle, whoever is named next
    await act('reopen', 'default', admin);
    expect((await act('complete', 'default', admin, { awardTo: KID })).body).toMatchObject({
      alreadyAwarded: true,
      pointsAwarded: 0,
    });
    await act('reject', 'default', admin);
    await act('complete', 'default', kid);
    expect((await act('approve', 'default', admin, { awardTo: KID })).body).toMatchObject({ alreadyAwarded: true });
    expect(await points()).toEqual({ [SIBLING]: 5 });
  });

  it('finishes without points and pays later if it is redone', async () => {
    const res = await act('complete', 'direct', parent, { awardTo: null });
    expect(res.body.pointsAwarded).toBe(0);
    expect(res.body).not.toHaveProperty('alreadyAwarded');
    expect(await stored('direct')).toMatchObject({ status: 'done' });
    expect((await rewards()).ledger).toEqual([]);

    await act('reopen', 'direct', parent);
    expect((await act('complete', 'direct', parent, { awardTo: KID })).body.pointsAwarded).toBe(5);

    await act('complete', 'default', kid);
    expect((await act('approve', 'default', parent, { awardTo: null })).body.pointsAwarded).toBe(0);
    expect((await stored('default')).reviews).toBeUndefined();
    expect(await points()).toEqual({ [KID]: 5 });
  });

  it('counts each share of a multi-member task once, whoever is paid for it', async () => {
    // Somebody else did Lina's share
    await act('complete', 'each', parent, { profileId: KID, awardTo: 'profile-parent' });
    let item = await stored('each');
    expect(item.completionsByUser[KID].status).toBe('done');
    expect(item.completionsByUser[SIBLING]).toBeUndefined();
    expect(await points()).toEqual({ 'profile-parent': 5 });

    await act('reopen', 'each', parent, { profileId: KID });
    expect((await act('complete', 'each', parent, { awardTo: KID })).body).toMatchObject({ alreadyAwarded: true });

    // Without points the share stays payable
    await act('complete', 'each', parent, { profileId: SIBLING, awardTo: null });
    await act('reopen', 'each', parent, { profileId: SIBLING });
    await act('complete', 'each', await loginAsProfile(srv, SIBLING, '2222'));
    expect((await act('approve', 'each', parent, { profileId: SIBLING })).body.pointsAwarded).toBe(5);
    item = await stored('each');
    expect(item.status).toBe('done');
    expect(await points()).toEqual({ 'profile-parent': 5, [SIBLING]: 5 });
  });

  it('offers templates that need approval', async () => {
    const { templates } = (await call('GET', '/api/rewards', admin)).body;
    expect(templates.filter((t: any) => !t.requiresApproval)).toEqual([]);
  });
});
