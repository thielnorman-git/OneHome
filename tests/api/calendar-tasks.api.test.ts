import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { loginAsProfile, startIsolatedServer, type IsolatedServer } from '../helpers/testServer.js';
import { createTestProfilesFixture, createTestSettingsFixture } from '../helpers/fixtures.js';
import { feedbackTask } from '../helpers/feedbackFixtures.js';

/**
 * The calendar builds its task entries from `GET /api/hub`. A profile with the task module gets the
 * open task with its plain `YYYY-MM-DD` due date (no time zone shift possible); a profile whose task
 * module is locked gets no list at all.
 */
describe('tasks reach the calendar only for profiles that hold the task module', () => {
  let srv: IsolatedServer;
  const today = new Date().toLocaleDateString('sv-SE');

  beforeAll(async () => {
    const profiles = createTestProfilesFixture();
    const kid = profiles.profiles.find((p) => p.id === 'profile-kid') as Record<string, any>;
    const sibling = {
      ...kid,
      id: 'profile-locked',
      name: 'Ben Gesperrt',
      permissions: { ...kid.permissions, canViewTodos: false },
    };
    profiles.profiles.push(sibling as never);
    srv = await startIsolatedServer({
      fixtures: {
        settings: createTestSettingsFixture({ adminPassword: 'CalTasks!2026' }),
        profiles,
        hub: {
          shoppingList: [],
          todoLists: [
            {
              id: 'list',
              name: 'Familie',
              color: '#0ea5e9',
              items: [feedbackTask('due', [], { dueDate: today, points: 0, requiresApproval: false })],
            },
          ],
        },
      },
    });
  });

  afterAll(async () => {
    await srv?.stop();
  });

  it('delivers the open task with its due date to a profile with the module', async () => {
    const cookie = await loginAsProfile(srv, 'profile-kid', '1234');
    const hub = await request(srv.baseUrl).get('/api/hub').set('Cookie', cookie);
    expect(hub.status).toBe(200);
    const item = hub.body.todoLists[0].items.find((i: { id: string }) => i.id === 'due');
    expect(item.dueDate).toBe(today);
    expect(item.done).not.toBe(true);
  });

  it('does not leak any task to a profile with a locked task module', async () => {
    const cookie = await loginAsProfile(srv, 'profile-locked', '1234');
    const hub = await request(srv.baseUrl).get('/api/hub').set('Cookie', cookie);
    expect(hub.status).toBe(200);
    expect(hub.body.todoLists).toEqual([]);
    expect(JSON.stringify(hub.body)).not.toContain('Aufgabe due');
  });
});
