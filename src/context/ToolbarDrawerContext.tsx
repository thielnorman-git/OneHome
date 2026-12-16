import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface ToolbarDrawerMeta {
  title?: string;
  badgeCount?: number;
}

export interface ToolbarDrawerContextValue {
  /** Nur in CardTabsShell aktiv; andere Shells und Standard-Ansicht erhalten null. */
  isCardTabs: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  close: () => void;
  portalTarget: HTMLDivElement | null;
  meta: ToolbarDrawerMeta;
  hasViewToolbar: boolean;
  registerMeta: (meta: ToolbarDrawerMeta) => () => void;
}

export const ToolbarDrawerContext = createContext<ToolbarDrawerContextValue | null>(null);

export function useToolbarDrawer(): ToolbarDrawerContextValue | null {
  return useContext(ToolbarDrawerContext);
}

interface ToolbarDrawerPortalProps {
  title?: string;
  badgeCount?: number;
  children: ReactNode;
}

/**
 * Rendert sekundäre Ansichts-Toolbars (Filter, Sync, Layout-Anpassung) im card-tabs-Modus
 * per Portal in den Rechts-Drawer, ohne den React-Zustand aus der jeweiligen Ansicht auszulagern.
 */
export function ToolbarDrawerPortal({ title, badgeCount = 0, children }: ToolbarDrawerPortalProps) {
  const ctx = useToolbarDrawer();
  const registerMeta = ctx?.registerMeta;

  useEffect(() => {
    if (!registerMeta) return;
    return registerMeta({ title, badgeCount });
  }, [registerMeta, title, badgeCount]);

  if (!ctx?.isCardTabs || !ctx.portalTarget) return null;
  return createPortal(children, ctx.portalTarget);
}
