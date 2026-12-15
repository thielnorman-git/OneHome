export interface TimelineSlot {
  startMin: number;
  endMin: number;
}

/** Break strips are only rendered for gaps of at least this many minutes (see TimetablesView). */
export const BREAK_STRIP_MIN_GAP = 15;

export interface TimelinePlacement {
  /** Index of the slot row the line belongs to. */
  slotIndex: number;
  /** `slot`: inside the period row; `break`: inside the break strip above that row. */
  area: 'slot' | 'break';
  /** Vertical position inside that area, 0..100. */
  pct: number;
}

/**
 * Maps the current minute of the day to a position in the period/break grid.
 * Returns null outside school hours (before the first or after the last period).
 * A gap without its own break strip (shorter than BREAK_STRIP_MIN_GAP) is pinned
 * to the top edge of the following period row.
 */
export function placeTimeline(slots: TimelineSlot[], nowMin: number): TimelinePlacement | null {
  if (slots.length === 0) return null;
  for (let i = 0; i < slots.length; i++) {
    const slot = slots[i];
    if (nowMin >= slot.startMin && nowMin < slot.endMin) {
      const span = Math.max(1, slot.endMin - slot.startMin);
      return { slotIndex: i, area: 'slot', pct: ((nowMin - slot.startMin) / span) * 100 };
    }
    const next = slots[i + 1];
    if (next && nowMin >= slot.endMin && nowMin < next.startMin) {
      const gap = next.startMin - slot.endMin;
      if (gap >= BREAK_STRIP_MIN_GAP) {
        return { slotIndex: i + 1, area: 'break', pct: ((nowMin - slot.endMin) / gap) * 100 };
      }
      return { slotIndex: i + 1, area: 'slot', pct: 0 };
    }
  }
  return null;
}

export function formatClock(nowMin: number): string {
  const h = Math.floor(nowMin / 60) % 24;
  const m = nowMin % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
