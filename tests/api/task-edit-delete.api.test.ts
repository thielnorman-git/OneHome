import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loginAsAdmin, loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestSettingsFixture, hashTestPin } from '../helpers/fixtures.js';
import { createFeedbackProfiles, feedbackTask } from '../helpers/feedbackFixtures.js';

const PASSWORD = 'TaskEditApi!2026';

describe('Task recurrence and deleting (API)', () => {
  let srv: IsolatedServer;
  let admin: string;

  beforeAll(async () => {
    const profiles = createFeedbackProfiles();
    const list = profiles.profiles as Array<Record<string, unknown>>;
    const parent = list.find((p) => p.id === 'profile-parent')!;
    list.push(
      { ...parent, id: 'profile-parent-nopin', name: 'Nils Eltern', pinHash: undefined },
      {
        ...parent,
        id: 'profile-parent-limited',
        name: 'Rita Eltern',
        pinHash: hashTestPin('5555'),
        assignedTodoListIds: ['list'],
      }
    );
    srv = await startIsolatedServer({
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: PASSWORD }),
        profiles,
        hub: {
          shoppingList: [],
          todoLists: [
            {
              id: 'list',
              name: 'Familie',
              color: '#0ea5e9',
              items: [
                feedbackTask('series', ['profile-kid'], { recurrence: 'daily', dueDate: '2026-12-20' }),
                feedbackTask('plain', ['profile-kid']),
                feedbackTask('old', ['profile-kid'], { recurrence: 'none' }),
              ],
            },
          ],
        },
      },
    });
    admin = await loginAsAdmin(srv, PASSWORD);
  });

  afterAll(async () => {
    await srv?.stop();
  });

  const request = (method: string, path: string, cookie?: string, body?: unknown) =>
    fetch(`${srv.baseUrl}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const storedItems = async () => (await (await request('GET', '/api/hub', admin)).json()).todoLists[0].items;
  const save = async (changes: Record<string, object>) => {
    const hub = await (await request('GET', '/api/hub', admin)).json();
    const items = hub.todoLists[0].items.map((it: { id: string }) => ({ ...it, ...changes[it.id] }));
    const res = await request('PUT', '/api/hub', admin, { todoLists: [{ ...hub.todoLists[0], items }] });
    expect(res.status).toBe(200);
    return storedItems();
  };

  it('stores every recurrence and the custom interval', async () => {
    for (const recurrence of ['daily', 'weekly', 'monthly', 'yearly', 'once']) {
      const [series] = await save({ series: { recurrence, recurrenceIntervalDays: 9 } });
      expect(series.recurrence).toBe(recurrence);
      expect(series.recurrenceIntervalDays).toBeUndefined();
    }
    const [custom] = await save({ series: { recurrence: 'custom', recurrenceIntervalDays: 14 } });
    expect(custom).toMatchObject({ recurrence: 'custom', recurrenceIntervalDays: 14 });
    const [clamped] = await save({ series: { recurrenceIntervalDays: 0 } });
    expect(clamped.recurrenceIntervalDays).toBe(1);
  });

  it('cleans changed values it does not know and leaves stored ones alone', async () => {
    const [series, , old] = await save({
      series: { recurrence: 'hourly', dueDate: 'tomorrow', timeOfDay: 'noon', recurrenceDays: [1, 9, 1] },
    });
    expect(series.recurrence).toBe('once');
    expect(series.dueDate).toBeUndefined();
    expect(series.timeOfDay).toBeUndefined();
    expect(series.recurrenceDays).toEqual([1]);
    expect(old.recurrence).toBe('none');
  });

  it('stores changed assignees and refuses unknown profiles', async () => {
    const [, both] = await save({
      plain: { assignedUserIds: ['profile-kid', 'profile-sibling'], assignmentMode: 'individual' },
    });
    expect(both).toMatchObject({ assignedUserIds: ['profile-kid', 'profile-sibling'], assignmentMode: 'individual' });
    const [, family] = await save({ plain: { assignedUserIds: [], assignedToProfileId: undefined } });
    expect(family.assignedUserIds).toBeUndefined();

    const hub = await (await request('GET', '/api/hub', admin)).json();
    const items = hub.todoLists[0].items.map((it: { id: string }) =>
      it.id === 'plain' ? { ...it, assignedUserIds: ['profile-nobody'] } : it
    );
    const res = await request('PUT', '/api/hub', admin, { todoLists: [{ ...hub.todoLists[0], items }] });
    expect(res.status).toBe(400);
    expect((await storedItems())[1].assignedUserIds).toBeUndefined();
  });

  it('lets parents with a PIN assign and delete, but no parent without one', async () => {
    const assign = async (cookie: string, ids: string[]) => {
      const hub = await (await request('GET', '/api/hub', cookie)).json();
      const items = hub.todoLists[0].items.map((it: { id: string }) =>
        it.id === 'old' ? { ...it, assignedUserIds: ids, points: 30 } : it
      );
      return (await request('PUT', '/api/hub', cookie, { todoLists: [{ ...hub.todoLists[0], items }] })).status;
    };
    const pinless = await loginAsProfile(srv, 'profile-parent-nopin');
    expect(await assign(pinless, ['profile-sibling'])).toBe(403);

    const parent = await loginAsProfile(srv, 'profile-parent', '4321');
    expect(await assign(parent, ['profile-sibling'])).toBe(200);
    const old = (await storedItems()).find((i: { id: string }) => i.id === 'old');
    expect(old).toMatchObject({ assignedUserIds: ['profile-sibling'], points: 30 });
    // Creating and deleting a task works the same way
    const hub = await (await request('GET', '/api/hub', parent)).json();
    const added = [...hub.todoLists[0].items, feedbackTask('by-parent', ['profile-kid'])];
    expect((await request('PUT', '/api/hub', parent, { todoLists: [{ ...hub.todoLists[0], items: added }] })).status).toBe(200);
    expect((await request('DELETE', '/api/todos/list/items/by-parent', parent)).status).toBe(200);
  });

  it('keeps a parent who is limited to some lists out of the others', async () => {
    const hub = await (await request('GET', '/api/hub', admin)).json();
    const garden = { id: 'garden', name: 'Garten', color: '#10b981', items: [feedbackTask('hedge', ['profile-kid'])] };
    expect((await request('PUT', '/api/hub', admin, { todoLists: [...hub.todoLists, garden] })).status).toBe(200);

    const limited = await loginAsProfile(srv, 'profile-parent-limited', '5555');
    const seen = (await (await request('GET', '/api/hub', limited)).json()).todoLists;
    expect(seen.map((l: { id: string }) => l.id)).toEqual(['list']);
    // Saving what it sees neither removes nor changes the other list
    expect((await request('PUT', '/api/hub', limited, { todoLists: seen })).status).toBe(200);
    expect((await request('DELETE', '/api/todos/garden/items/hedge', limited)).status).toBe(404);
    const after = (await (await request('GET', '/api/hub', admin)).json()).todoLists;
    expect(after.map((l: { id: string }) => l.id)).toEqual(['list', 'garden']);
    expect(after[1].items.map((i: { id: string }) => i.id)).toEqual(['hedge']);
  });

  it('refuses deleting for guests and members, then lets the admin delete the whole series', async () => {
    expect((await request('DELETE', '/api/todos/list/items/plain')).status).toBe(403);
    const kid = await loginAsProfile(srv, 'profile-kid', '1234');
    expect((await request('DELETE', '/api/todos/list/items/plain', kid)).status).toBe(403);
    expect(await storedItems()).toHaveLength(3);

    await save({ series: { recurrence: 'daily', dueDate: '2026-12-20' } });
    const res = await request('DELETE', '/api/todos/list/items/series', admin);
    expect(res.status).toBe(200);
    expect((await res.json()).todoLists[0].items.map((i: { id: string }) => i.id)).toEqual(['plain', 'old']);
    expect((await storedItems()).map((i: { id: string }) => i.id)).toEqual(['plain', 'old']);
    expect((await request('DELETE', '/api/todos/list/items/series', admin)).status).toBe(404);
  });
});
