import { useCallback, useState } from 'react';

/**
 * Tells whether an element is at least `minWidth` wide. Time grids only become a horizontal scroll
 * container when they do not fit: a scroll container would stop their header from sticking to the page.
 */
export function useFitsWidth(minWidth: number): [(node: HTMLDivElement | null) => void | (() => void), boolean] {
  const [width, setWidth] = useState(0);
  const ref = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    setWidth(node.clientWidth);
    if (typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(() => setWidth(node.clientWidth));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width >= minWidth];
}
