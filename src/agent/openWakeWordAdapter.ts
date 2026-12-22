import {
  createOpenWakeWordPipeline,
  OWW_CHUNK_SAMPLES,
  OWW_EMBED_MEL_FRAMES,
  OWW_EMBED_SIZE,
  OWW_MEL_BANDS,
  OWW_SAMPLE_RATE,
  OWW_WAKE_EMBED_FRAMES,
  type OpenWakeWordRunners,
} from './openWakeWord';
import { readWakeMicOverrides, wakeLog } from './wakeWordDiagnostics';
import { createWakeWordMeter } from './wakeWordMeter';
import { WakeWordError, WakeWordNoModelError, type WakeWordDetectorFactory, type WakeWordStep } from './wakeWord';

/**
 * openWakeWord in the browser: onnxruntime-web (WASM, single thread) runs the three ONNX models, an AudioWorklet
 * delivers 16 kHz audio in chunks of 80 ms. Everything stays on the device: no audio is stored or sent anywhere,
 * and nothing is loaded from the internet (models and WASM come from this server).
 *
 * Files (see `public/models/wake-word/README.md`), all under `MODEL_BASE_URL`:
 *   melspectrogram.onnx, embedding_model.onnx, <wake word>.onnx (default hey_onehome.onnx)
 * The ORT runtime files (`ort/…`) are copied there by the build.
 */
export const MODEL_BASE_URL = '/models/wake-word/';
export const MEL_MODEL_FILE = 'melspectrogram.onnx';
export const EMBEDDING_MODEL_FILE = 'embedding_model.onnx';
export const DEFAULT_WAKE_MODEL_FILE = 'hey_onehome.onnx';
export const DEFAULT_THRESHOLD = 0.5;
/** More chunks than this waiting means the device cannot keep up; then it gives up instead of lagging behind. */
const MAX_QUEUE = 6;
const MAX_DROPPED = 40;
/** How long the audio context may stay blocked (autoplay policy) before the detector waits for the first touch. */
const RESUME_WAIT_MS = 1500;

export interface OpenWakeWordOptions {
  baseUrl?: string;
  modelFile?: string;
  /** Read at every chunk, so a changed setting applies without restarting the microphone. */
  getThreshold?: () => number;
  /**
   * Gain control is off: on the wall display it clipped more with it, not less. Echo cancellation is off too: with it,
   * radio playing left the microphone at silence (rms 0.0000) and none of five calls was recognised
   * (`?wakeDebug=1&wakeEcho=1` turns it on to compare). Noise suppression is off (it can gate quiet speech).
   */
  constraints?: MediaTrackConstraints;
  /** Every score, for tuning the threshold on the device. */
  onScore?: (score: number) => void;
  /** `?wakeDebug=1`: a line about audio and scores every 2 s on the console. */
  debug?: boolean;
}

const DEBUG_INTERVAL_MS = 2000;

const DEFAULT_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
};

/** Runs inside the AudioWorklet thread: collects the 128-sample blocks into chunks of 1280 samples. */
const WORKLET_SOURCE = `
class OneHomeWakeCapture extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(${OWW_CHUNK_SAMPLES}); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.buf[this.n++] = ch[i];
      if (this.n === ${OWW_CHUNK_SAMPLES}) { this.port.postMessage(this.buf.slice(0)); this.n = 0; }
    }
    return true;
  }
}
registerProcessor('onehome-wake-capture', OneHomeWakeCapture);
`;

/** A missing file is answered by the single-page fallback with index.html: that is "no model", not a model. */
async function fetchModel(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok || /text\/html/i.test(res.headers.get('content-type') ?? '')) {
    throw new WakeWordNoModelError(`Missing ${url}`);
  }
  return res.arrayBuffer();
}

interface LoadedModels {
  runners: OpenWakeWordRunners;
}

interface Loading {
  promise: Promise<LoadedModels>;
  step: WakeWordStep;
  listeners: Set<(step: WakeWordStep) => void>;
  done: boolean;
}

const loaded = new Map<string, Loading>();

/** Loads and caches the three models per page (a restart of the microphone must not decode them again). */
function loadModels(baseUrl: string, wakeFile: string, onStep: (step: WakeWordStep) => void): Promise<LoadedModels> {
  const key = `${baseUrl}|${wakeFile}`;
  const cached = loaded.get(key);
  if (cached) {
    // Nothing to report (and nothing to remember) once the models are there
    if (!cached.done) {
      onStep(cached.step);
      cached.listeners.add(onStep);
    }
    return cached.promise;
  }
  const entry = { step: 'models', listeners: new Set([onStep]) } as Loading;
  const at = (step: WakeWordStep) => {
    entry.step = step;
    entry.listeners.forEach((l) => l(step));
  };
  const wasmError = (error: unknown): never => {
    throw new WakeWordError('wasm_error', error);
  };
  entry.promise = (async () => {
    at('models');
    // The files first: without them the 10 MB runtime is not even loaded
    const [mel, embed, wake] = await Promise.all([
      fetchModel(baseUrl + MEL_MODEL_FILE),
      fetchModel(baseUrl + EMBEDDING_MODEL_FILE),
      fetchModel(baseUrl + wakeFile),
    ]);
    at('runtime');
    const ort = await import('onnxruntime-web/wasm').catch(wasmError);
    ort.env.wasm.wasmPaths = `${baseUrl}ort/`;
    ort.env.wasm.numThreads = 1;
    const create = (bytes: ArrayBuffer) => ort.InferenceSession.create(new Uint8Array(bytes), { executionProviders: ['wasm'] });
    at('session');
    const [melSession, embedSession, wakeSession] = await Promise.all([create(mel), create(embed), create(wake)]).catch(
      wasmError
    );
    const run = async (session: typeof melSession, data: Float32Array, dims: number[]) => {
      const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', data, dims) });
      return out[session.outputNames[0]].data as Float32Array;
    };
    const runners: OpenWakeWordRunners = {
      melspectrogram: (samples) => run(melSession, samples, [1, samples.length]),
      embedding: (mel) => run(embedSession, mel, [1, OWW_EMBED_MEL_FRAMES, OWW_MEL_BANDS, 1]),
      wakeWord: async (features) => (await run(wakeSession, features, [1, OWW_WAKE_EMBED_FRAMES, OWW_EMBED_SIZE]))[0],
    };
    return { runners };
  })();
  loaded.set(key, entry);
  // A failed load must not stick: the next start tries again (e.g. the files were added meanwhile)
  entry.promise.then(
    () => {
      entry.done = true;
      entry.listeners.clear();
    },
    () => loaded.delete(key)
  );
  return entry.promise;
}

/** The factory the app uses on the wall display: a detector per microphone session, models shared. */
export function createOpenWakeWordFactory(options: OpenWakeWordOptions = {}): WakeWordDetectorFactory {
  const baseUrl = options.baseUrl ?? MODEL_BASE_URL;
  const wakeFile = options.modelFile ?? DEFAULT_WAKE_MODEL_FILE;
  const constraints = options.constraints ?? { ...DEFAULT_CONSTRAINTS, ...readWakeMicOverrides() };
  const getThreshold = options.getThreshold ?? (() => DEFAULT_THRESHOLD);

  return (callbacks) => {
    let stopped = false;
    let failed = false;
    let stream: MediaStream | null = null;
    let context: AudioContext | null = null;
    let node: AudioWorkletNode | null = null;
    let sink: GainNode | null = null;
    let source: MediaStreamAudioSourceNode | null = null;
    let queue: Float32Array[] = [];
    let dropped = 0;
    let busy = false;
    let removeGestureListeners: (() => void) | null = null;
    const meter = options.debug ? createWakeWordMeter() : null;
    let debugTimer: ReturnType<typeof setInterval> | null = null;

    const logDebug = () => {
      const track = stream?.getAudioTracks()[0];
      const s: MediaTrackSettings = track?.getSettings?.() ?? {};
      const show = (v: unknown) => (v === undefined ? '?' : String(v));
      console.warn(
        `[wake-word-diag] ctx=${show(context?.state)}@${show(context?.sampleRate)}` +
          ` track=${show(track?.readyState)} muted=${show(track?.muted)} trackRate=${show(s.sampleRate)}` +
          ` channels=${show(s.channelCount)} echo=${show(s.echoCancellation)} noise=${show(s.noiseSuppression)}` +
          ` agc=${show(s.autoGainControl)} threshold=${getThreshold()} queue=${queue.length} ${meter?.flush()}`
      );
    };

    const release = () => {
      stopped = true;
      if (debugTimer !== null) clearInterval(debugTimer);
      debugTimer = null;
      removeGestureListeners?.();
      removeGestureListeners = null;
      queue = [];
      try {
        if (node) node.port.onmessage = null;
        node?.port.close();
        node?.disconnect();
        source?.disconnect();
        sink?.disconnect();
      } catch {
        /* a node that is already gone */
      }
      stream?.getTracks().forEach((t) => t.stop());
      if (stream) wakeLog(`mic released track=${stream.getAudioTracks()[0]?.readyState} ctx=${context?.state ?? 'none'}`);
      const ctx = context;
      node = source = sink = null;
      stream = null;
      context = null;
      // close() rejects when it is already closed
      void ctx?.close().then(
        () => wakeLog('ctx closed'),
        () => {}
      );
    };

    const fail = (error: unknown) => {
      if (stopped || failed) return;
      failed = true;
      release();
      callbacks.onFailure(error);
    };

    /** The audio context starts blocked without a touch on some WebViews; then it waits for the first one. */
    const waitUntilRunning = async (ctx: AudioContext) => {
      await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, RESUME_WAIT_MS))]);
      if (ctx.state === 'running') return;
      callbacks.onStep?.('waiting_for_touch');
      await new Promise<void>((resolve) => {
        const go = () => {
          void ctx.resume().then(() => {
            if (ctx.state === 'running') {
              removeGestureListeners?.();
              removeGestureListeners = null;
              resolve();
            }
          });
        };
        const events = ['pointerdown', 'keydown', 'touchstart'] as const;
        events.forEach((e) => window.addEventListener(e, go, { passive: true }));
        removeGestureListeners = () => {
          events.forEach((e) => window.removeEventListener(e, go));
          resolve();
        };
      });
    };

    return {
      async start() {
        const { runners } = await loadModels(baseUrl, wakeFile, (step) => callbacks.onStep?.(step));
        if (stopped) return;
        if (
          !window.isSecureContext ||
          !navigator.mediaDevices?.getUserMedia ||
          typeof AudioContext === 'undefined' ||
          typeof AudioWorkletNode === 'undefined'
        ) {
          throw new WakeWordError('unsupported', 'No secure context, getUserMedia, AudioContext or AudioWorklet');
        }
        const pipeline = createOpenWakeWordPipeline(runners);
        // The pipeline scores only once 16 embeddings (one per chunk) are in
        let pushed = 0;

        const pump = async () => {
          if (busy) return;
          busy = true;
          try {
            for (let chunk = queue.shift(); chunk && !stopped; chunk = queue.shift()) {
              const before = meter ? performance.now() : 0;
              const score = await pipeline.push(chunk);
              if (stopped) return;
              pushed += 1;
              // The first scored chunk: before it nothing can be heard
              if (pushed === OWW_WAKE_EMBED_FRAMES) callbacks.onReady?.();
              meter?.scored(score, performance.now() - before, pushed < OWW_WAKE_EMBED_FRAMES);
              options.onScore?.(score);
              if (score >= getThreshold()) {
                // With the running window: the detector stops now, its levels would be lost otherwise
                if (meter) console.warn(`[wake-word-diag] HIT score=${score.toFixed(4)} ${meter.flush()}`);
                pipeline.reset();
                pushed = 0;
                queue = [];
                callbacks.onWake();
                return;
              }
            }
          } catch (error) {
            fail(new WakeWordError('wasm_error', error));
          } finally {
            busy = false;
          }
        };

        callbacks.onStep?.('mic');
        stream = await navigator.mediaDevices.getUserMedia({ audio: constraints }).catch((error: unknown) => {
          throw new WakeWordError('mic_error', error);
        });
        if (stopped) {
          release();
          return;
        }
        const track = stream.getAudioTracks()[0];
        track?.addEventListener('ended', () => fail(new WakeWordError('mic_error', 'Microphone track ended')));
        track?.addEventListener('mute', () => wakeLog('track muted'));
        track?.addEventListener('unmute', () => wakeLog('track unmuted'));
        wakeLog(`mic opened track=${track?.readyState} muted=${track?.muted}`);

        callbacks.onStep?.('audio_context');
        try {
          context = new AudioContext({ sampleRate: OWW_SAMPLE_RATE });
          const opened = context;
          opened.addEventListener?.('statechange', () => wakeLog(`ctx=${opened.state}`));
          callbacks.onStep?.('worklet');
          const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'text/javascript' }));
          try {
            await context.audioWorklet.addModule(url);
          } finally {
            URL.revokeObjectURL(url);
          }
          if (stopped) {
            release();
            return;
          }
          source = context.createMediaStreamSource(stream);
          node = new AudioWorkletNode(context, 'onehome-wake-capture');
        } catch (error) {
          throw new WakeWordError('audio_error', error);
        }
        node.onprocessorerror = () => fail(new WakeWordError('audio_error', 'AudioWorklet processor failed'));
        // Silent sink: some engines only pull a node that ends in the destination; nothing audible comes out
        sink = context.createGain();
        sink.gain.value = 0;
        node.port.onmessage = (ev: MessageEvent<Float32Array>) => {
          if (stopped) return;
          meter?.received(ev.data);
          if (queue.length >= MAX_QUEUE) {
            meter?.dropped();
            dropped += 1;
            if (dropped >= MAX_DROPPED) fail(new WakeWordError('too_slow', 'Device too slow for the wake word model'));
            return;
          }
          dropped = 0;
          queue.push(ev.data);
          void pump();
        };
        source.connect(node);
        node.connect(sink);
        sink.connect(context.destination);
        // By time, not by audio: a suspended context or a dead worklet must show up as well
        if (meter) debugTimer = setInterval(logDebug, DEBUG_INTERVAL_MS);
        await waitUntilRunning(context);
        if (stopped) release();
      },
      stop() {
        release();
      },
    };
  };
}
