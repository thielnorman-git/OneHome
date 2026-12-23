import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';

/** Longest flight including its delay; the layer removes itself afterwards. */
export const CHEST_PARTICLES_MS = 1600;
const COUNT = 40;
const COLORS = ['#b56f32', '#cbd5e1', '#fbbf24', '#f59e0b', '#ffffff'];

/** Coins and confetti bursting out of a chest at (x, y). Portal to `body`, so nothing clips it. */
export function ChestParticles({ x, y, onDone }: { x: number; y: number; onDone: () => void }) {
  const pieces = useMemo(
    () =>
      Array.from({ length: COUNT }, (_, i) => {
        const coin = i % 3 === 0;
        const size = 6 + Math.random() * 6;
        return {
          coin,
          style: {
            width: size,
            height: coin ? size : size * 0.6,
            backgroundColor: coin ? '#fbbf24' : COLORS[i % COLORS.length],
            animationDuration: `${1000 + Math.random() * 400}ms`,
            animationDelay: `${Math.random() * 150}ms`,
            '--dx': `${(Math.random() - 0.5) * 260}px`,
            '--up': `${-(60 + Math.random() * 130)}px`,
            '--spin': `${(Math.random() - 0.5) * 900}deg`,
          } as CSSProperties,
        };
      }),
    []
  );

  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const timer = window.setTimeout(() => done.current(), CHEST_PARTICLES_MS);
    return () => window.clearTimeout(timer);
  }, []);

  return createPortal(
    <div className="oh-chest-particles" data-testid="chest-particles" aria-hidden="true" style={{ left: x, top: y }}>
      {pieces.map((piece, i) => (
        <span key={i} className={piece.coin ? 'oh-chest-coin' : undefined} style={piece.style} />
      ))}
    </div>,
    document.body
  );
}
