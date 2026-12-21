/**
 * openWakeWord, the streaming feature pipeline (pure, no audio and no ONNX in here).
 *
 * Audio at 16 kHz arrives in chunks of 1280 samples (80 ms). Each chunk goes through three models:
 *   1. melspectrogram.onnx: raw samples (int16 scale) -> mel frames of 32 bands (8 new frames per chunk)
 *   2. embedding_model.onnx: the last 76 mel frames -> one embedding of 96 numbers
 *   3. the wake-word model: the last 16 embeddings -> one score 0..1
 * This follows the reference implementation of openWakeWord (`AudioFeatures`, streaming mode). The models themselves
 * are run by `OpenWakeWordRunners`, so tests can use fakes and the browser adapter uses onnxruntime-web.
 */

export const OWW_SAMPLE_RATE = 16_000;
/** 80 ms: the unit the models work in. */
export const OWW_CHUNK_SAMPLES = 1280;
/** The mel model needs a little history before the new chunk (three hops of 160 samples). */
export const OWW_MEL_CONTEXT_SAMPLES = 480;
export const OWW_MEL_BANDS = 32;
export const OWW_EMBED_MEL_FRAMES = 76;
export const OWW_EMBED_SIZE = 96;
export const OWW_WAKE_EMBED_FRAMES = 16;

export interface OpenWakeWordRunners {
  /** `samples` (1760 floats, int16 scale) -> raw model output, row-major [frames x 32]. */
  melspectrogram(samples: Float32Array): Promise<Float32Array>;
  /** The last 76 mel frames, row-major [76 x 32] -> 96 numbers. */
  embedding(mel: Float32Array): Promise<Float32Array>;
  /** The last 16 embeddings, row-major [16 x 96] -> score. */
  wakeWord(features: Float32Array): Promise<number>;
}

export interface OpenWakeWordPipeline {
  /**
   * Feeds one chunk of 1280 samples in the range -1..1 (as the browser delivers them) and returns the score.
   * It is 0 until 16 embeddings (about 1.3 s) are in: nothing is scored on made-up history.
   * Chunks must be pushed one after the other (await each).
   */
  push(chunk: Float32Array): Promise<number>;
  /** Forgets all history; the warm-up starts again. */
  reset(): void;
}

export function createOpenWakeWordPipeline(runners: OpenWakeWordRunners): OpenWakeWordPipeline {
  const melRowLength = OWW_MEL_BANDS;
  let raw = new Float32Array(OWW_MEL_CONTEXT_SAMPLES + OWW_CHUNK_SAMPLES);
  let melFrames: Float32Array[] = [];
  let features: Float32Array[] = [];

  const initMel = () => {
    // Like the reference: the mel history starts as ones, so the first embedding has a full window
    melFrames = Array.from({ length: OWW_EMBED_MEL_FRAMES }, () => new Float32Array(melRowLength).fill(1));
  };
  initMel();

  return {
    async push(chunk) {
      if (chunk.length !== OWW_CHUNK_SAMPLES) {
        throw new Error(`Expected ${OWW_CHUNK_SAMPLES} samples, got ${chunk.length}`);
      }
      // Slide the raw window: the last 480 samples stay, the new chunk follows (int16 scale as the model expects)
      const next = new Float32Array(OWW_MEL_CONTEXT_SAMPLES + OWW_CHUNK_SAMPLES);
      next.set(raw.subarray(OWW_CHUNK_SAMPLES, OWW_CHUNK_SAMPLES + OWW_MEL_CONTEXT_SAMPLES), 0);
      for (let i = 0; i < OWW_CHUNK_SAMPLES; i++) {
        next[OWW_MEL_CONTEXT_SAMPLES + i] = Math.max(-1, Math.min(1, chunk[i])) * 32768;
      }
      raw = next;

      const spec = await runners.melspectrogram(raw);
      const frames = Math.floor(spec.length / melRowLength);
      for (let f = 0; f < frames; f++) {
        const row = new Float32Array(melRowLength);
        // The reference rescales the model output: x / 10 + 2
        for (let b = 0; b < melRowLength; b++) row[b] = spec[f * melRowLength + b] / 10 + 2;
        melFrames.push(row);
      }
      if (melFrames.length > OWW_EMBED_MEL_FRAMES) melFrames = melFrames.slice(-OWW_EMBED_MEL_FRAMES);

      const melWindow = new Float32Array(OWW_EMBED_MEL_FRAMES * melRowLength);
      melFrames.forEach((row, i) => melWindow.set(row, i * melRowLength));
      const embedding = await runners.embedding(melWindow);
      features.push(Float32Array.from(embedding.subarray(0, OWW_EMBED_SIZE)));
      if (features.length > OWW_WAKE_EMBED_FRAMES) features = features.slice(-OWW_WAKE_EMBED_FRAMES);
      if (features.length < OWW_WAKE_EMBED_FRAMES) return 0;

      const input = new Float32Array(OWW_WAKE_EMBED_FRAMES * OWW_EMBED_SIZE);
      features.forEach((e, i) => input.set(e, i * OWW_EMBED_SIZE));
      const score = await runners.wakeWord(input);
      return Number.isFinite(score) ? score : 0;
    },
    reset() {
      raw = new Float32Array(OWW_MEL_CONTEXT_SAMPLES + OWW_CHUNK_SAMPLES);
      features = [];
      initMel();
    },
  };
}
