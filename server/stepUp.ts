import type express from 'express';
import { getAdminCookieToken, getProfileSessionToken } from './profileStore.js';

/**
 * "Fresh confirmation" (step-up) per session: an open admin or profile session is not enough for
 * sensitive actions; the password or PIN must have been entered recently. In memory, so a restart
 * asks again. Entering the password/PIN to sign in counts as a confirmation.
 */
export interface StepUpStore {
  /** Marks the admin session (`a`) or profile session (`p`) token as just confirmed. */
  confirm(kind: 'a' | 'p', token: string): void;
  isFresh(kind: 'a' | 'p', token: string): boolean;
  /** Seconds left of the confirmation, 0 if none. */
  secondsLeft(kind: 'a' | 'p', token: string): number;
  revoke(kind: 'a' | 'p', token: string): void;
  /** True if the request's session (admin session first, otherwise profile session) is fresh. */
  isRequestFresh(req: express.Request): boolean;
}

/** Window in which a confirmation stays valid (`ONEHOME_STEP_UP_SECONDS` only for tests). */
export function getStepUpWindowMs(): number {
  const raw = Number(process.env.ONEHOME_STEP_UP_SECONDS);
  return Number.isFinite(raw) && raw > 0 ? raw * 1000 : 5 * 60_000;
}

export function createStepUpStore(getWindowMs: () => number = getStepUpWindowMs): StepUpStore {
  const confirmedAt = new Map<string, number>();
  const key = (kind: 'a' | 'p', token: string) => `${kind}:${token}`;
  const secondsLeft = (kind: 'a' | 'p', token: string) => {
    if (!token) return 0;
    const at = confirmedAt.get(key(kind, token));
    if (at === undefined) return 0;
    return Math.max(0, Math.ceil((at + getWindowMs() - Date.now()) / 1000));
  };
  return {
    confirm(kind, token) {
      if (!token) return;
      const now = Date.now();
      // Drop old entries so the map cannot grow without bound
      for (const [k, at] of confirmedAt) if (now - at > getWindowMs()) confirmedAt.delete(k);
      confirmedAt.set(key(kind, token), now);
    },
    isFresh: (kind, token) => secondsLeft(kind, token) > 0,
    secondsLeft,
    revoke(kind, token) {
      confirmedAt.delete(key(kind, token));
    },
    isRequestFresh(req) {
      const admin = getAdminCookieToken(req);
      if (admin && secondsLeft('a', admin) > 0) return true;
      const profile = getProfileSessionToken(req);
      return Boolean(profile) && secondsLeft('p', profile) > 0;
    },
  };
}