import { createContext, useContext, useEffect, useRef, type ComponentType, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface ToolbarDrawerMeta {
  title?: string;
  badgeCount?: number;
}

export interface ContextualFabAction {
  /** Eindeutige Kennung für Tests & Debugging (z. B. 'calendar-new-event'). */
  id: string;
  /** Barrierefreies Label & Tooltip für die jeweils aktive Aktion. */
  label: string;
  /** Optionales Lucide-Icon (Standard: Plus). */
  icon?: ComponentType<{ className?: string }>;
  /** Wird beim Tippen auf den kontextbezogenen +-Button ausgeführt. */
  onClick: () => void;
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
  /** Aktuelle kontextbezogene Aktion für den Shell-FAB (`null` = Button ausgeblendet). */
  fabAction: ContextualFabAction | null;
  registerFabAction: (action: ContextualFabAction | null) => () => void;
}

export const ToolbarDrawerContext = createContext<ToolbarDrawerContextValue | null>(null);

export function useToolbarDrawer(): ToolbarDrawerContextValue | null {
  return useContext(ToolbarDrawerContext);
}

/**
 * Registriert die kontextbezogene Aktion für den Floating-+-Button der aktuellen View/Sub-View.
 * Übergibt man `null` (oder verlässt die Ansicht), wird der Button automatisch ausgeblendet.
 */
export function useContextualFab(action: ContextualFabAction | null): void {
  const ctx = useToolbarDrawer();
  const registerFabAction = ctx?.registerFabAction;
  const onClickRef = useRef(action?.onClick);
  onClickRef.current = action?.onClick;

  const id = action?.id;
  const label = action?.label;
  const icon = action?.icon;

  useEffect(() => {
    if (!registerFabAction) return;
    if (!id || !label) {
      return registerFabAction(null);
    }
    return registerFabAction({
      id,
      label,
      icon,
      onClick: () => onClickRef.current?.(),
    });
  }, [registerFabAction, id, label, icon]);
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
