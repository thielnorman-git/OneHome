import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';

interface UsePointerReorderOptions<T extends string> {
  enabled: boolean;
  onReorder: (sourceId: T, targetId: T) => void;
  /** Data attribute name placed on every reorderable item container. */
  dataAttr?: string;
}

/**
 * Touch-, Pen- & Mouse-compatible drag-to-reorder hook using Pointer Events.
 * Attach `getHandleProps(id)` ONLY to the drag handle (`touch-action: none`)
 * so normal vertical scrolling on the rest of the card is never blocked.
 */
export function usePointerReorder<T extends string>({
  enabled,
  onReorder,
  dataAttr = 'data-reorder-id',
}: UsePointerReorderOptions<T>) {
  const [draggingId, setDraggingId] = useState<T | null>(null);
  const [overId, setOverId] = useState<T | null>(null);

  const activeRef = useRef<{
    id: T;
    pointerId: number;
    startX: number;
    startY: number;
    activated: boolean;
    overId: T | null;
  } | null>(null);

  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;

  const findTargetIdAtPoint = useCallback(
    (x: number, y: number): T | null => {
      if (typeof document === 'undefined') return null;
      const elements = document.elementsFromPoint(x, y);
      for (const el of elements) {
        const host = el.closest?.(`[${dataAttr}]`);
        if (host) {
          const val = host.getAttribute(dataAttr);
          if (val) return val as T;
        }
      }
      return null;
    },
    [dataAttr]
  );

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const state = activeRef.current;
      if (!state || e.pointerId !== state.pointerId) return;

      const dx = e.clientX - state.startX;
      const dy = e.clientY - state.startY;
      if (!state.activated) {
        if (Math.hypot(dx, dy) < 6) return;
        state.activated = true;
        setDraggingId(state.id);
      }

      if (e.cancelable) e.preventDefault();
      const hit = findTargetIdAtPoint(e.clientX, e.clientY);
      const nextOver = hit && hit !== state.id ? hit : null;
      if (nextOver !== state.overId) {
        state.overId = nextOver;
        setOverId(nextOver);
      }
    };

    const finishDrag = (e: PointerEvent, commit: boolean) => {
      const state = activeRef.current;
      if (!state || e.pointerId !== state.pointerId) return;
      activeRef.current = null;
      if (commit && state.activated && state.overId && state.overId !== state.id) {
        onReorderRef.current(state.id, state.overId);
      }
      setDraggingId(null);
      setOverId(null);
    };

    const handlePointerUp = (e: PointerEvent) => finishDrag(e, true);
    const handlePointerCancel = (e: PointerEvent) => finishDrag(e, false);

    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
    };
  }, [findTargetIdAtPoint]);

  const getHandleProps = useCallback(
    (id: T) => {
      if (!enabled) return {};
      return {
        onPointerDown: (e: React.PointerEvent) => {
          if (e.button !== 0 && e.pointerType === 'mouse') return;
          activeRef.current = {
            id,
            pointerId: e.pointerId,
            startX: e.clientX,
            startY: e.clientY,
            activated: false,
            overId: null,
          };
          try {
            (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          } catch {
            // ignore if pointer capture is not supported
          }
        },
        style: { touchAction: 'none' } as React.CSSProperties,
      };
    },
    [enabled]
  );

  const getItemProps = useCallback(
    (id: T) => ({
      [dataAttr]: id,
    }),
    [dataAttr]
  );

  return {
    draggingId,
    overId,
    getHandleProps,
    getItemProps,
  };
}
