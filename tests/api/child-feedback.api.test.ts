import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture } from '../helpers/fixtures.js';
import { createFeedbackProfiles, feedbackTask } from '../helpers/feedbackFixtures.js';
import { readStored } from '../helpers/storeReader.js';
import { resetRecurringTasksForToday } from '../../server/rewardsStore.js';
import type { TodoItem, TodoList } from '../../shared/types.js';

// The server subprocess runs in Europe/Berlin (testServer.ts); `afterDays` below must count calendar days in the same
// zone, otherwise the "next reset" differs by a day on machines whose local date is another one around midnight
process.env.TZ = 'Europe/Berlin';

const PASSWORD = 'ChildFeedback!2026';
const SUGGESTIONS = '/api/shopping-suggestions';

interface Item {
  id: string;
  status?: string;
  assignedUserIds?: string[];
  temporaryAssignee?: { profileId: string; since: string };
  reviews?: Record<string, { status: string; at: string; byName: string }>;
}

async function setup(extraTasks: object[] = [], files: Record<string, unknown> = {}) {
  const srv = await startIsolatedServer({
    fixtures: {
      settings: createTestSettingsFixture({ adminPassword: PASSWORD }),
      profiles: createFeedbackProfiles(),
      files,
      hub: { shoppingList: [], todoLists: [{ id: 'list', name: 'Familie', color: '#0ea5e9', items: extraTasks }] },
    },
  });
  const cookies = {
    kid: await loginAsProfile(srv, 'profile-kid', '1234'),
    sibling: await loginAsProfile(srv, 'profile-sibling', '2222'),
    parent: await loginAsProfile(srv, 'profile-parent', '4321'),
    admin: await loginAsAdmin(srv, PASSWORD),
    guest: '',
  };
  const call = async (who: keyof typeof cookies, url: string, method = 'GET', body?: unknown) => {
    const res = await fetch(`${srv.baseUrl}${url}`, {
      method,
      headers: { Cookie: cookies[who], ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  return { srv, cookies, call };
}

describe('task reviews for children', () => {
  let ctx: Awaited<ReturnType<typeof setup>>;

  beforeAll(async () => {
    ctx = await setup([
      feedbackTask('single', ['profile-kid']),
      feedbackTask('open', []),
      feedbackTask('each', ['profile-kid', 'profile-sibling'], { assignmentMode: 'individual' }),
      feedbackTask('first', ['profile-kid', 'profile-sibling'], { assignmentMode: 'first_wins' }),
      feedbackTask('plain', ['profile-kid'], { requiresApproval: false }),
      feedbackTask('daily', [], { recurrence: 'daily' }),
      feedbackTask('weekly', [], { recurrence: 'weekly', recurrenceDays: [6] }),
      feedbackTask('mine', ['profile-kid'], { recurrence: 'daily' }),
      // Rejected on an earlier day and never redone
      feedbackTask('overdue', ['profile-kid'], {
        recurrence: 'daily',
        temporaryAssignee: { profileId: 'profile-kid', since: '2020-01-01' },
      }),
    ]);
  });

  afterAll(async () => {
    await ctx?.srv.stop();
  });

  const act = (who: 'kid' | 'sibling' | 'parent' | 'admin' | 'guest', task: string, action: string, body: object = {}) =>
    ctx.call(who, `/api/todos/list/items/${task}/${action}`, 'POST', body);
  const task = async (id: string): Promise<Item> => {
    const res = await ctx.call('admin', '/api/hub');
    const hub = res.body.hub ?? res.body;
    return (hub.todoLists as Array<{ items: Item[] }>).flatMap((l) => l.items).find((i) => i.id === id)!;
  };

  it('lets only parents and admins approve or reject', async () => {
    await act('kid', 'single', 'complete');
    for (const who of ['kid', 'sibling', 'guest'] as const) {
      expect((await act(who, 'single', 'approve')).status).toBe(403);
      expect((await act(who, 'single', 'reject')).status).toBe(403);
    }
    expect((await task('single')).reviews?.['profile-kid']).toMatchObject({ status: 'submitted', byName: 'Lina Kind' });
  });

  it('reopens a rejected task, keeps the assignee and says who rejected it', async () => {
    expect((await act('parent', 'single', 'reject')).status).toBe(200);
    const item = await task('single');
    expect(item.status).toBe('open');
    expect(item.assignedUserIds).toEqual(['profile-kid']);
    expect(item.reviews?.['profile-kid']).toMatchObject({ status: 'rejected', byName: 'Paula Eltern' });
  });

  it('follows a new hand-in through to the approval, also by an admin session', async () => {
    await act('kid', 'single', 'complete');
    expect((await task('single')).reviews?.['profile-kid'].status).toBe('submitted');
    await act('admin', 'single', 'approve');
    expect((await task('single')).reviews?.['profile-kid']).toMatchObject({ status: 'approved', byName: 'Admin' });
  });

  it('assigns a rejected open-to-all task to the child who did it', async () => {
    await act('kid', 'open', 'complete', { profileId: 'profile-sibling' });
    await act('parent', 'open', 'reject');
    const item = await task('open');
    expect(item.assignedUserIds).toEqual(['profile-kid']);
    expect(item.reviews).toMatchObject({ 'profile-kid': { status: 'rejected' } });
    expect(item.reviews?.['profile-sibling']).toBeUndefined();
    expect((await act('sibling', 'open', 'complete')).status).toBe(403);
  });

  /** What the scheduled reset makes of the stored task `days` from now. */
  const afterDays = (item: Item, days: number): Item => {
    const list = { id: 'list', name: 'Familie', color: '#0ea5e9', items: [item as unknown as TodoItem] };
    const now = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    return resetRecurringTasksForToday([list as TodoList], now).lists[0].items[0] as unknown as Item;
  };

  it('returns a rejected recurring open-to-all task to everyone at the next reset', async () => {
    for (const id of ['daily', 'weekly']) {
      await act('kid', id, 'complete');
      await act('parent', id, 'reject');
      const rejected = await task(id);
      expect(rejected.assignedUserIds).toEqual(['profile-kid']);
      expect(rejected.temporaryAssignee?.profileId).toBe('profile-kid');
      expect((await act('sibling', id, 'complete')).status).toBe(403);

      // Not redone at all, and redone plus approved: both open up again
      expect(afterDays(rejected, 0).assignedUserIds).toEqual(['profile-kid']);
      expect(afterDays(rejected, 7).assignedUserIds).toBeUndefined();
      await act('kid', id, 'complete');
      expect(afterDays(await task(id), 7).assignedUserIds).toEqual(['profile-kid']); // still waiting for review
      await act('parent', id, 'approve');
      const reset = afterDays(await task(id), 7);
      expect(reset).toMatchObject({ status: 'open' });
      expect(reset.assignedUserIds).toBeUndefined();
      expect(reset.temporaryAssignee).toBeUndefined();
    }
  });

  it('keeps an original assignee of a recurring task and releases an overdue temporary one', async () => {
    await act('kid', 'mine', 'complete');
    await act('parent', 'mine', 'reject');
    const mine = await task('mine');
    expect(mine.temporaryAssignee).toBeUndefined();
    expect(afterDays(mine, 7).assignedUserIds).toEqual(['profile-kid']);
    expect((await task('open')).temporaryAssignee).toBeUndefined(); // one-off tasks stay with the child

    const overdue = await task('overdue');
    expect(overdue.assignedUserIds).toBeUndefined();
    expect(overdue.temporaryAssignee).toBeUndefined();
  });

  it('reviews each member of a shared task separately', async () => {
    await act('kid', 'each', 'complete');
    await act('sibling', 'each', 'complete');
    await act('parent', 'each', 'reject', { profileId: 'profile-kid' });
    await act('parent', 'each', 'approve', { profileId: 'profile-sibling' });
    const item = await task('each');
    expect(item.reviews).toMatchObject({
      'profile-kid': { status: 'rejected' },
      'profile-sibling': { status: 'approved' },
    });
    expect(item.assignedUserIds).toEqual(['profile-kid', 'profile-sibling']);
  });

  it('keeps both assignees of a first-come task', async () => {
    await act('sibling', 'first', 'complete');
    await act('parent', 'first', 'reject');
    const item = await task('first');
    expect(item.assignedUserIds).toEqual(['profile-kid', 'profile-sibling']);
    expect(Object.keys(item.reviews ?? {})).toEqual(['profile-sibling']);
  });

  it('writes no review without approval and drops it when a hand-in is withdrawn', async () => {
    await act('kid', 'plain', 'complete');
    expect((await task('plain')).reviews).toBeUndefined();
    await act('kid', 'single', 'reopen'); // already done: only parents may reopen
    await act('parent', 'single', 'reopen');
    expect((await task('single')).reviews).toBeUndefined();
    await act('kid', 'single', 'complete');
    await act('kid', 'single', 'reopen');
    expect((await task('single')).reviews).toBeUndefined();
  });

  it('ignores reviews sent with a whole-list save', async () => {
    const forged = { 'profile-kid': { status: 'approved', at: new Date().toISOString(), byName: 'Paula Eltern' } };
    const before = (await task('open')).reviews;
    for (const who of ['kid', 'admin'] as const) {
      const hub = (await ctx.call('admin', '/api/hub')).body;
      const todoLists = (hub.hub ?? hub).todoLists as Array<{ items: Array<Item> }>;
      for (const item of todoLists[0].items) item.reviews = forged;
      expect((await ctx.call(who, '/api/hub', 'PUT', { todoLists })).status).toBe(200);
      expect((await task('open')).reviews).toEqual(before);
      expect((await task('plain')).reviews).toBeUndefined();
    }
  });

  it('signals open clients without sending data', async () => {
    const abort = new AbortController();
    const stream = await fetch(`${ctx.srv.baseUrl}/api/events`, { signal: abort.signal });
    const reader = stream.body!.getReader();
    let received = '';
    const waiting = (async () => {
      while (!/event: hub-changed\ndata: .*\n/.test(received)) {
        const { value, done } = await reader.read();
        if (done) break;
        received += new TextDecoder().decode(value);
      }
    })();
    await act('kid', 'single', 'complete');
    await waiting;
    abort.abort();
    expect(received).toContain('event: hub-changed\ndata: {}\n\n');
  });
});

describe('suggestion decisions for children', () => {
  let ctx: Awaited<ReturnType<typeof setup>>;
  const day = 24 * 60 * 60 * 1000;

  beforeAll(async () => {
    // A file of the previous version: open suggestions only, no `decisions`
    ctx = await setup([], {
      'shopping-suggestions.json': {
        suggestions: [
          {
            id: 'old-1',
            name: 'Kakao',
            profileId: 'profile-kid',
            profileName: 'Lina Kind',
            createdAt: new Date(Date.now() - 3 * day).toISOString(),
          },
        ],
      },
    });
  });

  afterAll(async () => {
    await ctx?.srv.stop();
  });

  const suggest = async (name: string) =>
    (await ctx.call('kid', SUGGESTIONS, 'POST', { name })).body.suggestions.find(
      (s: { name: string }) => s.name === name
    ).id as string;
  const decisionsOf = async (who: 'kid' | 'sibling' | 'parent') =>
    (await ctx.call(who, SUGGESTIONS)).body.decisions as Array<Record<string, string>>;

  it('loads an old file without decisions and keeps its suggestions', async () => {
    const res = await ctx.call('kid', SUGGESTIONS);
    expect(res.status).toBe(200);
    expect(res.body.suggestions.map((s: { name: string }) => s.name)).toEqual(['Kakao']);
    expect(res.body.decisions).toEqual([]);
  });

  it('records rejections and approvals of parents for that child only', async () => {
    await ctx.call('parent', `${SUGGESTIONS}/old-1`, 'DELETE');
    const limo = await suggest('Limo');
    await ctx.call('parent', `${SUGGESTIONS}/${limo}/approve`, 'POST', { name: 'Apfelschorle' });

    expect(await decisionsOf('kid')).toMatchObject([
      { name: 'Limo', listedAs: 'Apfelschorle', status: 'approved', byName: 'Paula Eltern' },
      { name: 'Kakao', status: 'rejected', byName: 'Paula Eltern' },
    ]);
    expect(await decisionsOf('sibling')).toEqual([]);
    expect(await decisionsOf('parent')).toEqual([]);
    expect((await ctx.call('parent', SUGGESTIONS)).body.suggestions).toEqual([]);
  });

  it('records nothing when a child withdraws or a child tries to decide', async () => {
    const chips = await suggest('Chips');
    expect((await ctx.call('sibling', `${SUGGESTIONS}/${chips}`, 'DELETE')).status).toBe(404);
    expect((await ctx.call('kid', `${SUGGESTIONS}/${chips}/approve`, 'POST')).status).toBe(403);
    await ctx.call('kid', `${SUGGESTIONS}/${chips}`, 'DELETE');
    expect((await decisionsOf('kid')).map((d) => d.name)).toEqual(['Limo', 'Kakao']);
  });

  it('keeps at most 20 decisions per child and none older than 14 days', async () => {
    for (let i = 0; i < 21; i++) {
      const id = await suggest(`Artikel ${i}`);
      await ctx.call('admin', `${SUGGESTIONS}/${id}`, 'DELETE');
    }
    const kept = await decisionsOf('kid');
    expect(kept).toHaveLength(20);
    expect(kept[0]).toMatchObject({ name: 'Artikel 20', byName: 'Admin' });
    const stored = readStored<{ decisions: unknown[] }>(ctx.srv.dataDir, 'shopping-suggestions.json');
    expect(stored.decisions).toHaveLength(20);
  });
});
