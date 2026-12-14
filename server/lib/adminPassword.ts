/** Admin password hashing, verification and auto-logout time. */
import crypto from 'node:crypto';
import type { IntegrationSettings } from '../../shared/types.js';

export const ADMIN_SCRYPT_PREFIX = 'scrypt$v1$';

export function hashAdminPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${ADMIN_SCRYPT_PREFIX}${salt}$${derived}`;
}

export function isLegacyAdminPasswordHash(storedHash?: string): boolean {
  return Boolean(storedHash && !storedHash.startsWith(ADMIN_SCRYPT_PREFIX));
}

export function verifyAdminPassword(settings: IntegrationSettings, password: string): boolean {
  const storedHash = settings.dashboardPrefs.adminPasswordHash;
  if (storedHash) {
    if (storedHash.startsWith(ADMIN_SCRYPT_PREFIX)) {
      const rest = storedHash.slice(ADMIN_SCRYPT_PREFIX.length);
      const [salt, derivedHex] = rest.split('$');
      if (!salt || !derivedHex) return false;
      try {
        const derived = crypto.scryptSync(password, salt, 64);
        const stored = Buffer.from(derivedHex, 'hex');
        if (derived.length !== stored.length) return false;
        return crypto.timingSafeEqual(stored, derived);
      } catch {
        return false;
      }
    }
    // Backward-compatible verification for legacy unsalted SHA-256 admin hashes
    const legacyCandidate = crypto
      .createHash('sha256')
      .update(`np-admin-v1:${password}`)
      .digest('hex');
    try {
      return crypto.timingSafeEqual(Buffer.from(storedHash, 'hex'), Buffer.from(legacyCandidate, 'hex'));
    } catch {
      return storedHash === legacyCandidate;
    }
  }
  const legacyPin = settings.dashboardPrefs.adminPin;
  if (legacyPin) {
    return password === legacyPin;
  }
  return false;
}

export function hasAdminPassword(settings: IntegrationSettings): boolean {
  return Boolean(settings.dashboardPrefs.adminPasswordHash || settings.dashboardPrefs.adminPin);
}

export function getAdminAutoLogoutMinutes(settings: IntegrationSettings): number {
  const raw = settings.dashboardPrefs?.adminAutoLogoutMinutes;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return raw;
  return 60;
}
