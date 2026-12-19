import crypto from 'node:crypto';
import { openDatabase } from '../db/connection.js';
import { getValue, setValue } from '../db/repo.js';

/**
 * Paired wall displays ("Familie" view without sign-in). The admin pairs a device once; the server hands
 * it a random token as an HttpOnly cookie and keeps only the SHA-256 hash (table `kv`). A request with a
 * valid token and no profile session gets the read-only family view; it never grants a write right, an
 * admin right or a security module. Revoking removes every paired device.
 */
const KEY = 'display.deviceTokenHashes';
const MAX_DEVICES = 5;

const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

export interface DisplayDeviceStore {
  /** Creates a token for a new device (the oldest one drops out beyond the limit). */
  pair: () => string;
  isValid: (token: string) => boolean;
  revokeAll: () => void;
  count: () => number;
}

export function createDisplayDeviceStore(): DisplayDeviceStore {
  let cache: string[] | null = null;
  const read = (): string[] => {
    if (!cache) {
      const stored = getValue<unknown>(openDatabase(), KEY);
      cache = Array.isArray(stored) ? stored.filter((h): h is string => typeof h === 'string') : [];
    }
    return cache;
  };
  const write = (next: string[]) => {
    setValue(openDatabase(), KEY, next);
    cache = next;
  };

  return {
    pair() {
      const token = crypto.randomBytes(32).toString('hex');
      write([...read(), hashToken(token)].slice(-MAX_DEVICES));
      return token;
    },
    isValid(token) {
      return token.length > 0 && read().includes(hashToken(token));
    },
    revokeAll() {
      write([]);
    },
    count() {
      return read().length;
    },
  };
}
