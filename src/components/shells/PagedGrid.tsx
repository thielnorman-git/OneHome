import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  computeGridPageSize,
  resolveSwipeDirection,
  slicePage,
  type GridPageLayout,
} from '../../pagedLayout';

export interface PagedGridProps<T> {
  items: readonly T[];
  getKey: (item: T, index: number) => string;
  renderItem: (item: T, index: number) => ReactNode;
  /** Aktiviert festes Paging ohne vertikalen Überlauf (z. B. card-tabs Querformat). Bei false: normales Scrollen. */
  enabled: boolean;
  /** Mindestbreite pro Karte in px. */
  minItemWidth?: number;
  /** Zielhöhe pro Reihe in px. */
  itemHeight?: number;
  /** Rasterabstand in px. */
  gap?: number;
  minColumns?: number;
  maxColumns?: number;
  fallbackPerPage?: number;
  fallbackColumns?: number;
  /** Setzt bei Änderung (z. B. Filter-, Tab- oder Profilwechsel) auf Seite 1 zurück. */
  resetKey?: string | number;
  /** Sprache für Zugänglichkeits-Labels. */
  lang?: 'de' | 'en';
  ariaLabel?: string;
  /** Klassenname für das normale Scroll-Raster bei enabled=false. */
  fallbackGridClassName?: string;
  /** Zusätzliche Klassen auf dem äußeren Container. */
  className?: string;
  /** Optionaler Leerzustand bei items.length === 0. */
  empty?: ReactNode;
  testId?: string;
}

const PAGER_RESERVE_PX = 58;

/**
 * Wiederverwendbarer PagedGrid-Container für 100dvh-Ansichten (card-tabs Kiosk/Querformat).
 * Misst verfügbaren Platz via ResizeObserver, vermeidet halb abgeschnittene Karten am unteren Rand,
 * bietet touch-große Blätter-Steuerung (< 1 / 2 >) + horizontales Wischen und fällt auf schmalen
 * Viewports (enabled=false) sauber auf natürliches vertikales Scrollen zurück.
 */
export function PagedGrid<T>({
  items,
  getKey,
  renderItem,
  enabled,
  minItemWidth = 340,
  itemHeight = 250,
  gap = 14,
  minColumns = 1,
  maxColumns = 3,
  fallbackPerPage = 4,
  fallbackColumns = 2,
  resetKey,
  lang = 'de',
  ariaLabel,
  fallbackGridClassName = 'grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3',
  className = '',
  empty = null,
  testId = 'paged-grid',
}: PagedGridProps<T>) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [page, setPage] = useState(0);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  // Bei Filter-/Tab-/View-Wechsel sauber auf Seite 1 zurücksetzen.
  useEffect(() => {
    setPage(0);
  }, [resetKey]);

  useEffect(() => {
    if (!enabled) return;
    const node = hostRef.current;
    if (!node) return;

    const measure = () => {
      const rect = node.getBoundingClientRect();
      setSize((prev) =>
        Math.abs(prev.width - rect.width) > 2 || Math.abs(prev.height - rect.height) > 2
          ? { width: rect.width, height: rect.height }
          : prev
      );
    };

    measure();

    if (typeof ResizeObserver === 'function') {
      const ro = new ResizeObserver(measure);
      ro.observe(node);
      return () => ro.disconnect();
    }

    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [enabled]);

  // Zwei-Schritt-Berechnung: zuerst ohne Pager-Reserve prüfen, ob überhaupt > 1 Seite nötig ist.
  const layout = useMemo<GridPageLayout>(() => {
    const withoutPager = computeGridPageSize({
      width: size.width,
      height: size.height,
      minItemWidth,
      itemHeight,
      gap,
      minColumns,
      maxColumns,
      pagerHeight: 0,
      fallbackPerPage,
      fallbackColumns,
    });
    if (items.length <= withoutPager.perPage) return withoutPager;
    return computeGridPageSize({
      width: size.width,
      height: size.height,
      minItemWidth,
      itemHeight,
      gap,
      minColumns,
      maxColumns,
      pagerHeight: PAGER_RESERVE_PX,
      fallbackPerPage,
      fallbackColumns,
    });
  }, [size.width, size.height, minItemWidth, itemHeight, gap, minColumns, maxColumns, fallbackPerPage, fallbackColumns, items.length]);

  const { page: activePage, totalPages, start, pageItems } = useMemo(
    () => slicePage(items, page, layout.perPage),
    [items, page, layout.perPage]
  );

  // Falls sich items.length oder perPage verkleinert hat, Seitenindex nachführen.
  useEffect(() => {
    if (page !== activePage) setPage(activePage);
  }, [page, activePage]);

  if (items.length === 0) {
    return <>{empty}</>;
  }

  // Mobil / Nicht-Paging-Modus: natürliches vertikales Scrollen mit allen Elementen.
  if (!enabled) {
    return (
      <div className={`${fallbackGridClassName} ${className}`.trim()} data-testid={testId} data-paged="false">
        {items.map((item, idx) => (
          <div key={getKey(item, idx)} className="min-w-0">
            {renderItem(item, idx)}
          </div>
        ))}
      </div>
    );
  }

  const goPrev = () => setPage((p) => Math.max(0, p - 1));
  const goNext = () => setPage((p) => Math.min(totalPages - 1, p + 1));

  const gridStyle: CSSProperties = {
    gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))`,
    gridTemplateRows: `repeat(${Math.min(layout.rows, Math.max(1, Math.ceil(pageItems.length / layout.columns)))}, minmax(0, 1fr))`,
    gap: `${gap}px`,
  };

  return (
    <div
      ref={hostRef}
      className={`oh-paged-root ${className}`.trim()}
      data-testid={testId}
      data-paged="true"
      data-page={activePage + 1}
      data-total-pages={totalPages}
      aria-label={ariaLabel}
      onTouchStart={(e) => {
        if (totalPages <= 1) return;
        const touch = e.touches[0];
        if (!touch) return;
        touchStartRef.current = { x: touch.clientX, y: touch.clientY };
      }}
      onTouchEnd={(e) => {
        const startPos = touchStartRef.current;
        touchStartRef.current = null;
        if (!startPos || totalPages <= 1) return;
        const touch = e.changedTouches[0];
        if (!touch) return;
        const dir = resolveSwipeDirection(touch.clientX - startPos.x, touch.clientY - startPos.y);
        if (dir === 1) goNext();
        else if (dir === -1) goPrev();
      }}
    >
      <div className="oh-paged-grid" style={gridStyle} data-testid={`${testId}-viewport`}>
        {pageItems.map((item, localIdx) => {
          const globalIdx = start + localIdx;
          return (
            <div key={getKey(item, globalIdx)} className="oh-paged-cell" data-testid={`${testId}-item`}>
              {renderItem(item, globalIdx)}
            </div>
          );
        })}
      </div>

      {totalPages > 1 && (
        <nav
          className="oh-paged-controls"
          aria-label={lang === 'de' ? 'Seitennavigation' : 'Pagination'}
          data-testid="paged-controls"
        >
          <button
            type="button"
            onClick={goPrev}
            disabled={activePage <= 0}
            aria-label={lang === 'de' ? 'Vorherige Seite' : 'Previous page'}
            data-testid="paged-prev"
            className="oh-shell-touch oh-paged-btn"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>

          <span className="oh-paged-indicator" data-testid="paged-indicator" aria-live="polite">
            {activePage + 1} / {totalPages}
          </span>

          <button
            type="button"
            onClick={goNext}
            disabled={activePage >= totalPages - 1}
            aria-label={lang === 'de' ? 'Nächste Seite' : 'Next page'}
            data-testid="paged-next"
            className="oh-shell-touch oh-paged-btn"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </nav>
      )}
    </div>
  );
}

export interface PagedListProps<T> {
  items: readonly T[];
  getKey: (item: T, index: number) => string;
  renderItem: (item: T, index: number) => ReactNode;
  enabled: boolean;
  itemHeight?: number;
  gap?: number;
  fallbackPerPage?: number;
  resetKey?: string | number;
  lang?: 'de' | 'en';
  ariaLabel?: string;
  fallbackListClassName?: string;
  className?: string;
  empty?: ReactNode;
  testId?: string;
}

/** Einspaltiger Listen-Container auf Basis von PagedGrid (für Kiosk-Listen ohne Abschneiden). */
export function PagedList<T>({
  itemHeight = 64,
  gap = 8,
  fallbackPerPage = 6,
  fallbackListClassName = 'flex flex-col gap-2',
  testId = 'paged-list',
  ...rest
}: PagedListProps<T>) {
  return (
    <PagedGrid
      {...rest}
      minItemWidth={200}
      itemHeight={itemHeight}
      gap={gap}
      minColumns={1}
      maxColumns={1}
      fallbackColumns={1}
      fallbackPerPage={fallbackPerPage}
      fallbackGridClassName={fallbackListClassName}
      testId={testId}
    />
  );
}
