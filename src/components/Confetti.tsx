import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { CONFETTI_MS, createConfettiPieces } from '../confetti';

/**
 * One confetti rain over the whole screen. It takes no clicks, and calls `onDone` when the parent
 * has to unmount it. Give it a new `key` to start over. Nothing is drawn with reduced motion.
 */
export function Confetti({ onDone }: { onDone: () => void }) {
  const reducedMotion = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  const pieces = useMemo(() => createConfettiPieces(), []);
  // The parent re-renders while the confetti falls; that must not restart the timer
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    const timer = window.setTimeout(() => done.current(), reducedMotion ? 0 : CONFETTI_MS);
    return () => window.clearTimeout(timer);
  }, [reducedMotion]);

  if (reducedMotion) return null;

  return createPortal(
    <div className="oh-confetti" data-testid="confetti" aria-hidden="true">
      {pieces.map((p, i) => (
        <span
          key={i}
          style={
            {
              left: `${p.left}%`,
              width: p.width,
              height: p.height,
              backgroundColor: p.color,
              animationDelay: `${p.delayMs}ms`,
              animationDuration: `${p.durationMs}ms`,
              '--drift': `${p.driftPx}px`,
              '--spin': `${p.spinDeg}deg`,
            } as CSSProperties
          }
        />
      ))}
    </div>,
    document.body
  );
}