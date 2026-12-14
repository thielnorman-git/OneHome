import crypto from 'node:crypto';

/**
 * In-memory admin sessions, one per device/browser. Each password unlock issues its own token, so
 * unlocking on a phone does not end the session on the wall display. Lost on server restart.
 */
export interface AdminSessionStore {
  /** Creates a new session and returns its token. */
  issue(): string;
  /** True only for a known token that has not passed the inactivity timeout. */
  isValid(token: string): boolean;
  /** True for a known token whose inactivity timeout has passed. */
  isExpired(token: string): boolean;
  /** Records activity on a valid session. */
  touch(token: string): void;
  revoke(token: string): void;
  /** Ends every session except `keepToken` (used after a password change). */
  revokeOthers(keepToken: string): void;
}

export function createAdminSessionStore(getTimeoutMinutes: () => number): AdminSessionStore {
  const lastActivityByToken = new Map<string, number>();

  const isExpired = (token: string): boolean => {
    const lastActivity = lastActivityByToken.get(token);
    if (lastActivity === undefined) return false;
    const mins = getTimeoutMinutes();
    return mins > 0 && Date.now() - lastActivity > mins * 60_000;
  };

  const isValid = (token: string): boolean => lastActivityByToken.has(token) && !isExpired(token);

  return {
    issue() {
      // Drop abandoned sessions so the map cannot grow without bound
      for (const token of lastActivityByToken.keys()) {
        if (isExpired(token)) lastActivityByToken.delete(token);
      }
      const token = crypto.randomBytes(32).toString('hex');
      lastActivityByToken.set(token, Date.now());
      return token;
    },
    isValid,
    isExpired,
    touch(token) {
      if (isValid(token)) lastActivityByToken.set(token, Date.now());
    },
    revoke(token) {
      lastActivityByToken.delete(token);
    },
    revokeOthers(keepToken) {
      for (const token of lastActivityByToken.keys()) {
        if (token !== keepToken) lastActivityByToken.delete(token);
      }
    },
  };
}
