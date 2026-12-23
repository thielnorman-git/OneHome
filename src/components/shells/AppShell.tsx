import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AgentWakeSlot } from '../AgentWakeSlot';
import { Plus } from 'lucide-react';
import { OneHomeMark } from '../ui/OneHomeLogo';
import {
  ToolbarDrawerContext,
  type ContextualFabAction,
  type ToolbarDrawerContextValue,
  type ToolbarDrawerMeta,
} from '../../context/ToolbarDrawerContext';
import NavDrawer from './NavDrawer';
import { CardTabsHeader } from './ShellHeader';
import ToolbarDrawer from './ToolbarDrawer';
import WeatherOverlay from './WeatherOverlay';
import type { ShellNavItem, ShellProps } from './shellTypes';

/** Kurze, ellipsenfreie Beschriftungen für die Karteikartenleiste; volle Namen bleiben im Tooltip & Drawer. */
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
  variant: 'tabs' | 'top';
  lang: 'de' | 'en';
}

function NavList({ items, activeId, onSelect, variant, lang }: NavListProps) {
  return (
    <>
      {items.map((item) => {
        const Icon = item.icon;
        const active = item.id === activeId;
        const tabClass =
          variant === 'tabs'
            ? `card-tab${active ? ' is-active' : ''}`
            : `card-tab--top${active ? ' is-active' : ''}`;
        const displayLabel = railTabLabel(item, lang);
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
            <Icon className={variant === 'tabs' ? 'card-tab-icon' : 'h-4 w-4 shrink-0'} />
            <span className={variant === 'tabs' ? 'card-tab-label' : 'truncate'}>{displayLabel}</span>
            {item.badge ? (
              <span
                data-suggestion-badge={item.id === 'shopping' ? 'true' : undefined}
                className={variant === 'tabs' ? 'oh-shell-badge card-tab-badge' : 'oh-shell-badge'}
              >
                <span aria-hidden="true">{item.badge}</span>
              </span>
            ) : null}
          </button>
        );
      })}
    </>
  );
}

/**
 * Card Board Shell: Karteikarten-Navigation wahlweise links (Seite) oder oben (Oben).
 * Aktiver Tab geht kantenlos in die Hauptfläche über; unter 1024 px übernimmt das Hamburger-Drawer.
 */
export function CardTabsShell(props: ShellProps) {
  const {
    drawer,
    navLayout,
    designPreset,
    hasDeviceOverride = false,
    items,
    activeId,
    onSelect,
    lang,
    colorMode,
    onChangeDesignPreset,
    onChangeNavLayout,
    onChangeColorMode,
    onResetDeviceAppearance,
    children,
    onOpenSettings,
    onOpenUpdateModal,
    updateAvailable = false,
    onEnterScreensaver,
    onEnterSleepMode,
    sleepPause,
    screensaverPause,
    onOpenRestart,
    deviceClass,
    weather,
  } = props;
  const [open, setOpen] = useDrawerState(drawer);
  const [weatherOpen, setWeatherOpen] = useState(false);
  const [toolbarOpen, setToolbarOpen] = useState(false);
  const [portalTarget, setPortalTarget] = useState<HTMLDivElement | null>(null);
  const [toolbarMeta, setToolbarMeta] = useState<ToolbarDrawerMeta>({});
  const [hasViewToolbar, setHasViewToolbar] = useState(false);
  const [fabAction, setFabAction] = useState<ContextualFabAction | null>(null);
  const fabTokenRef = useRef(0);
  const mainRef = useRef<HTMLDivElement | null>(null);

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

  const registerFabAction = useCallback((action: ContextualFabAction | null) => {
    const token = ++fabTokenRef.current;
    setFabAction(action);
    return () => {
      if (fabTokenRef.current === token) {
        setFabAction(null);
      }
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
      fabAction,
      registerFabAction,
    }),
    [toolbarOpen, closeToolbar, portalTarget, toolbarMeta, hasViewToolbar, registerMeta, fabAction, registerFabAction]
  );

  const brandButton = (
    <button
      type="button"
      onClick={onOpenUpdateModal}
      aria-label={
        lang === 'de'
          ? 'OneHome · Version & GitHub-Update prüfen'
          : 'OneHome · Check version & GitHub updates'
      }
      title={
        lang === 'de'
          ? 'OneHome · Version & GitHub-Update prüfen'
          : 'OneHome · Version & GitHub Update Check'
      }
      data-testid="shell-brand-update"
      className="card-rail-brand-btn"
    >
      <OneHomeMark className="h-7 w-7" />
      {updateAvailable && (
        <span
          className="oh-update-dot"
          data-testid="update-available-badge"
          aria-label={lang === 'de' ? 'Update verfügbar' : 'Update available'}
        />
      )}
    </button>
  );

  const showSideRail = !drawer && navLayout === 'left';
  const showTopRail = !drawer && navLayout === 'top';
  const showFloatingFab = (drawer || showTopRail) && Boolean(fabAction);
  const FabIcon = fabAction?.icon ?? Plus;

  return (
    <ToolbarDrawerContext.Provider value={toolbarCtx}>
      <div
        className="oh-shell oh-shell--card-tabs shell-card-tabs"
        data-shell="card-board"
        data-nav={navLayout}
        data-device-class={deviceClass}
        data-drawer={drawer ? 'true' : 'false'}
        data-has-fab={fabAction ? 'true' : 'false'}
      >
        {showSideRail && (
          <aside className="card-rail" data-testid="shell-rail">
            <div className="card-rail-top">
              <div className="card-rail-brand">{brandButton}</div>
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
              {fabAction && (
                <button
                  type="button"
                  onClick={fabAction.onClick}
                  aria-label={fabAction.label}
                  title={fabAction.label}
                  data-testid="shell-fab"
                  data-fab-action={fabAction.id}
                  className="card-fab"
                >
                  <FabIcon className="h-5 w-5" aria-hidden="true" />
                </button>
              )}
            </div>
          </aside>
        )}

        {showTopRail && (
          <div className="card-top-rail" data-testid="shell-topbar">
            <div className="card-top-brand-wrap">{brandButton}</div>
            <nav
              role="tablist"
              aria-orientation="horizontal"
              aria-label={lang === 'de' ? 'Hauptnavigation' : 'Main navigation'}
              className="card-top-tabs"
            >
              <NavList items={items} activeId={activeId} onSelect={onSelect} variant="top" lang={lang} />
            </nav>
          </div>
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
          <AgentWakeSlot place="strip" />
          <div ref={mainRef} className="oh-shell-main oh-shell-main--card" data-testid="shell-main">
            {children}
          </div>
        </div>

        {showFloatingFab && fabAction && (
          <button
            type="button"
            onClick={fabAction.onClick}
            aria-label={fabAction.label}
            title={fabAction.label}
            data-testid="shell-fab"
            data-fab-action={fabAction.id}
            className="card-fab card-fab--floating"
          >
            <FabIcon className="h-5 w-5" aria-hidden="true" />
          </button>
        )}

        {drawer && (
          <NavDrawer
            open={open}
            items={items}
            activeId={activeId}
            lang={lang}
            activeProfile={props.profiles?.find((p) => p.active)}
            familyAllView={props.familyAllView}
            canToggleFamilyAllView={props.canToggleFamilyAllView}
            onToggleFamilyAllView={props.onToggleFamilyAllView}
            onSelect={onSelect}
            onClose={() => setOpen(false)}
            onOpenUpdateModal={onOpenUpdateModal}
            updateAvailable={updateAvailable}
          />
        )}

        <ToolbarDrawer
          open={toolbarOpen}
          title={toolbarMeta.title}
          hasViewToolbar={hasViewToolbar}
          lang={lang}
          designPreset={designPreset}
          navLayout={navLayout}
          colorMode={colorMode}
          hasDeviceOverride={hasDeviceOverride}
          updateAvailable={updateAvailable}
          onChangeDesignPreset={onChangeDesignPreset}
          onChangeNavLayout={onChangeNavLayout}
          onChangeColorMode={onChangeColorMode}
          onResetDeviceAppearance={onResetDeviceAppearance}
          onClose={closeToolbar}
          onOpenSettings={onOpenSettings}
          onEnterScreensaver={onEnterScreensaver}
          onEnterSleepMode={onEnterSleepMode}
          sleepPause={sleepPause}
          screensaverPause={screensaverPause}
          onOpenRestart={onOpenRestart}
          onOpenUpdateModal={onOpenUpdateModal}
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

export default function AppShell(props: ShellProps) {
  return <CardTabsShell {...props} />;
}
