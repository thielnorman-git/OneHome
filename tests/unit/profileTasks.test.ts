import { describe, expect, it } from 'vitest';
import { countProfileTasks } from '../../src/profileTasks';
import type { TodoList } from '../../shared/types';

const item = (id: string, extra: Record<string, unknown> = {}) =>
  ({ id, title: id, done: false, recurrence: 'once', ...extra }) as unknown as TodoList['items'][number];
const list = (id: string, items: TodoList['items']) => ({ id, name: id, color: '#000', items }) as unknown as TodoList;

describe('countProfileTasks', () => {
  const kid = { id: 'kid', assignedTodoListIds: [] as string[] };

  it('zählt nur Aufgaben, die dem Profil zugewiesen sind', () => {
    const lists = [
      list('l', [
        item('a', { assignedUserIds: ['kid'] }),
        item('b', { assignedToProfileId: 'kid' }),
        item('c', { assignedUserIds: ['other'] }),
        item('d'),
      ]),
    ];
    expect(countProfileTasks(kid, lists)).toEqual({ total: 2, done: 0, open: 2 });
  });

  it('Aufgaben ohne Zuweisung zählen über die zugewiesene Liste', () => {
    const lists = [list('l', [item('d'), item('e')])];
    expect(countProfileTasks({ id: 'kid', assignedTodoListIds: ['l'] }, lists).open).toBe(2);
  });

  it('erledigte und auf Freigabe wartende Aufgaben sind nicht offen', () => {
    const lists = [
      list('l', [
        item('a', { assignedUserIds: ['kid'], done: true }),
        item('b', { assignedUserIds: ['kid'], completionsByUser: { kid: { status: 'pending_approval' } } }),
        item('c', { assignedUserIds: ['kid'], completionsByUser: { kid: { status: 'done' } } }),
        item('d', { assignedUserIds: ['kid'] }),
      ]),
    ];
    expect(countProfileTasks(kid, lists)).toEqual({ total: 4, done: 3, open: 1 });
  });

  it('kommt mit fehlenden Listen zurecht', () => {
    expect(countProfileTasks(kid, undefined)).toEqual({ total: 0, done: 0, open: 0 });
  });
});
