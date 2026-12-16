import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  readViewport,
  resolveLayout,
  type ResolvedLayout,
  type ViewportState,
} from '../layoutConfig';

export interface LayoutConfig extends ResolvedLayout {
  viewport: ViewportState;
}

const LayoutConfigContext = createContext<LayoutConfig | null>(null);

export function LayoutConfigProvider({ children }: { children: ReactNode }) {
  const [viewport, setViewport] = useState<ViewportState>(() => readViewport());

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

  const value = useMemo<LayoutConfig>(
    () => ({
      ...resolveLayout(viewport),
      viewport,
    }),
    [viewport]
  );

  return <LayoutConfigContext.Provider value={value}>{children}</LayoutConfigContext.Provider>;
}

export function useLayoutConfig(): LayoutConfig {
  const ctx = useContext(LayoutConfigContext);
  if (!ctx) throw new Error('useLayoutConfig braucht einen LayoutConfigProvider');
  return ctx;
}
