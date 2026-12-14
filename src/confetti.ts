/** Particles of the celebration overlay (`components/Confetti.tsx`). */

/** Every piece has landed by then and the overlay is removed. */
export const CONFETTI_MS = 2600;
export const CONFETTI_COUNT = 90;

const COLORS = ['#f59e0b', '#10b981', '#06b6d4', '#ec4899', '#a855f7', '#facc15'];

export interface ConfettiPiece {
  /** Start position in percent of the screen width. */
  left: number;
  delayMs: number;
  durationMs: number;
  driftPx: number;
  spinDeg: number;
  width: number;
  height: number;
  color: string;
}

export function createConfettiPieces(random: () => number = Math.random): ConfettiPiece[] {
  return Array.from({ length: CONFETTI_COUNT }, (_, i) => {
    const delayMs = Math.round(random() * 500);
    return {
      left: random() * 100,
      delayMs,
      durationMs: Math.round((CONFETTI_MS - delayMs) * (0.65 + random() * 0.35)),
      driftPx: Math.round((random() - 0.5) * 160),
      spinDeg: Math.round((random() - 0.5) * 1440),
      width: 6 + Math.round(random() * 4),
      height: 8 + Math.round(random() * 8),
      color: COLORS[i % COLORS.length],
    };
  });
}