import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createRewardsHub, createRewardsProfiles } from '../helpers/rewardsFixtures.js';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';

const PASSWORD = 'Reset!2026';
const WINDOW_SECONDS = 2;
const sleepPastWindow = () => new Promise((r) => setTimeout(r, WINDOW_SECONDS * 1000 + 400));

// Own server: the confirmation window is shortened so the step-up can run out.
describe('admin reset of rewards and tasks', () => {
  let srv: IsolatedServer;

  beforeAll(async () => {
    srv = await startIsolatedServer({
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: PASSWORD }),
        profiles: createRewardsProfiles(),
        hub: createRewardsHub(),
      },
      env: { ONEHOME_STEP_UP_SECONDS: String(WINDOW_SECONDS) },
    });
  });

  afterAll(async () => {
    await srv?.stop();
  });

  const call = async (method: string, url: string, cookie?: string, body?: unknown) => {
    const res = await fetch(`${srv.baseUrl}${url}`, {
      method,
      headers: { ...(cookie ? { Cookie: cookie } : {}), 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as any };
  };
  const taskCount = async (admin: string) => {
    const hub = (await call('GET', '/api/hub', admin)).body;
    const lists = (hub.hub?.todoLists ?? hub.todoLists) as Array<{ items: unknown[] }>;
    return lists.reduce((sum, l) => sum + l.items.length, 0);
  };

  it('needs the admin session, a fresh confirmation and the exact confirm word', async () => {
    const parent = await loginAsProfile(srv, 'profile-parent', '4321');
    expect((await call('POST', '/api/admin/reset/rewards', parent, { confirm: 'rewards' })).status).toBe(403);
    expect((await call('POST', '/api/admin/reset/rewards', undefined, { confirm: 'rewards' })).status).toBe(403);

    const admin = await loginAsAdmin(srv, PASSWORD);
    const noWord = await call('POST', '/api/admin/reset/rewards', admin, {});
    expect(noWord.status).toBe(400);
    expect((await call('POST', '/api/admin/reset/tasks', admin, { confirm: 'rewards' })).status).toBe(400);
    // `all` needs its own word, so the harmless word cannot delete tasks
    expect((await call('POST', '/api/admin/reset/tasks', admin, { mode: 'all', confirm: 'tasks' })).status).toBe(400);

    await sleepPastWindow();
    const stale = await call('POST', '/api/admin/reset/rewards', admin, { confirm: 'rewards' });
    expect(stale.status).toBe(403);
    expect(stale.body.code).toBe('step_up_required');
  });

  it('resets earned rewards but keeps pool and chests', async () => {
    const admin = await loginAsAdmin(srv, PASSWORD);
    await call('POST', '/api/rewards/points/adjust', admin, { profileId: 'profile-kid', delta: 50 });
    const before = (await call('GET', '/api/rewards', admin)).body.rewards;
    expect(before.accounts['profile-kid'].points).toBe(50);

    const res = await call('POST', '/api/admin/reset/rewards', admin, { confirm: 'rewards' });
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);

    const after = (await call('GET', '/api/rewards', admin)).body.rewards;
    expect(Object.keys(after.accounts)).toHaveLength(0);
    expect(after.vouchers).toHaveLength(0);
    expect(after.rewards.map((r: { id: string }) => r.id)).toEqual(before.rewards.map((r: { id: string }) => r.id));
    expect(after.chests).toEqual(before.chests);
  });

  it('resets task progress and keeps the tasks; "all" empties the lists but keeps them', async () => {
    const admin = await loginAsAdmin(srv, PASSWORD);
    const before = await taskCount(admin);
    expect(before).toBeGreaterThan(0);

    const progress = await call('POST', '/api/admin/reset/tasks', admin, { mode: 'progress', confirm: 'tasks' });
    expect(progress.status).toBe(200);
    expect(progress.body.tasks).toBe(before);
    expect(await taskCount(admin)).toBe(before);
    const hub = (await call('GET', '/api/hub', admin)).body;
    const items = ((hub.hub?.todoLists ?? hub.todoLists) as Array<{ items: Array<{ done?: boolean }> }>).flatMap((l) => l.items);
    expect(items.every((i) => !i.done)).toBe(true);

    const all = await call('POST', '/api/admin/reset/tasks', admin, { mode: 'all', confirm: 'tasks-all' });
    expect(all.status).toBe(200);
    expect(await taskCount(admin)).toBe(0);
    const lists = ((await call('GET', '/api/hub', admin)).body.hub?.todoLists ?? (await call('GET', '/api/hub', admin)).body.todoLists) as unknown[];
    expect(lists.length).toBeGreaterThan(0);
  });
});