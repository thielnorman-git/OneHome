import { describe, expect, it } from 'vitest';
import { CONFETTI_COUNT, CONFETTI_MS, createConfettiPieces } from '../../src/confetti.js';

describe('confetti pieces', () => {
  it('all land before the overlay is removed, also at the extremes of chance', () => {
    for (const value of [0, 0.5, 0.999999]) {
      const pieces = createConfettiPieces(() => value);
      expect(pieces).toHaveLength(CONFETTI_COUNT);
      for (const p of pieces) {
        expect(p.delayMs + p.durationMs).toBeLessThanOrEqual(CONFETTI_MS);
        expect(p.durationMs).toBeGreaterThan(1000);
        expect(p.left).toBeGreaterThanOrEqual(0);
        expect(p.left).toBeLessThanOrEqual(100);
      }
    }
  });
});