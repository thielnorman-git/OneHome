/** Quiet chest sounds from Web Audio, no files. Off until switched on; the choice is per device. */
import type { ChestTier } from '@shared/types';

const KEY = 'onehome_chest_sound';

let context: AudioContext | null = null;

export function isChestSoundOn(): boolean {
  try {
    return localStorage.getItem(KEY) === 'on';
  } catch {
    return false;
  }
}

export function setChestSoundOn(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? 'on' : 'off');
  } catch {
    // Private mode: the choice only lasts until reload
  }
}

/** Has to run inside the tap: autoplay rules keep a context created later silent. */
export function unlockChestSound(): void {
  if (!isChestSoundOn()) return;
  try {
    context ??= new AudioContext();
    void context.resume();
  } catch {
    context = null;
  }
}

function tone(freq: number, start: number, length: number, peak: number, type: OscillatorType): void {
  if (!context) return;
  const osc = context.createOscillator();
  const gain = context.createGain();
  const at = context.currentTime + start;
  osc.type = type;
  osc.frequency.setValueAtTime(freq, at);
  gain.gain.setValueAtTime(0.001, at);
  gain.gain.exponentialRampToValueAtTime(peak, at + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, at + length);
  osc.connect(gain);
  gain.connect(context.destination);
  osc.start(at);
  osc.stop(at + length + 0.02);
}

/** Soft knocking on wood while the chest shakes */
export function playChestRattle(): void {
  if (!isChestSoundOn()) return;
  [0, 0.09, 0.19, 0.3].forEach((start, i) => tone(i % 2 ? 150 : 185, start, 0.07, 0.09, 'triangle'));
}

const CHORDS: Record<ChestTier, number[]> = {
  bronze: [392, 493.88, 587.33],
  silver: [523.25, 659.25, 783.99],
  gold: [523.25, 659.25, 783.99, 1046.5],
  streak: [440, 554.37, 659.25, 880],
};

/** Warm arpeggio for the reveal, a little richer for the higher tiers */
export function playChestFanfare(tier: ChestTier): void {
  if (!isChestSoundOn()) return;
  (CHORDS[tier] ?? CHORDS.bronze).forEach((freq, i) => tone(freq, i * 0.085, 0.45, 0.07, 'triangle'));
}
