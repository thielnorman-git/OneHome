import crypto from 'node:crypto';
import fs from 'node:fs';
import { writeJsonAtomic } from './atomicFile.js';

/**
 * Server-verified profile sessions, one per device/browser. A session is the only proof of "who is
 * using this device"; profile ids sent by the client grant nothing. Persisted so the wall display
 * stays signed in across restarts and updates — only SHA-256 hashes of the tokens reach the disk.
 */
export interface ProfileSessionStore {
  /** Creates a session for the profile and returns its token (never stored in clear text). */
  issue(profileId: string): Promise<string>;
  /** Profile id behind a valid token, otherwise undefined. */
  resolve(token: string): string | undefined;
  /** Extends a session in use. True if it was renewed, i.e. the cookie should be renewed too. */
  renew(token: string): boolean;
  revoke(token: string): Promise<void>;
  /** Ends every session of a profile except the one belonging to `keepToken`. */
  revokeProfile(profileId: string, keepToken?: string): Promise<void>;
}

/** A session ends after this much time without use. */
export const PROFILE_SESSION_IDLE_MS = 30 * 24 * 60 * 60 * 1000;
/** Usage is written back at most this often, to spare the SD card. */
const RENEW_INTERVAL_MS = 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 200;

interface SessionRecord {
  profileId: string;
  lastSeenAt: number;
}

interface SessionsDiskFile {
  version: 1;
  sessions: Array<SessionRecord & { hash: string }>;
}

const hashToken = (token: string): string => crypto.createHash('sha256').update(token).digest('hex');

function readSessions(filePath: string): Map<string, SessionRecord> {
  const sessions = new Map<string, SessionRecord>();
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<SessionsDiskFile>;
    for (const entry of parsed.sessions ?? []) {
      if (typeof entry?.hash !== 'string' || typeof entry.profileId !== 'string') continue;
      sessions.set(entry.hash, { profileId: entry.profileId, lastSeenAt: Number(entry.lastSeenAt) || 0 });
    }
  } catch {
    // Missing or unreadable file: everybody signs in again
  }
  return sessions;
}

export function createProfileSessionStore(filePath: string): ProfileSessionStore {
  const sessions = readSessions(filePath);
  let writeQueue: Promise<void> = Promise.resolve();

  const persist = (): Promise<void> => {
    writeQueue = writeQueue
      .then(() =>
        writeJsonAtomic(filePath, {
          version: 1,
          sessions: Array.from(sessions, ([hash, record]) => ({ hash, ...record })),
        } satisfies SessionsDiskFile)
      )
      .catch((err) => {
        console.error('[session] could not persist profile sessions:', err);
      });
    return writeQueue;
  };

  const isLive = (record: SessionRecord): boolean => Date.now() - record.lastSeenAt <= PROFILE_SESSION_IDLE_MS;

  const find = (token: string): SessionRecord | undefined => {
    if (!token) return undefined;
    const record = sessions.get(hashToken(token));
    return record && isLive(record) ? record : undefined;
  };

  return {
    async issue(profileId) {
      for (const [hash, record] of sessions) {
        if (!isLive(record)) sessions.delete(hash);
      }
      // Map order is insertion order, so the first entry is the oldest session
      while (sessions.size >= MAX_SESSIONS) {
        sessions.delete(sessions.keys().next().value as string);
      }
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(hashToken(token), { profileId, lastSeenAt: Date.now() });
      await persist();
      return token;
    },
    resolve(token) {
      return find(token)?.profileId;
    },
    renew(token) {
      const record = find(token);
      if (!record || Date.now() - record.lastSeenAt < RENEW_INTERVAL_MS) return false;
      record.lastSeenAt = Date.now();
      void persist();
      return true;
    },
    async revoke(token) {
      if (token && sessions.delete(hashToken(token))) await persist();
    },
    async revokeProfile(profileId, keepToken) {
      const keepHash = keepToken ? hashToken(keepToken) : '';
      let changed = false;
      for (const [hash, record] of sessions) {
        if (record.profileId !== profileId || hash === keepHash) continue;
        sessions.delete(hash);
        changed = true;
      }
      if (changed) await persist();
    },
  };
}
