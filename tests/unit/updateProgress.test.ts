import { describe, expect, it } from 'vitest';
import { toShortCommit } from '../../server/systemUpdate.js';
import { UPDATE_TIMEOUT_MS, evaluateUpdateProgress, type UpdateBaseline } from '../../src/updateProgress';

const baseline: UpdateBaseline = {
  mode: 'host_trigger',
  commit: 'aaaaaaa',
  startedAt: '2026-01-01T10:00:00.000Z',
  resultFinishedAt: '2026-01-01T09:00:00Z',
};

const unchanged = {
  commit: baseline.commit,
  startedAt: baseline.startedAt,
  lastUpdateResult: { ok: true, finishedAt: baseline.resultFinishedAt },
};

describe('evaluateUpdateProgress', () => {
  it('keeps waiting while the old server still answers, however long the build takes', () => {
    expect(evaluateUpdateProgress(baseline, unchanged, 24_000)).toBe('waiting');
    expect(evaluateUpdateProgress(baseline, unchanged, UPDATE_TIMEOUT_MS - 1)).toBe('waiting');
    expect(evaluateUpdateProgress(baseline, null, 60_000)).toBe('waiting');
  });

  it('is done once another commit is running', () => {
    expect(evaluateUpdateProgress(baseline, { ...unchanged, commit: 'bbbbbbb' }, 1_000)).toBe('done');
  });

  it('is done or failed once the host watcher writes a new result', () => {
    const finishedAt = '2026-01-01T10:05:00Z';
    expect(
      evaluateUpdateProgress(baseline, { ...unchanged, lastUpdateResult: { ok: true, finishedAt } }, 1_000)
    ).toBe('done');
    expect(
      evaluateUpdateProgress(baseline, { ...unchanged, lastUpdateResult: { ok: false, finishedAt } }, 1_000)
    ).toBe('failed');
  });

  it('counts a restart only without a host watcher', () => {
    const restarted = { ...unchanged, startedAt: '2026-01-01T10:05:00.000Z' };
    expect(evaluateUpdateProgress(baseline, restarted, 1_000)).toBe('waiting');
    expect(evaluateUpdateProgress({ ...baseline, mode: 'script' }, restarted, 1_000)).toBe('done');
  });

  it('gives up after the timeout', () => {
    expect(evaluateUpdateProgress(baseline, unchanged, UPDATE_TIMEOUT_MS)).toBe('timeout');
    expect(evaluateUpdateProgress(baseline, null, UPDATE_TIMEOUT_MS)).toBe('timeout');
  });
});

describe('toShortCommit', () => {
  it('shortens a commit and ignores an unset build argument', () => {
    expect(toShortCommit('0123456789abcdef')).toBe('0123456');
    expect(toShortCommit('unknown')).toBeUndefined();
    expect(toShortCommit('  ')).toBeUndefined();
    expect(toShortCommit(undefined)).toBeUndefined();
  });
});
