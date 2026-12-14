import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getDataDir } from './dataDir.js';

/** The host watcher refreshes its files every few seconds; older files count as stale. */
const WATCHER_FRESH_MS = 90_000;

/** Identifies this server process, so a client can tell a restart from a server that never went away. */
export const SERVER_STARTED_AT = new Date().toISOString();

export interface UpdateResult {
  ok: boolean;
  finishedAt?: string;
  commit?: string;
  exitCode?: number;
  message?: string;
  /** Last lines of the failed update run; only handed to admin sessions. */
  logTail?: string;
}

export interface HostWatcherStatus {
  hostWatcherReady: boolean;
  updatePending: boolean;
  updateRunning: boolean;
  lastUpdateResult?: UpdateResult;
}

export function runGitCmd(args: string[], timeoutMs = 8000): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('git', args, { cwd: process.cwd(), timeout: timeoutMs }, (err, stdout) => {
      if (err) {
        resolve(null);
        return;
      }
      resolve(String(stdout ?? '').trim());
    });
  });
}

export function toShortCommit(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed !== 'unknown' ? trimmed.slice(0, 7) : undefined;
}

let runningCommit: Promise<string | undefined> | undefined;

/**
 * Commit of the code this process is running: `BUILD_COMMIT` (Docker image) or the git HEAD at
 * startup. Resolved once, so a later `git pull` on disk does not change the answer.
 */
export function getRunningCommit(): Promise<string | undefined> {
  runningCommit ??= (async () =>
    toShortCommit(process.env.BUILD_COMMIT) ??
    toShortCommit(await runGitCmd(['rev-parse', 'HEAD'], 4000)))();
  return runningCommit;
}

function isFresh(filePath: string): boolean {
  try {
    return Date.now() - fs.statSync(filePath).mtimeMs < WATCHER_FRESH_MS;
  } catch {
    return false;
  }
}

/** Reads the files exchanged with `scripts/host-update-watcher.sh` through the data directory. */
export function readHostWatcherStatus(includeLog = false): HostWatcherStatus {
  const dataDir = getDataDir();

  let lastUpdateResult: UpdateResult | undefined;
  try {
    const raw = fs.readFileSync(path.join(dataDir, '.update-last-result.json'), 'utf8');
    const parsed = JSON.parse(raw) as Partial<UpdateResult>;
    if (typeof parsed.ok === 'boolean') {
      lastUpdateResult = {
        ok: parsed.ok,
        finishedAt: parsed.finishedAt,
        commit: parsed.commit,
        exitCode: parsed.exitCode,
        message: parsed.message,
        ...(includeLog && parsed.logTail ? { logTail: parsed.logTail } : {}),
      };
    }
  } catch {
    // ignore missing/invalid result file
  }

  return {
    hostWatcherReady: isFresh(path.join(dataDir, '.update-worker-ready')),
    updatePending: fs.existsSync(path.join(dataDir, '.update-requested')),
    updateRunning: isFresh(path.join(dataDir, '.update-running')),
    lastUpdateResult,
  };
}
