import type { CSSProperties } from 'react';

/**
 * Large treasure chest of the opening dialog. It shakes while closed; with `open` the lid swings up
 * and the prize rises out of it.
 */
export function TreasureChest({ open, accentColor, prize }: { open: boolean; accentColor?: string; prize?: string }) {
  return (
    <div
      className="oh-chest"
      data-testid="treasure-chest"
      data-state={open ? 'open' : 'closed'}
      aria-hidden="true"
      style={{ '--chest': accentColor || '#d97706' } as CSSProperties}
    >
      <div className="oh-chest-glow" />
      <div className="oh-chest-prize">{prize}</div>
      <div className="oh-chest-lid" />
      <div className="oh-chest-base">
        <div className="oh-chest-lock" />
      </div>
    </div>
  );
}