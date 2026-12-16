import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Home, Plus } from 'lucide-react';
import type { LayoutShell } from '../../layoutConfig';
import {
  ToolbarDrawerContext,
  type ToolbarDrawerContextValue,
  type ToolbarDrawerMeta,
} from '../../context/ToolbarDrawerContext';
import NavDrawer from './NavDrawer';
import ShellHeader, { CardTabsHeader } from './ShellHeader';
import ToolbarDrawer from './ToolbarDrawer';
import WeatherOverlay from './WeatherOverlay';
import type { ShellNavItem, ShellProps } from './shellTypes';

/** Kurze, ellipsenfreie Beschriftungen für die 84-px-Karteikartenleiste; volle Namen bleiben im Tooltip & Drawer. */
function railTabLabel(item: ShellNavItem, lang: 'de' | 'en'): string {
  if (lang === 'de') {
    switch (item.id) {
      case 'smarthome':
        return 'Smart Home';
      case 'timetables':
        return 'Stundenplan';
      case 'meals':
        return 'Essen';
      case 'shopping':
        return 'Einkauf';
      case 'media':
        return 'Media';
      case 'services':
        return 'Dienste';
      default:
        return item.label;
    }
  }
  switch (item.id) {
    case 'smarthome':
      return 'Home';
    case 'timetables':
      return 'School';
    case 'meals':
      return 'Meals';
    case 'shopping':
      return 'Shopping';
    case 'media':
      return 'Media';
    case 'services':
      return 'Services';
    default:
      return item.label;
  }
}

function useDrawerState(drawer: boolean) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!drawer) setOpen(false);
  }, [drawer]);
  return [open, setOpen] as const;
}

interface NavListProps {
  items: ShellNavItem[];
  activeId: string;
  onSelect: (id: string) => void;
  variant: 'tabs' | 'bar' | 'list';
  lang: 'de' | 'en';
}

function NavList({ items, activeId, onSelect, variant, lang }: NavListProps) {
  return (
    <>
      {items.map((item) => {
        const Icon = item.icon;
        const active = item.id === activeId;
        const tabClass = variant === 'tabs' ? `card-tab${active ? ' is-active' : ''}` : `oh-shell-navitem--${variant}`;
        const displayLabel = variant === 'tabs' ? railTabLabel(item, lang) : item.label;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={item.label}
            title={item.label}
            data-testid={`shell-nav-${item.id}`}
            onClick={() => onSelect(item.id)}
            className={`oh-shell-navitem oh-shell-touch ${tabClass}`}
            data-active={active ? 'true' : 'false'}
          >
            <Icon className={variant === 'tabs' ? 'card-tab-icon' : 'h-5 w-5 shrink-0'} />
            <span className={variant === 'tabs' ? 'card-tab-label' : 'truncate'}>{displayLabel}</span>
            {item.badge ? (
              <span className={variant === 'tabs' ? 'oh-shell-badge card-tab-badge' : 'oh-shell-badge'}>
                {item.badge}
              </span>
            ) : null}
          </button>
        );
      })}
    </>
  );
}

/** Karteikarten-Navigation links; aktiver Tab geht kantenlos in die Hauptfläche über. */
function CardTabsShell(props: ShellProps) {
  const { drawer, items, activeId, onSelect, lang, children, onOpenQuickAction, onOpenSettings, deviceClass, weather } = props;
  const [open, setOpen] = useDrawerState(drawer);
  const [weatherOpen, setWeatherOpen] = useState(false);
  const [toolbarOpen, setToolbarOpen] = useState(false);
  const [portalTarget, setPortalTarget] = useState<HTMLDivElement | null>(null);
  const [toolbarMeta, setToolbarMeta] = useState<ToolbarDrawerMeta>({});
  const [hasViewToolbar, setHasViewToolbar] = useState(false);
  const mainRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
    mainRef.current?.querySelector('#onehome-main')?.scrollTo({ top: 0 });
    setToolbarOpen(false);
  }, [activeId]);

  const registerMeta = useCallback((meta: ToolbarDrawerMeta) => {
    setToolbarMeta(meta);
    setHasViewToolbar(true);
    return () => {
      setHasViewToolbar(false);
      setToolbarMeta({});
    };
  }, []);

  const closeToolbar = useCallback(() => setToolbarOpen(false), []);

  const toolbarCtx = useMemo<ToolbarDrawerContextValue>(
    () => ({
      isCardTabs: true,
      open: toolbarOpen,
      setOpen: setToolbarOpen,
      close: closeToolbar,
      portalTarget,
      meta: toolbarMeta,
      hasViewToolbar,
      registerMeta,
    }),
    [toolbarOpen, closeToolbar, portalTarget, toolbarMeta, hasViewToolbar, registerMeta]
  );

  return (
    <ToolbarDrawerContext.Provider value={toolbarCtx}>
      <div
        className="oh-shell oh-shell--card-tabs shell-card-tabs"
        data-shell="card-tabs"
        data-device-class={deviceClass}
        data-drawer={drawer ? 'true' : 'false'}
      >
        {!drawer && (
          <aside className="card-rail" data-testid="shell-rail">
            <div className="card-rail-top">
              <div className="card-rail-brand" aria-hidden="true">
                <span className="card-rail-mark">
                  <Home className="h-4 w-4" />
                </span>
              </div>
              <nav
                role="tablist"
                aria-orientation="vertical"
                aria-label={lang === 'de' ? 'Hauptnavigation' : 'Main navigation'}
                className="card-rail-tabs"
              >
                <NavList items={items} activeId={activeId} onSelect={onSelect} variant="tabs" lang={lang} />
              </nav>
            </div>
            <div className="card-rail-footer">
              <button
                type="button"
                onClick={onOpenQuickAction}
                aria-label={lang === 'de' ? 'Schnellaktion öffnen' : 'Open quick action'}
                title={lang === 'de' ? 'Schnellaktion' : 'Quick action'}
                data-testid="shell-fab"
                className="card-fab"
              >
                <Plus className="h-5 w-5" />
              </button>
            </div>
          </aside>
        )}

        <div className="card-stage">
          <CardTabsHeader
            {...props}
            showMenuButton={drawer}
            onOpenMenu={() => setOpen(true)}
            onOpenWeather={() => setWeatherOpen(true)}
            onOpenToolbar={() => setToolbarOpen(true)}
            toolbarOpen={toolbarOpen}
            toolbarBadgeCount={toolbarMeta.badgeCount ?? 0}
            toolbarHasContent={hasViewToolbar}
          />
          <main ref={mainRef} className="oh-shell-main oh-shell-main--card" data-testid="shell-main">
            {children}
          </main>
        </div>

        {drawer && (
          <button
            type="button"
            onClick={onOpenQuickAction}
            aria-label={lang === 'de' ? 'Schnellaktion öffnen' : 'Open quick action'}
            title={lang === 'de' ? 'Schnellaktion' : 'Quick action'}
            data-testid="shell-fab"
            className="card-fab card-fab--floating"
          >
            <Plus className="h-5 w-5" />
          </button>
        )}

        {drawer && (
          <NavDrawer
            open={open}
            items={items}
            activeId={activeId}
            lang={lang}
            onSelect={onSelect}
            onClose={() => setOpen(false)}
          />
        )}

        <ToolbarDrawer
          open={toolbarOpen}
          title={toolbarMeta.title}
          hasViewToolbar={hasViewToolbar}
          lang={lang}
          onClose={closeToolbar}
          onOpenSettings={onOpenSettings}
          onPortalTarget={setPortalTarget}
        />

        <WeatherOverlay
          open={weatherOpen}
          weather={weather ?? null}
          lang={lang}
          onClose={() => setWeatherOpen(false)}
        />
      </div>
    </ToolbarDrawerContext.Provider>
  );
}

/** Obere Navigation mit ruhigem Raster für breite Ansichten. */
function BentoTopShell(props: ShellProps) {
  const { drawer, items, activeId, onSelect, lang, children, deviceClass } = props;
  const [open, setOpen] = useDrawerState(drawer);
  return (
    <div className="oh-shell oh-shell--bento-top" data-shell="bento-top" data-device-class={deviceClass}>
      <ShellHeader {...props} profiles={undefined} showMenuButton={drawer} onOpenMenu={() => setOpen(true)}>
        {!drawer && (
          <nav
            role="tablist"
            aria-label={lang === 'de' ? 'Hauptnavigation' : 'Main navigation'}
            className="oh-shell-topbar"
            data-testid="shell-topbar"
          >
            <NavList items={items} activeId={activeId} onSelect={onSelect} variant="bar" lang={lang} />
          </nav>
        )}
      </ShellHeader>
      <main className="oh-shell-main oh-shell-main--bento" data-testid="shell-main">
        <div className="oh-shell-bento">{children}</div>
      </main>
      {drawer && (
        <NavDrawer open={open} items={items} activeId={activeId} lang={lang} onSelect={onSelect} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}

/** Bisherige klassische Navigation (linke Seitenleiste) als wählbare Shell. */
function ClassicSidebarShell(props: ShellProps) {
  const { drawer, items, activeId, onSelect, lang, children, deviceClass } = props;
  const [open, setOpen] = useDrawerState(drawer);
  return (
    <div className="oh-shell oh-shell--sidebar-classic" data-shell="sidebar-classic" data-device-class={deviceClass}>
      <ShellHeader {...props} profiles={undefined} showMenuButton={drawer} onOpenMenu={() => setOpen(true)} />
      <div className="oh-shell-split">
        {!drawer && (
          <nav
            role="tablist"
            aria-orientation="vertical"
            aria-label={lang === 'de' ? 'Hauptnavigation' : 'Main navigation'}
            className="oh-shell-sidebar"
            data-testid="shell-sidebar"
          >
            <NavList items={items} activeId={activeId} onSelect={onSelect} variant="list" lang={lang} />
          </nav>
        )}
        <main className="oh-shell-main" data-testid="shell-main">
          {children}
        </main>
      </div>
      {drawer && (
        <NavDrawer open={open} items={items} activeId={activeId} lang={lang} onSelect={onSelect} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}

const SHELLS: Record<LayoutShell, (props: ShellProps) => React.ReactElement> = {
  'card-tabs': CardTabsShell,
  'bento-top': BentoTopShell,
  'sidebar-classic': ClassicSidebarShell,
};

export default function AppShell({ shell, ...props }: ShellProps & { shell: LayoutShell }) {
  const Shell = SHELLS[shell];
  return <Shell {...props} />;
}

export { CardTabsShell, BentoTopShell, ClassicSidebarShell };
