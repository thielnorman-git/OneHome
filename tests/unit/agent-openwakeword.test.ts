import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeAgentSettings, WAKE_WORD_MAX_THRESHOLD, WAKE_WORD_MIN_THRESHOLD } from '../../shared/agent';
import {
  createOpenWakeWordPipeline,
  OWW_CHUNK_SAMPLES,
  OWW_EMBED_MEL_FRAMES,
  OWW_EMBED_SIZE,
  OWW_MEL_BANDS,
  OWW_MEL_CONTEXT_SAMPLES,
  OWW_WAKE_EMBED_FRAMES,
  type OpenWakeWordRunners,
} from '../../src/agent/openWakeWord';
import { createOpenWakeWordFactory, DEFAULT_THRESHOLD } from '../../src/agent/openWakeWordAdapter';
import { WakeWordNoModelError, createWakeWordController } from '../../src/agent/wakeWord';

/** Fake models that record what the pipeline hands them. */
function fakeRunners(score = () => 0.2) {
  const calls = { mel: [] as Float32Array[], embed: [] as Float32Array[], wake: [] as Float32Array[] };
  const runners: OpenWakeWordRunners = {
    // 8 mel frames per chunk, every value 10 -> after the reference rescale (x / 10 + 2) 3
    async melspectrogram(samples) {
      calls.mel.push(samples);
      return new Float32Array(8 * OWW_MEL_BANDS).fill(10);
    },
    async embedding(mel) {
      calls.embed.push(mel);
      return new Float32Array(OWW_EMBED_SIZE).fill(calls.embed.length);
    },
    async wakeWord(features) {
      calls.wake.push(features);
      return score();
    },
  };
  return { runners, calls };
}

const chunk = (value = 0.5) => new Float32Array(OWW_CHUNK_SAMPLES).fill(value);

describe('openWakeWord pipeline', () => {
  it('hands the models exactly what the reference implementation feeds them', async () => {
    const { runners, calls } = fakeRunners();
    const p = createOpenWakeWordPipeline(runners);
    await p.push(chunk(0.5));
    // Mel: 480 samples of history (silence at the start) plus the 1280 new ones, int16 scale
    expect(calls.mel[0]).toHaveLength(OWW_MEL_CONTEXT_SAMPLES + OWW_CHUNK_SAMPLES);
    expect(calls.mel[0][0]).toBe(0);
    expect(calls.mel[0][OWW_MEL_CONTEXT_SAMPLES]).toBe(16384);
    // Embedding: 76 mel frames; the history is ones, the 8 new frames are rescaled (10 / 10 + 2 = 3)
    const e = calls.embed[0];
    expect(e).toHaveLength(OWW_EMBED_MEL_FRAMES * OWW_MEL_BANDS);
    expect(e[0]).toBe(1);
    expect(e[(OWW_EMBED_MEL_FRAMES - 1) * OWW_MEL_BANDS]).toBe(3);
    expect(e[(OWW_EMBED_MEL_FRAMES - 8 - 1) * OWW_MEL_BANDS]).toBe(1);
    expect(e[(OWW_EMBED_MEL_FRAMES - 8) * OWW_MEL_BANDS]).toBe(3);
  });

  it('keeps the last 480 samples as history for the next chunk', async () => {
    const { runners, calls } = fakeRunners();
    const p = createOpenWakeWordPipeline(runners);
    await p.push(chunk(0.25));
    await p.push(chunk(-0.5));
    expect(calls.mel[1][0]).toBe(8192);
    expect(calls.mel[1][OWW_MEL_CONTEXT_SAMPLES - 1]).toBe(8192);
    expect(calls.mel[1][OWW_MEL_CONTEXT_SAMPLES]).toBe(-16384);
  });

  it('scores nothing until 16 real embeddings are in, then every chunk', async () => {
    const { runners, calls } = fakeRunners(() => 0.7);
    const p = createOpenWakeWordPipeline(runners);
    for (let i = 1; i < OWW_WAKE_EMBED_FRAMES; i++) expect(await p.push(chunk())).toBe(0);
    expect(calls.wake).toHaveLength(0);
    expect(await p.push(chunk())).toBe(0.7);
    expect(calls.wake).toHaveLength(1);
    expect(calls.wake[0]).toHaveLength(OWW_WAKE_EMBED_FRAMES * OWW_EMBED_SIZE);
    // The window holds the 16 newest embeddings in order (the fake embedding value is its running number)
    expect(calls.wake[0][0]).toBe(1);
    expect(calls.wake[0][(OWW_WAKE_EMBED_FRAMES - 1) * OWW_EMBED_SIZE]).toBe(16);
    await p.push(chunk());
    expect(calls.wake[1][0]).toBe(2);
    expect(calls.wake[1][(OWW_WAKE_EMBED_FRAMES - 1) * OWW_EMBED_SIZE]).toBe(17);
  });

  it('reset starts the warm-up again', async () => {
    const { runners, calls } = fakeRunners();
    const p = createOpenWakeWordPipeline(runners);
    for (let i = 0; i < OWW_WAKE_EMBED_FRAMES; i++) await p.push(chunk());
    p.reset();
    expect(await p.push(chunk())).toBe(0);
    expect(calls.wake).toHaveLength(1);
  });

  it('refuses chunks of the wrong size and clamps samples into range', async () => {
    const { runners, calls } = fakeRunners();
    const p = createOpenWakeWordPipeline(runners);
    await expect(p.push(new Float32Array(1000))).rejects.toThrow(/1280/);
    await p.push(chunk(5));
    expect(calls.mel[0][OWW_MEL_CONTEXT_SAMPLES]).toBe(32768);
  });

  it('a broken score never counts as a hit', async () => {
    const { runners } = fakeRunners(() => Number.NaN);
    const p = createOpenWakeWordPipeline(runners);
    let last = 1;
    for (let i = 0; i < OWW_WAKE_EMBED_FRAMES + 1; i++) last = await p.push(chunk());
    expect(last).toBe(0);
  });
});

describe('openWakeWord adapter: missing models', () => {
  afterEach(() => vi.unstubAllGlobals());
  const detector = () => createOpenWakeWordFactory({ baseUrl: '/models/test/' })({ onWake() {}, onFailure() {} })!;

  it('a 404 is "no model"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
    await expect(detector().start()).rejects.toBeInstanceOf(WakeWordNoModelError);
  });

  it('the single-page fallback (index.html with 200) is "no model", not a model', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<!doctype html><html></html>', { status: 200, headers: { 'Content-Type': 'text/html' } }))
    );
    await expect(detector().start()).rejects.toBeInstanceOf(WakeWordNoModelError);
  });

  it('a network error is an ordinary failure (retried), not "no model"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('offline'))));
    const err = await detector().start().catch((e) => e);
    expect(err).toBeInstanceOf(TypeError);
    expect(err).not.toBeInstanceOf(WakeWordNoModelError);
  });

  it('asks for the three files of the folder and nothing else', async () => {
    const fetchMock = vi.fn(async () => new Response('', { status: 404 }));
    vi.stubGlobal('fetch', fetchMock);
    await detector().start().catch(() => {});
    const urls = fetchMock.mock.calls.map((c) => String(c[0])).sort();
    expect(urls).toEqual(['/models/test/embedding_model.onnx', '/models/test/hey_onehome.onnx', '/models/test/melspectrogram.onnx']);
  });

  it('stopping before anything started is harmless', () => {
    expect(() => detector().stop()).not.toThrow();
  });
});

describe('controller with a missing model', () => {
  it('goes to no_model at once, without retries', async () => {
    let starts = 0;
    const timers: Array<() => void> = [];
    const states: string[] = [];
    const ctl = createWakeWordController({
      factory: () => ({
        async start() {
          starts += 1;
          throw new WakeWordNoModelError();
        },
        stop() {},
      }),
      onWake() {},
      onState: (s) => states.push(s),
      setTimer: (fn) => timers.push(fn),
      clearTimer: () => {},
    });
    ctl.update({ enabled: true, phase: 'idle' });
    await Promise.resolve();
    await Promise.resolve();
    expect(ctl.state()).toBe('no_model');
    expect(starts).toBe(1);
    expect(timers).toHaveLength(0);
    // Switched off and on again: a new attempt (the files may have been added meanwhile)
    ctl.update({ enabled: false, phase: 'idle' });
    ctl.update({ enabled: true, phase: 'idle' });
    await Promise.resolve();
    await Promise.resolve();
    expect(starts).toBe(2);
    expect(states).toContain('no_model');
  });
});

describe('wake word threshold setting', () => {
  it('defaults to the adapter default and is clamped and rounded', () => {
    expect(normalizeAgentSettings(undefined).wakeWordThreshold).toBe(DEFAULT_THRESHOLD);
    expect(normalizeAgentSettings({ wakeWordThreshold: 0.05 }).wakeWordThreshold).toBe(WAKE_WORD_MIN_THRESHOLD);
    expect(normalizeAgentSettings({ wakeWordThreshold: 2 }).wakeWordThreshold).toBe(WAKE_WORD_MAX_THRESHOLD);
    expect(normalizeAgentSettings({ wakeWordThreshold: 0.6234 }).wakeWordThreshold).toBe(0.62);
    expect(normalizeAgentSettings({ wakeWordThreshold: '0.4' }).wakeWordThreshold).toBe(0.4);
    for (const bad of ['', null, 'abc', Number.NaN, {}]) {
      expect(normalizeAgentSettings({ wakeWordThreshold: bad }).wakeWordThreshold, String(bad)).toBe(DEFAULT_THRESHOLD);
    }
  });
});
