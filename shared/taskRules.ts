/** Rules of a single task that server and UI must answer alike. */
import type { TodoItem } from './types.js';

/**
 * Whether a member's completion waits for a parent. Tasks with points do unless this was switched off
 * on the task; without points only an explicit `true` holds them.
 */
export function needsApproval(item: Pick<TodoItem, 'points' | 'requiresApproval'>): boolean {
  if (item.requiresApproval === false) return false;
  return Boolean(item.requiresApproval) || Number(item.points ?? 0) > 0;
}
