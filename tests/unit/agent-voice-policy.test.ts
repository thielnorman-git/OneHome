import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  classifyRecognitionError,
  createRecognitionFailures,
  RECOGNITION_LOCK_PAUSES_MS,
  withDeadline,
} from '../../src/agent/voicePolicy';

describe('voice policy', () => {
  afterEach(() => vi.useRealTimers());

  it('only a refused microphone or an unsupported language stays until a reload', () => {
    expect(classifyRecognitionError('no-speech')).toBe('silent');
    expect(classifyRecognitionError('aborted')).toBe('silent');
    expect(classifyRecognitionError('not-allowed')).toBe('denied');
    expect(classifyRecognitionError('service-not-allowed')).toBe('denied');
    expect(classifyRecognitionError('language-not-supported')).toBe('unsupported');
    for (const e of ['network', 'audio-capture', 'bad-grammar', undefined]) {
      expect(classifyRecognitionError(e)).toBe('transient');
    }
  });

  it('pauses after three failures in a row, longer each time, and forgets after a success', () => {
    const failures = createRecognitionFailures();
    const round = () => [failures.fail(), failures.fail(), failures.fail()];
    expect(round()).toEqual([null, null, RECOGNITION_LOCK_PAUSES_MS[0]]);
    expect(round()[2]).toBe(RECOGNITION_LOCK_PAUSES_MS[1]);
    expect(round()[2]).toBe(RECOGNITION_LOCK_PAUSES_MS[2]);
    expect(round()[2]).toBe(RECOGNITION_LOCK_PAUSES_MS[2]);
    failures.ok();
    expect(round()).toEqual([null, null, RECOGNITION_LOCK_PAUSES_MS[0]]);
  });

  it('a request that does not return in time is reported as timed out', async () => {
    vi.useFakeTimers();
    const hanging = withDeadline(1_000, (signal) =>
      new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))
    );
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await hanging).toEqual({ timedOut: true });
    expect(await withDeadline(1_000, async () => 7)).toEqual({ timedOut: false, value: 7 });
    await expect(withDeadline(1_000, async () => Promise.reject(new Error('other')))).rejects.toThrow('other');
  });
});
