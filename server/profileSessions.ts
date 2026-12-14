import crypto from 'node:crypto';
import path from 'node:path';
import { openDatabase } from './db/connection.js';

/**
 * Server-verified profile sessions, one per device/browser. A session is the only proof of "who is
 * using this device"; profile ids sent by the client grant nothing. Persisted so the wall display
 * stays signed in across restarts and updates — only SHA-256 hashes of the tokens reach the disk.
 * Deleting a profile removes its sessions (foreign key in `onehome.db`).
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

const hashToken = (token: string): string => crypto.createHash('sha256').update(token).digest('hex');

/** `filePath` names the former `profile-sessions.json`; its directory is the data dir. */
export function createProfileSessionStore(filePath: string): ProfileSessionStore {
  const db = () => openDatabase(path.dirname(filePath));

  const find = (token: string): SessionRecord | undefined => {
    if (!token) return undefined;
    const record = db()
      .prepare('SELECT profile_id AS profileId, last_seen_at AS lastSeenAt FROM profile_sessions WHERE token_hash = ?')
      .get(hashToken(token)) as SessionRecord | undefined;
    return record && Date.now() - record.lastSeenAt <= PROFILE_SESSION_IDLE_MS ? record : undefined;
  };

  return {
    async issue(profileId) {
      const token = crypto.randomBytes(32).toString('hex');
      const database = db();
      database.transaction(() => {
        database.prepare('DELETE FROM profile_sessions WHERE last_seen_at < ?').run(Date.now() - PROFILE_SESSION_IDLE_MS);
        // Rows keep their insertion order, so the lowest rowid is the oldest session
        database
          .prepare(
            `DELETE FROM profile_sessions WHERE rowid IN (
               SELECT rowid FROM profile_sessions ORDER BY rowid DESC LIMIT -1 OFFSET ?)`
          )
          .run(MAX_SESSIONS - 1);
        database
          .prepare('INSERT INTO profile_sessions (token_hash, profile_id, last_seen_at) VALUES (?, ?, ?)')
          .run(hashToken(token), profileId, Date.now());
      })();
      return token;
    },
    resolve(token) {
      return find(token)?.profileId;
    },
    renew(token) {
      const record = find(token);
      if (!record || Date.now() - record.lastSeenAt < RENEW_INTERVAL_MS) return false;
      try {
        db().prepare('UPDATE profile_sessions SET last_seen_at = ? WHERE token_hash = ?').run(Date.now(), hashToken(token));
      } catch (err) {
        console.error('[session] could not renew profile session:', err);
      }
      return true;
    },
    async revoke(token) {
      if (token) db().prepare('DELETE FROM profile_sessions WHERE token_hash = ?').run(hashToken(token));
    },
    async revokeProfile(profileId, keepToken) {
      db()
        .prepare('DELETE FROM profile_sessions WHERE profile_id = ? AND token_hash <> ?')
        .run(profileId, keepToken ? hashToken(keepToken) : '');
    },
  };
}
