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
   * The browser's own noise suppression and gain control can gate quiet speech (the wall display gates hard); the
   * detector wants the raw voice. Echo cancellation stays on: the answer is spoken while it listens.
   */
  constraints?: MediaTrackConstraints;
  /** Every score, for tuning the threshold on the device. */
  onScore?: (score: number) => void;
}

const DEFAULT_CONSTRAINTS: MediaTrackConstraints = {
  echoCancellation: true,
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
}

const loaded = new Map<string, Loading>();

/** Loads and caches the three models per page (a restart of the microphone must not decode them again). */
function loadModels(baseUrl: string, wakeFile: string, onStep: (step: WakeWordStep) => void): Promise<LoadedModels> {
  const key = `${baseUrl}|${wakeFile}`;
  const cached = loaded.get(key);
  if (cached) {
    onStep(cached.step);
    cached.listeners.add(onStep);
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
  entry.promise.catch(() => loaded.delete(key));
  return entry.promise;
}

/** The factory the app uses on the wall display: a detector per microphone session, models shared. */
export function createOpenWakeWordFactory(options: OpenWakeWordOptions = {}): WakeWordDetectorFactory {
  const baseUrl = options.baseUrl ?? MODEL_BASE_URL;
  const wakeFile = options.modelFile ?? DEFAULT_WAKE_MODEL_FILE;
  const constraints = options.constraints ?? DEFAULT_CONSTRAINTS;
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

    const release = () => {
      stopped = true;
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
      const ctx = context;
      node = source = sink = null;
      stream = null;
      context = null;
      // close() rejects when it is already closed
      void ctx?.close().catch(() => {});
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

        const pump = async () => {
          if (busy) return;
          busy = true;
          try {
            for (let chunk = queue.shift(); chunk && !stopped; chunk = queue.shift()) {
              const score = await pipeline.push(chunk);
              if (stopped) return;
              options.onScore?.(score);
              if (score >= getThreshold()) {
                pipeline.reset();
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
        stream.getAudioTracks()[0]?.addEventListener('ended', () => fail(new WakeWordError('mic_error', 'Microphone track ended')));

        callbacks.onStep?.('audio_context');
        try {
          context = new AudioContext({ sampleRate: OWW_SAMPLE_RATE });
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
          if (queue.length >= MAX_QUEUE) {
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
        await waitUntilRunning(context);
        if (stopped) release();
      },
      stop() {
        release();
      },
    };
  };
}
