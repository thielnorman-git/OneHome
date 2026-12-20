/**
 * Pending actions: what the agent proposes but only a tap may execute (today: creating a calendar event).
 * In memory only, so a restart drops them (clients then get 410). Bound to the session that asked.
 * `take` is synchronous: the first confirm wins, a second one sees the tombstone and gets 409.
 */
import { randomUUID } from 'node:crypto';

export const PENDING_ACTION_TTL_MS = 120_000;
const MAX_OPEN_PER_SESSION = 3;

export interface CalendarEventPayload {
  sourceId: string;
  calendarName: string;
  title: string;
  /** UTC ISO for timed events, YYYY-MM-DD for all-day. */
  start: string;
  end: string;
  allDay: boolean;
  /** Zone the event is shown and stored in. */
  timeZone: string;
}

export interface PendingAction {
  id: string;
  sessionKey: string;
  kind: 'create_calendar_event';
  payload: CalendarEventPayload;
  expiresAt: number;
}

export type PendingLookup =
  | { state: 'open'; action: PendingAction }
  /** Already confirmed or discarded: 409. */
  | { state: 'consumed' }
  /** Unknown, expired, lost in a restart or someone else's: 410. */
  | { state: 'gone' };

export interface PendingActionStore {
  create(sessionKey: string, payload: CalendarEventPayload): PendingAction;
  /** Looks without consuming. */
  peek(id: string, sessionKey: string): PendingLookup;
  /** Consumes an open action; every later call for the same id reports `consumed`. */
  take(id: string, sessionKey: string): PendingLookup;
  clearAll(): number;
  openCount(): number;
}

export function createPendingActionStore(
  options: { ttlMs?: number; now?: () => number; generateId?: () => string } = {}
): PendingActionStore {
  const ttlMs = options.ttlMs ?? PENDING_ACTION_TTL_MS;
  const now = options.now ?? Date.now;
  const generateId = options.generateId ?? randomUUID;
  const open = new Map<string, PendingAction>();
  // id -> session and end of the tombstone (the TTL of the action), for the 409 on a double tap
  const consumed = new Map<string, { sessionKey: string; until: number }>();

  function prune(): void {
    const t = now();
    for (const [id, action] of open) if (action.expiresAt <= t) open.delete(id);
    for (const [id, tomb] of consumed) if (tomb.until <= t) consumed.delete(id);
  }

  function lookup(id: string, sessionKey: string, consume: boolean): PendingLookup {
    prune();
    const action = open.get(id);
    if (action) {
      if (action.sessionKey !== sessionKey) return { state: 'gone' };
      if (consume) {
        open.delete(id);
        consumed.set(id, { sessionKey, until: action.expiresAt });
      }
      return { state: 'open', action };
    }
    const tomb = consumed.get(id);
    if (tomb && tomb.sessionKey === sessionKey) return { state: 'consumed' };
    return { state: 'gone' };
  }

  return {
    create(sessionKey, payload) {
      prune();
      const mine = [...open.values()].filter((a) => a.sessionKey === sessionKey);
      // Oldest first (Map keeps insertion order): a fourth proposal replaces the first
      while (mine.length >= MAX_OPEN_PER_SESSION) {
        const oldest = mine.shift()!;
        open.delete(oldest.id);
      }
      const action: PendingAction = {
        id: generateId(),
        sessionKey,
        kind: 'create_calendar_event',
        payload,
        expiresAt: now() + ttlMs,
      };
      open.set(action.id, action);
      return action;
    },
    peek: (id, sessionKey) => lookup(id, sessionKey, false),
    take: (id, sessionKey) => lookup(id, sessionKey, true),
    clearAll() {
      const n = open.size;
      open.clear();
      consumed.clear();
      return n;
    },
    openCount() {
      prune();
      return open.size;
    },
  };
}
