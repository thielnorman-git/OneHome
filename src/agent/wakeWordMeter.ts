/**
 * Measuring of the running detector for `?wakeDebug=1`: level of what reaches the model, scores, timing and lost audio.
 * Collects one interval and returns it as one flat line (the Fully console shows objects poorly).
 */
export interface WakeWordMeter {
  /** A chunk arrived from the microphone (before the queue); samples -1..1. */
  received(chunk: Float32Array): void;
  dropped(): void;
  /** A chunk went through the models. `warmup`: the pipeline does not score yet. */
  scored(score: number, ms: number, warmup: boolean): void;
  /** The line of the interval since the last call; starts a new interval. */
  flush(): string;
}

/** From this level on a sample counts as clipped. */
const CLIPPED_AT = 0.99;

export function createWakeWordMeter(): WakeWordMeter {
  let clipped = 0;
  let chunks = 0;
  let samples = 0;
  let squares = 0;
  let peak = 0;
  let lost = 0;
  let done = 0;
  let warm = 0;
  let last = 0;
  let max = 0;
  let msSum = 0;
  let msMax = 0;

  return {
    received(chunk) {
      chunks += 1;
      for (let i = 0; i < chunk.length; i++) {
        const v = Math.abs(chunk[i]);
        squares += v * v;
        if (v > peak) peak = v;
        if (v >= CLIPPED_AT) clipped += 1;
      }
      samples += chunk.length;
    },
    dropped() {
      lost += 1;
    },
    scored(score, ms, warmup) {
      done += 1;
      if (warmup) warm += 1;
      last = score;
      if (score > max) max = score;
      msSum += ms;
      if (ms > msMax) msMax = ms;
    },
    flush() {
      const rms = samples ? Math.sqrt(squares / samples) : 0;
      const line =
        `rms=${rms.toFixed(4)} peak=${peak.toFixed(4)} clipped=${clipped} score=${last.toFixed(4)} scoreMax=${max.toFixed(4)}` +
        ` chunks=${chunks} processed=${done} warmup=${warm} dropped=${lost}` +
        ` pushMs=${done ? Math.round(msSum / done) : 0}/${Math.round(msMax)}`;
      clipped = chunks = samples = squares = peak = lost = done = warm = last = max = msSum = msMax = 0;
      return line;
    },
  };
}
