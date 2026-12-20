import { describe, expect, it } from 'vitest';
import { createPendingActionStore, PENDING_ACTION_TTL_MS, type CalendarEventPayload } from '../../server/lib/agent/pendingActions';

const payload: CalendarEventPayload = {
  sourceId: 'cal-1',
  calendarName: 'Familie',
  title: 'Zahnarzt',
  start: '2026-12-21T14:00:00.000Z',
  end: '2026-12-21T15:00:00.000Z',
  allDay: false,
  timeZone: 'Europe/Berlin',
};

function store() {
  let now = 1_000_000;
  let n = 0;
  const s = createPendingActionStore({ now: () => now, generateId: () => `id-${(n += 1)}` });
  return { s, advance: (ms: number) => (now += ms) };
}

describe('pending actions', () => {
  it('expires after 120 seconds', () => {
    expect(PENDING_ACTION_TTL_MS).toBe(120_000);
    const { s, advance } = store();
    const a = s.create('sess-a', payload);
    expect(a.expiresAt - 1_000_000).toBe(120_000);
    advance(119_000);
    expect(s.peek(a.id, 'sess-a').state).toBe('open');
    advance(1_001);
    expect(s.peek(a.id, 'sess-a').state).toBe('gone');
    expect(s.take(a.id, 'sess-a').state).toBe('gone');
  });

  it('is bound to the session that asked: another one sees nothing', () => {
    const { s } = store();
    const a = s.create('sess-a', payload);
    expect(s.peek(a.id, 'sess-b').state).toBe('gone');
    expect(s.take(a.id, 'sess-b').state).toBe('gone');
    // ... and did not use it up
    expect(s.take(a.id, 'sess-a').state).toBe('open');
  });

  it('the first confirm wins, a double tap is "consumed"', () => {
    const { s } = store();
    const a = s.create('sess-a', payload);
    const first = s.take(a.id, 'sess-a');
    expect(first.state).toBe('open');
    expect(first.state === 'open' && first.action.payload.title).toBe('Zahnarzt');
    expect(s.take(a.id, 'sess-a').state).toBe('consumed');
    expect(s.peek(a.id, 'sess-a').state).toBe('consumed');
    // Someone else still learns nothing
    expect(s.take(a.id, 'sess-b').state).toBe('gone');
  });

  it('forgets the decision once the action would have expired anyway', () => {
    const { s, advance } = store();
    const a = s.create('sess-a', payload);
    s.take(a.id, 'sess-a');
    advance(PENDING_ACTION_TTL_MS + 1);
    expect(s.take(a.id, 'sess-a').state).toBe('gone');
  });

  it('an unknown id (restart) is gone', () => {
    const { s } = store();
    expect(s.take('nope', 'sess-a').state).toBe('gone');
  });

  it('clearAll drops every pending action', () => {
    const { s } = store();
    const a = s.create('sess-a', payload);
    s.create('sess-b', payload);
    expect(s.openCount()).toBe(2);
    expect(s.clearAll()).toBe(2);
    expect(s.take(a.id, 'sess-a').state).toBe('gone');
    expect(s.openCount()).toBe(0);
  });

  it('keeps at most three open proposals per session', () => {
    const { s } = store();
    const ids = [1, 2, 3, 4].map(() => s.create('sess-a', payload).id);
    expect(s.peek(ids[0], 'sess-a').state).toBe('gone');
    expect(s.peek(ids[3], 'sess-a').state).toBe('open');
    expect(s.openCount()).toBe(3);
  });
});
