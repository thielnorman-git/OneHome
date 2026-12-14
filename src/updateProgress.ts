/**
 * Decides when a running in-app update is over. A server that still answers proves nothing — the old
 * container keeps serving while the new image is built.
 */

/** A build on the Raspberry Pi takes minutes; after this the update counts as stuck. */
export const UPDATE_TIMEOUT_MS = 30 * 60_000;

export interface UpdateProgress {
  commit?: string;
  startedAt?: string;
  updatePending?: boolean;
  updateRunning?: boolean;
  lastUpdateResult?: {
    ok: boolean;
    finishedAt?: string;
    message?: string;
    logTail?: string;
  };
}

/** State of the server before the update was triggered. */
export interface UpdateBaseline {
  mode: 'script' | 'host_trigger';
  commit?: string;
  startedAt?: string;
  resultFinishedAt?: string;
}

export type UpdateOutcome = 'waiting' | 'done' | 'failed' | 'timeout';

export function evaluateUpdateProgress(
  baseline: UpdateBaseline,
  progress: UpdateProgress | null,
  elapsedMs: number
): UpdateOutcome {
  if (progress) {
    const result = progress.lastUpdateResult;
    if (result && result.finishedAt !== baseline.resultFinishedAt) {
      return result.ok ? 'done' : 'failed';
    }
    if (baseline.commit && progress.commit && progress.commit !== baseline.commit) return 'done';
    // Without the host watcher there is no result file, so the restart itself is the signal
    if (
      baseline.mode === 'script' &&
      baseline.startedAt &&
      progress.startedAt &&
      progress.startedAt !== baseline.startedAt
    ) {
      return 'done';
    }
  }
  return elapsedMs >= UPDATE_TIMEOUT_MS ? 'timeout' : 'waiting';
}
