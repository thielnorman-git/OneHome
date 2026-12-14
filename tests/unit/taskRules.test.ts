import { describe, expect, it } from 'vitest';
import { rememberPaidCompletions } from '../../server/rewardsStore.js';
import { needsApproval } from '../../shared/taskRules.js';
import type { TodoItem } from '../../shared/types.js';

describe('approval default', () => {
  it('holds tasks with points unless it was switched off', () => {
    expect(needsApproval({ points: 5 })).toBe(true);
    expect(needsApproval({ points: 5, requiresApproval: true })).toBe(true);
    expect(needsApproval({ points: 5, requiresApproval: false })).toBe(false);
  });

  it('holds tasks without points only when asked to', () => {
    expect(needsApproval({ points: 0 })).toBe(false);
    expect(needsApproval({})).toBe(false);
    expect(needsApproval({ points: 0, requiresApproval: true })).toBe(true);
  });
});

describe('a share finished without points', () => {
  it('is not recorded as paid when the task is reopened', () => {
    const item = {
      id: 't',
      title: 'T',
      done: false,
      points: 5,
      assignedUserIds: ['a', 'b'],
      assignmentMode: 'individual',
      completionsByUser: {
        a: { status: 'done', completedAt: '2026-12-14T10:00:00.000Z', unpaid: true },
        b: { status: 'done', completedAt: '2026-12-14T10:00:00.000Z' },
      },
    } as unknown as TodoItem;
    rememberPaidCompletions(item);
    expect(Object.keys(item.awards ?? {})).toEqual(['b']);
  });
});
