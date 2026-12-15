import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  navLayoutToShell,
  persistShellPrefs,
  readStoredOverrideMode,
  readStoredShell,
  readViewport,
  resolveLayout,
  type LayoutShell,
  type ResolvedLayout,
  type ShellOverrideMode,
  type ViewportState,
} from '../layoutConfig';
import { getInitialNavLayout } from '../theme';

export interface LayoutConfig extends ResolvedLayout {
  viewport: ViewportState;
  overrideMode: ShellOverrideMode;
  /** Gespeicherte manuelle Wahl (unabhängig vom Modus). */
  manualShell: LayoutShell;
  setOverrideMode: (mode: ShellOverrideMode) => void;
  setManualShell: (shell: LayoutShell) => void;
}

const LayoutConfigContext = createContext<LayoutConfig | null>(null);

export function LayoutConfigProvider({ children }: { children: ReactNode }) {
  const [viewport, setViewport] = useState<ViewportState>(() => readViewport());
  // Erste manuelle Wahl folgt der bisherigen Navigation (top -> bento-top, left -> sidebar-classic).
  const [manualShell, setManualShellState] = useState<LayoutShell>(() =>
    readStoredShell(navLayoutToShell(getInitialNavLayout()))
  );
  const [overrideMode, setOverrideModeState] = useState<ShellOverrideMode>(() => readStoredOverrideMode());

  useEffect(() => {
    const update = () => setViewport(readViewport());
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    const mq = window.matchMedia?.('(pointer: coarse)');
    mq?.addEventListener?.('change', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      mq?.removeEventListener?.('change', update);
    };
  }, []);

  const setOverrideMode = useCallback(
    (mode: ShellOverrideMode) => {
      setOverrideModeState(mode);
      persistShellPrefs(manualShell, mode);
    },
    [manualShell]
  );

  const setManualShell = useCallback(
    (shell: LayoutShell) => {
      setManualShellState(shell);
      // Eine ausdrückliche Wahl schaltet auf manuell.
      setOverrideModeState('manual');
      persistShellPrefs(shell, 'manual');
    },
    []
  );

  const value = useMemo<LayoutConfig>(
    () => ({
      ...resolveLayout(viewport, overrideMode, manualShell),
      viewport,
      overrideMode,
      manualShell,
      setOverrideMode,
      setManualShell,
    }),
    [viewport, overrideMode, manualShell, setOverrideMode, setManualShell]
  );

  return <LayoutConfigContext.Provider value={value}>{children}</LayoutConfigContext.Provider>;
}

export function useLayoutConfig(): LayoutConfig {
  const ctx = useContext(LayoutConfigContext);
  if (!ctx) throw new Error('useLayoutConfig braucht einen LayoutConfigProvider');
  return ctx;
}
