export interface GridPageCalcInput {
  /** Verfügbare Breite des Containers in px (0 vor Erstmessung). */
  width: number;
  /** Verfügbare Höhe des Containers in px (0 vor Erstmessung). */
  height: number;
  /** Mindestbreite einer Kachel in px. */
  minItemWidth: number;
  /** Zielhöhe einer Kachelreihe in px. */
  itemHeight: number;
  /** Rasterabstand in px. */
  gap: number;
  minColumns?: number;
  maxColumns?: number;
  /** Reservehöhe für die Blätterleiste (< 1 / 2 >) in px. */
  pagerHeight?: number;
  /** Fallback-Elemente pro Seite, solange noch nicht gemessen wurde. */
  fallbackPerPage?: number;
  /** Fallback-Spaltenzahl, solange noch nicht gemessen wurde. */
  fallbackColumns?: number;
}

export interface GridPageLayout {
  columns: number;
  rows: number;
  perPage: number;
}

/**
 * Berechnet robust Spalten, Reihen und Elemente je Seite für <PagedGrid>.
 * Bei fehlender Messung (width <= 0 oder height <= 0, z. B. SSR/Erstrender) greift der Fallback.
 */
export function computeGridPageSize(input: GridPageCalcInput): GridPageLayout {
  const minCols = Math.max(1, Math.floor(input.minColumns ?? 1));
  const maxCols = Math.max(minCols, Math.floor(input.maxColumns ?? 3));
  const gap = Math.max(0, input.gap);
  const minW = Math.max(80, input.minItemWidth);
  const itemH = Math.max(48, input.itemHeight);
  const pagerH = Math.max(0, input.pagerHeight ?? 0);

  if (input.width <= 0 || input.height <= 0) {
    const cols = Math.min(maxCols, Math.max(minCols, input.fallbackColumns ?? Math.min(2, maxCols)));
    const fallbackPerPage = Math.max(1, input.fallbackPerPage ?? cols * 2);
    const rows = Math.max(1, Math.ceil(fallbackPerPage / cols));
    return { columns: cols, rows, perPage: Math.max(1, cols * rows) };
  }

  const rawCols = Math.floor((input.width + gap) / (minW + gap));
  const columns = Math.min(maxCols, Math.max(minCols, rawCols));
  const usableHeight = Math.max(itemH, input.height - pagerH);
  const rows = Math.max(1, Math.floor((usableHeight + gap) / (itemH + gap)));

  return {
    columns,
    rows,
    perPage: Math.max(1, columns * rows),
  };
}

/**
 * Berechnet die sichtbaren Einträge pro Seite für <PagedList>.
 */
export function computeListPageSize(input: {
  height: number;
  itemHeight: number;
  gap?: number;
  pagerHeight?: number;
  fallbackPerPage?: number;
}): number {
  const gap = Math.max(0, input.gap ?? 8);
  const itemH = Math.max(36, input.itemHeight);
  const pagerH = Math.max(0, input.pagerHeight ?? 0);
  if (input.height <= 0) {
    return Math.max(1, input.fallbackPerPage ?? 6);
  }
  const usable = Math.max(itemH, input.height - pagerH);
  return Math.max(1, Math.floor((usable + gap) / (itemH + gap)));
}

/** Begrenzt einen Seitenindex sicher auf [0, totalPages - 1]. */
export function clampPageIndex(page: number, totalItems: number, perPage: number): { page: number; totalPages: number } {
  const safePerPage = Math.max(1, Math.floor(perPage));
  const totalPages = Math.max(1, Math.ceil(Math.max(0, totalItems) / safePerPage));
  const safePage = Math.min(totalPages - 1, Math.max(0, Math.floor(page)));
  return { page: safePage, totalPages };
}

/** Schneidet die Elemente der aktuellen Seite zu. */
export function slicePage<T>(
  items: readonly T[],
  page: number,
  perPage: number
): { page: number; totalPages: number; start: number; end: number; pageItems: T[] } {
  const safePerPage = Math.max(1, Math.floor(perPage));
  const { page: clamped, totalPages } = clampPageIndex(page, items.length, safePerPage);
  const start = clamped * safePerPage;
  const end = Math.min(items.length, start + safePerPage);
  return {
    page: clamped,
    totalPages,
    start,
    end,
    pageItems: items.slice(start, end),
  };
}

/** Prüft, ob eine horizontale Wischgeste die Seite blättern soll (-1 zurück, +1 weiter, 0 keine Geste). */
export function resolveSwipeDirection(dx: number, dy: number, thresholdPx = 50): -1 | 0 | 1 {
  if (Math.abs(dx) < thresholdPx) return 0;
  if (Math.abs(dx) <= Math.abs(dy) * 1.35) return 0;
  return dx < 0 ? 1 : -1;
}
