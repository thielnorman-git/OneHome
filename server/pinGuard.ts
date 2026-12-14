/**
 * Brute-force lock for 4-digit profile PINs. Counted per profile (not per client), so switching
 * devices or addresses does not help. In memory; a correct PIN or a new PIN resets the counter.
 * The admin password uses its own instance with a single key (see `routes/authRouter.ts`).
 */
export interface PinGuard {
  /** Seconds the profile is still locked, 0 if a PIN may be tried. */
  retryAfterSeconds(profileId: string): number;
  recordFailure(profileId: string): void;
  reset(profileId: string): void;
}

export const PIN_ATTEMPTS_PER_LOCK = 5;
/** Each further series of wrong PINs locks longer. */
const LOCK_MINUTES = [5, 15, 60];

export function createPinGuard(): PinGuard {
  const state = new Map<string, { failures: number; lockedUntil: number }>();

  return {
    retryAfterSeconds(profileId) {
      const lockedUntil = state.get(profileId)?.lockedUntil ?? 0;
      return Math.max(0, Math.ceil((lockedUntil - Date.now()) / 1000));
    },
    recordFailure(profileId) {
      const entry = state.get(profileId) ?? { failures: 0, lockedUntil: 0 };
      entry.failures += 1;
      if (entry.failures % PIN_ATTEMPTS_PER_LOCK === 0) {
        const series = entry.failures / PIN_ATTEMPTS_PER_LOCK;
        const minutes = LOCK_MINUTES[Math.min(series, LOCK_MINUTES.length) - 1];
        entry.lockedUntil = Date.now() + minutes * 60_000;
      }
      state.set(profileId, entry);
    },
    reset(profileId) {
      state.delete(profileId);
    },
  };
}
