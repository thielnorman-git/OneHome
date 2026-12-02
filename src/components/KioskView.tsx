import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Calendar,
  CheckSquare,
  ExternalLink,
  Eye,
  EyeOff,
  GraduationCap,
  Maximize,
  Minimize,
  Minimize2,
  Power,
  SlidersHorizontal,
  Thermometer,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import type {
  CalendarEvent,
  FamilyProfile,
  KioskModuleConfig,
  KioskModuleId,
  NetworkSnapshot,
  TodoList,
  TransitFeedSnapshot,
  WeatherForecastData,
} from '@shared/types';
import { WeatherWidget } from './WeatherWidget';
import { TransitAlertsCompactWidget } from './TransitAlertsView';
import { EventDetailModal } from './calendar/EventDetailModal';
import { EmbeddedWebViewer } from './EmbeddedWebViewer';
import { ProfileSwitcher } from './ProfileSwitcher';
import { useI18n } from '../i18n';

const DEFAULT_KIOSK_LAYOUT: KioskModuleConfig[] = [
  { id: 'weather', visible: true, colSpan: 2 },
  { id: 'transit', visible: true, colSpan: 1 },
  { id: 'smarthome', visible: true, colSpan: 1 },
  { id: 'calendars', visible: true, colSpan: 1 },
  { id: 'timetables', visible: true, colSpan: 1 },
  { id: 'todos', visible: true, colSpan: 1 },
  { id: 'dashboards', visible: true, colSpan: 2 },
];

interface KioskViewProps {
  snapshot: NetworkSnapshot;
  weather: WeatherForecastData | null;
  transitFeed?: TransitFeedSnapshot | null;
  todoLists: TodoList[];
  profiles: FamilyProfile[];
  activeProfile: FamilyProfile | null;
  hiddenServiceIds: string[];
  visibleCalendarIds: string[];
  kioskLayout?: KioskModuleConfig[];
  onRequestSelectProfile: (profileId: string | '') => void;
  onUpdateKioskLayout?: (next: KioskModuleConfig[]) => Promise<void>;
  onToggleCalendarVisibility: (id: string) => void;
  onExitKiosk: () => void;
  onToggleEntity: (id: string) => void;
}

export function KioskView({
  snapshot,
  weather,
  transitFeed,
  todoLists,
  profiles,
  activeProfile,
  hiddenServiceIds,
  visibleCalendarIds,
  kioskLayout,
  onRequestSelectProfile,
  onUpdateKioskLayout,
  onToggleCalendarVisibility,
  onExitKiosk,
  onToggleEntity,
}: KioskViewProps) {
  const { t, locale, lang } = useI18n();
  const [now, setNow] = useState(() => new Date());
  const [autoHideControls, setAutoHideControls] = useState(true);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(() => Boolean(document.fullscreenElement));
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [showCustomize, setShowCustomize] = useState(false);
  const [embeddedTarget, setEmbeddedTarget] = useState<{ url: string; title: string } | null>(null);
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const layout = useMemo(() => {
    const base = kioskLayout?.length ? kioskLayout : DEFAULT_KIOSK_LAYOUT;
    const map = new Map(base.map((m) => [m.id, m]));
    const result: KioskModuleConfig[] = [...base];
    for (const def of DEFAULT_KIOSK_LAYOUT) {
      if (!map.has(def.id)) result.push(def);
    }
    return result;
  }, [kioskLayout]);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    void document.documentElement.requestFullscreen?.().catch(() => {});
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      if (document.fullscreenElement) {
        void document.exitFullscreen?.().catch(() => {});
      }
    };
  }, []);

  useEffect(() => {
    const scheduleHide = () => {
      setControlsVisible(true);
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      if (autoHideControls && !showCustomize) {
        hideTimerRef.current = setTimeout(() => setControlsVisible(false), 4000);
      }
    };

    scheduleHide();
    const onActivity = () => scheduleHide();
    window.addEventListener('mousemove', onActivity);
    window.addEventListener('touchstart', onActivity);
    window.addEventListener('keydown', onActivity);
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
      window.removeEventListener('mousemove', onActivity);
      window.removeEventListener('touchstart', onActivity);
      window.removeEventListener('keydown', onActivity);
    };
  }, [autoHideControls, showCustomize]);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen?.();
    } else {
      void document.documentElement.requestFullscreen?.().catch(() => {});
    }
  };

  const handleExit = () => {
    if (activeProfile && !activeProfile.permissions.canExitKiosk) {
      onExitKiosk();
      return;
    }
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => {});
    }
    onExitKiosk();
  };

  const updateModule = (id: KioskModuleId, patch: Partial<KioskModuleConfig>) => {
    const next = layout.map((m) => (m.id === id ? { ...m, ...patch } : m));
    void onUpdateKioskLayout?.(next);
  };

  const moveModule = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= layout.length) return;
    const next = [...layout];
    [next[idx], next[target]] = [next[target], next[idx]];
    void onUpdateKioskLayout?.(next);
  };

  const moduleLabels: Record<KioskModuleId, string> = {
    weather: lang === 'de' ? 'Vollständiges Wetter' : 'Full Weather',
    transit: lang === 'de' ? 'Nahverkehr & Störungen' : 'Public Transit Alerts',
    smarthome: 'Smart Home',
    calendars: t('nav.calendars'),
    timetables: t('nav.timetables'),
    todos: t('nav.todos'),
    dashboards: t('hub.dashboards.title'),
  };

  const activeCalFilter = visibleCalendarIds.length > 0 ? new Set(visibleCalendarIds) : null;
  const upcomingCalendars = snapshot.calendarEvents
    .filter((ev) => {
      if (ev.sourceType === 'webuntis') return false;
      if (activeCalFilter && !activeCalFilter.has(ev.sourceId)) return false;
      return new Date(ev.end).getTime() >= Date.now();
    })
    .slice(0, 6);

  const assignedUntisSet =
    activeProfile && activeProfile.assignedTimetableIds.length > 0
      ? new Set(activeProfile.assignedTimetableIds)
      : null;
  const upcomingUntis = snapshot.calendarEvents
    .filter((ev) => {
      if (ev.sourceType !== 'webuntis') return false;
      if (assignedUntisSet && !assignedUntisSet.has(ev.sourceId)) return false;
      return new Date(ev.end).getTime() >= Date.now();
    })
    .slice(0, 6);

  const assignedTodoSet =
    activeProfile && activeProfile.assignedTodoListIds.length > 0
      ? new Set(activeProfile.assignedTodoListIds)
      : null;
  const filteredTodoLists = assignedTodoSet
    ? todoLists.filter((l) => assignedTodoSet.has(l.id))
    : todoLists;
  const openTodos = (filteredTodoLists.length > 0 ? filteredTodoLists : todoLists)
    .flatMap((l) => l.items.filter((i) => !i.done).map((it) => ({ ...it, listName: l.name, color: l.color })))
    .slice(0, 8);

  const switches = snapshot.smartHome.filter((e) => e.controllable).slice(0, 8);
  const sensors = snapshot.smartHome.filter((e) => !e.controllable && e.numericValue !== undefined).slice(0, 4);
  const hiddenSvcSet = new Set(hiddenServiceIds);
  const dashboards = snapshot.services.filter((s) => !hiddenSvcSet.has(s.id)).slice(0, 8);

  if (embeddedTarget) {
    return (
      <div className="min-h-screen bg-slate-950 p-4 text-slate-100">
        <EmbeddedWebViewer
          url={embeddedTarget.url}
          title={embeddedTarget.title}
          onClose={() => setEmbeddedTarget(null)}
        />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 p-6 text-slate-100 select-none">
      {/* Kiosk Top Bar */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-4">
        <div>
          <div className="font-mono text-4xl font-bold tracking-tight text-white tabular-nums sm:text-5xl">
            {now.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
            <span className="ml-1.5 text-xl font-normal text-slate-500">
              {String(now.getSeconds()).padStart(2, '0')}
            </span>
          </div>
          <div className="mt-0.5 text-sm text-slate-400">
            OneHome · {now.toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {profiles.length > 0 && (
            <ProfileSwitcher
              profiles={profiles}
              activeProfile={activeProfile}
              variant="kiosk"
              onRequestSelectProfile={onRequestSelectProfile}
            />
          )}
          <div className="flex items-center gap-2 rounded-2xl border border-slate-800 bg-slate-900/80 px-3.5 py-2 text-xs tabular-nums">
            <Wifi className="h-4 w-4 text-cyan-400" />
            <span>
              <strong>{snapshot.stats.onlineDevices}</strong> online · {snapshot.stats.avgLatencyMs} ms
            </span>
          </div>
          <div className="flex items-center gap-2 rounded-2xl border border-slate-800 bg-slate-900/80 px-3.5 py-2 text-xs tabular-nums">
            <Zap className="h-4 w-4 text-emerald-400" />
            <span>
              Solar <strong>{snapshot.stats.solarGenW}W</strong> · <strong>{snapshot.stats.powerDrawW}W</strong>
            </span>
          </div>

          <div
            className={`flex items-center gap-2 transition-opacity duration-300 ${
              controlsVisible ? 'opacity-100' : 'pointer-events-none opacity-0'
            }`}
          >
            <button
              type="button"
              onClick={() => setShowCustomize(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-cyan-400" />
              <span>{lang === 'de' ? 'Kiosk anpassen' : 'Customize'}</span>
            </button>
            <button
              type="button"
              onClick={() => setAutoHideControls((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800"
            >
              {autoHideControls ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={toggleFullscreen}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800"
            >
              {isFullscreen ? <Minimize className="h-3.5 w-3.5" /> : <Maximize className="h-3.5 w-3.5" />}
            </button>
            <button
              type="button"
              onClick={handleExit}
              className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3.5 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
            >
              <Minimize2 className="h-4 w-4" /> {t('kiosk.exit')}
            </button>
          </div>
        </div>
      </div>

      {/* Modular Kiosk Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {layout
          .filter((m) => m.visible)
          .map((mod) => {
            const spanClass = mod.colSpan === 2 ? 'lg:col-span-2' : 'lg:col-span-1';

            if (mod.id === 'weather') {
              return (
                <div key={mod.id} className={spanClass}>
                  <WeatherWidget weather={weather} />
                </div>
              );
            }

            if (mod.id === 'transit') {
              return (
                <div key={mod.id} className={spanClass}>
                  <TransitAlertsCompactWidget
                    feed={transitFeed ?? null}
                    limit={4}
                    onOpenInApp={(url, title) => setEmbeddedTarget({ url, title })}
                  />
                </div>
              );
            }

            if (mod.id === 'smarthome') {
              return (
                <div key={mod.id} className={`space-y-3 ${spanClass}`}>
                  {sensors.length > 0 && (
                    <div className="grid grid-cols-2 gap-3">
                      {sensors.map((s) => (
                        <div key={s.id} className="np-card rounded-3xl p-4">
                          <div className="flex items-center gap-1.5 text-xs text-slate-400">
                            <Thermometer className="h-3.5 w-3.5 text-cyan-400" />
                            <span className="truncate">{s.name}</span>
                          </div>
                          <div className="mt-1 text-2xl font-bold text-white tabular-nums">
                            {s.state}
                            <span className="ml-1 text-sm font-normal text-slate-400">{s.unit}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    {switches.map((entity) => {
                      const isActive = entity.state === 'on' || entity.state === 'open' || entity.state === 'heat';
                      return (
                        <button
                          key={entity.id}
                          type="button"
                          onClick={() => onToggleEntity(entity.id)}
                          className={`flex items-center justify-between rounded-3xl border p-4 text-left transition active:scale-[0.98] ${
                            isActive
                              ? 'border-emerald-500/50 bg-emerald-500/15 text-white'
                              : 'border-slate-800 bg-slate-900/70 text-slate-300'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="truncate text-sm font-semibold">{entity.name}</div>
                            <div className="text-xs text-slate-400">
                              {entity.room}
                              {entity.numericValue !== undefined && entity.unit
                                ? ` · ${entity.numericValue}${entity.unit}`
                                : ''}
                            </div>
                          </div>
                          <Power className={`h-5 w-5 shrink-0 ${isActive ? 'text-emerald-300' : 'text-slate-500'}`} />
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            }

            if (mod.id === 'calendars') {
              const nonUntisSources = snapshot.calendarSources.filter((s) => s.type !== 'webuntis');
              return (
                <div key={mod.id} className={`np-card rounded-3xl p-5 ${spanClass}`}>
                  <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
                    <Calendar className="h-4 w-4 text-amber-400" />
                    <span>{t('kiosk.agenda')}</span>
                  </div>
                  {nonUntisSources.length > 0 && (
                    <div className="mb-3 flex flex-wrap gap-1.5">
                      {nonUntisSources.map((src) => {
                        const active = !activeCalFilter || activeCalFilter.has(src.id);
                        return (
                          <button
                            key={src.id}
                            type="button"
                            onClick={() => onToggleCalendarVisibility(src.id)}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-[11px] transition ${
                              active
                                ? 'border-slate-700 bg-slate-900 text-slate-200'
                                : 'border-slate-800/50 bg-slate-950/40 text-slate-500 opacity-60'
                            }`}
                          >
                            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: src.color }} />
                            <span className="max-w-[110px] truncate">{src.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className="space-y-2">
                    {upcomingCalendars.length === 0 ? (
                      <p className="text-xs text-slate-500">{t('kiosk.noEvents')}</p>
                    ) : (
                      upcomingCalendars.map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => setSelectedEvent(ev)}
                          className="flex w-full gap-3 rounded-2xl border border-slate-800 bg-slate-950/70 p-3 text-left hover:border-cyan-500/40"
                        >
                          <div className="w-1 shrink-0 rounded-full" style={{ backgroundColor: ev.color }} />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm font-semibold text-white">{ev.title}</div>
                            <div className="text-xs text-slate-400 tabular-nums">
                              {new Date(ev.start).toLocaleDateString(locale, { weekday: 'short', month: 'short', day: 'numeric' })}
                              {' · '}
                              {ev.allDay
                                ? lang === 'de'
                                  ? 'Ganztägig'
                                  : 'All day'
                                : new Date(ev.start).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
                            </div>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              );
            }

            if (mod.id === 'timetables') {
              return (
                <div key={mod.id} className={`np-card rounded-3xl p-5 ${spanClass}`}>
                  <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
                    <GraduationCap className="h-4 w-4 text-amber-400" />
                    <span>{t('nav.timetables')}</span>
                  </div>
                  <div className="space-y-2">
                    {upcomingUntis.length === 0 ? (
                      <p className="text-xs text-slate-500">—</p>
                    ) : (
                      upcomingUntis.map((ev) => (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => setSelectedEvent(ev)}
                          className="flex w-full items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-left hover:border-amber-500/40"
                        >
                          <div className="min-w-0">
                            <div className={`truncate text-xs font-semibold ${ev.meta?.code === 'cancelled' ? 'text-rose-300 line-through' : 'text-white'}`}>
                              {ev.meta?.subject || ev.title}
                            </div>
                            <div className="text-[11px] text-slate-400 tabular-nums">
                              {new Date(ev.start).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
                              {ev.meta?.room ? ` · ${ev.meta.room}` : ''}
                            </div>
                          </div>
                          <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-amber-300">
                            {ev.sourceName}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              );
            }

            if (mod.id === 'todos') {
              return (
                <div key={mod.id} className={`np-card rounded-3xl p-5 ${spanClass}`}>
                  <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-white">
                    <CheckSquare className="h-4 w-4 text-cyan-400" />
                    <span>{t('nav.todos')}</span>
                  </div>
                  <div className="space-y-2">
                    {openTodos.length === 0 ? (
                      <p className="text-xs text-slate-500">—</p>
                    ) : (
                      openTodos.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5 text-xs"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
                            <span className="truncate text-slate-100">{item.title}</span>
                          </div>
                          <span className="text-[10px] text-slate-400">{item.listName}</span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              );
            }

            if (mod.id === 'dashboards') {
              return (
                <div key={mod.id} className={`np-card rounded-3xl p-5 ${spanClass}`}>
                  <div className="mb-3 text-sm font-semibold text-white">{t('hub.dashboards.title')}</div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {dashboards.length === 0 ? (
                      <p className="text-xs text-slate-500">{t('hub.dashboards.empty')}</p>
                    ) : (
                      dashboards.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => setEmbeddedTarget({ url: s.url, title: s.name })}
                          className="flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-950/70 px-3.5 py-3 text-left text-xs hover:border-cyan-500/40"
                        >
                          <span className="truncate font-medium text-slate-100">{s.name}</span>
                          <ExternalLink className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                        </button>
                      ))
                    )}
                  </div>
                </div>
              );
            }

            return null;
          })}
      </div>

      {/* Modular Kiosk Customizer Modal */}
      {showCustomize && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setShowCustomize(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-white">
                {lang === 'de' ? 'Kiosk-Module anpassen' : 'Customize Kiosk Modules'}
              </h3>
              <button type="button" onClick={() => setShowCustomize(false)} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-2">
              {layout.map((mod, idx) => (
                <div
                  key={mod.id}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/80 px-3 py-2.5 text-xs"
                >
                  <label className="flex cursor-pointer items-center gap-2.5 text-slate-100">
                    <input
                      type="checkbox"
                      checked={mod.visible}
                      onChange={(e) => updateModule(mod.id, { visible: e.target.checked })}
                      className="accent-cyan-400"
                    />
                    <span className="font-medium">{moduleLabels[mod.id]}</span>
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => updateModule(mod.id, { colSpan: mod.colSpan === 2 ? 1 : 2 })}
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[10px] font-semibold text-cyan-300"
                    >
                      {mod.colSpan === 2
                        ? lang === 'de'
                          ? 'Breit (2)'
                          : 'Wide (2)'
                        : lang === 'de'
                          ? 'Halb (1)'
                          : 'Half (1)'}
                    </button>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveModule(idx, -1)}
                      className="rounded-lg border border-slate-800 p-1 text-slate-300 hover:bg-slate-800 disabled:opacity-30"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === layout.length - 1}
                      onClick={() => moveModule(idx, 1)}
                      className="rounded-lg border border-slate-800 p-1 text-slate-300 hover:bg-slate-800 disabled:opacity-30"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {selectedEvent && (
        <EventDetailModal event={selectedEvent} onClose={() => setSelectedEvent(null)} />
      )}
    </div>
  );
}
