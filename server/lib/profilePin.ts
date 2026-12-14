/** PIN verification and sign-out after a PIN change. */
import type express from 'express';
import { getProfileSessionToken, saveProfilesStore } from '../profileStore.js';
import { hashProfilePin, isLegacyProfilePinHash, normalizeProfile, saveHubData, verifyProfilePin } from '../hubStore.js';
import { logEvent } from '../logger.js';
import { type AppContext } from '../context.js';

export function createProfilePin(ctx: AppContext) {
  const { state, pinGuard, profileSessions } = ctx;

  /** A new PIN signs out every other device of the profile and lifts a PIN lock. */
  async function endSessionsAfterPinChange(req: express.Request, profileId: string): Promise<void> {
    pinGuard.reset(profileId);
    await profileSessions.revokeProfile(profileId, getProfileSessionToken(req));
  }

  /** Verifies a profile PIN and counts wrong attempts. Callers check the lock (`pinGuard`) first. */
  async function checkProfilePin(id: string, cleanPin: string): Promise<boolean> {
    const existing = state.hub.familyProfiles ?? [];
    const target = existing.find((p) => p.id === id);
    if (!target?.pinHash) return false;
    // Counted before any await, so parallel guesses cannot slip past the lock
    if (!verifyProfilePin(cleanPin, target.pinHash)) {
      pinGuard.recordFailure(id);
      logEvent('warn', 'profiles', `Wrong PIN for profile "${target.displayName}"`);
      return false;
    }
    pinGuard.reset(id);
    // Seamlessly upgrade legacy unsalted SHA-256 PIN hash to salted scrypt on valid verification
    if (isLegacyProfilePinHash(target.pinHash)) {
      const upgraded = normalizeProfile({
        ...target,
        pinHash: hashProfilePin(cleanPin),
        updatedAt: new Date().toISOString(),
      });
      const persistedProfiles = await saveProfilesStore(
        existing.map((p) => (p.id === id ? upgraded : p))
      );
      state.hub = await saveHubData({
        ...state.hub,
        familyProfiles: persistedProfiles,
      });
    }
    return true;
  }

  return {
    endSessionsAfterPinChange,
    checkProfilePin,
  };
}
