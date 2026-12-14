import { describe, it, expect, vi, afterEach } from 'vitest';
import { createAdminSessionStore } from '../../server/adminSessions.js';

const MINUTE = 60_000;

describe('admin session store', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('expires each session on its own inactivity; activity extends only that session', () => {
    vi.useFakeTimers();
    const store = createAdminSessionStore(() => 30);
    const wall = store.issue();
    const phone = store.issue();

    vi.advanceTimersByTime(20 * MINUTE);
    store.touch(wall);
    vi.advanceTimersByTime(20 * MINUTE);

    expect(store.isValid(wall)).toBe(true);
    expect(store.isValid(phone)).toBe(false);
    expect(store.isExpired(phone)).toBe(true);
    // Touching an expired session does not revive it
    store.touch(phone);
    expect(store.isValid(phone)).toBe(false);
  });

  it('never accepts unknown or empty tokens, and 0 minutes disables the timeout', () => {
    vi.useFakeTimers();
    const store = createAdminSessionStore(() => 0);
    const token = store.issue();
    vi.advanceTimersByTime(365 * 24 * 60 * MINUTE);

    expect(store.isValid(token)).toBe(true);
    expect(store.isValid('')).toBe(false);
    expect(store.isValid('1')).toBe(false);
    expect(store.isExpired('1')).toBe(false);
    store.revoke(token);
    expect(store.isValid(token)).toBe(false);
  });
});
