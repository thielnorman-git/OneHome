export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * Position (fixed, viewport coordinates) of a popover next to its button: right edge aligned with the
 * button, below it, or above it when there is no room below; always kept inside the viewport.
 */
export function placePopover(
  anchor: Box,
  panel: { width: number; height: number },
  viewport: { width: number; height: number },
  gap = 6,
  margin = 8
): { left: number; top: number } {
  const maxLeft = Math.max(margin, viewport.width - panel.width - margin);
  const left = Math.min(maxLeft, Math.max(margin, anchor.right - panel.width));

  const below = anchor.bottom + gap;
  const fitsBelow = below + panel.height <= viewport.height - margin;
  const above = anchor.top - gap - panel.height;
  const top = fitsBelow || above < margin ? below : above;
  const maxTop = Math.max(margin, viewport.height - panel.height - margin);
  return { left, top: Math.min(maxTop, Math.max(margin, top)) };
}
