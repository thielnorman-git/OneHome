import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Calendar,
  Check,
  CheckSquare,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  GripVertical,
  Home,
  LayoutDashboard,
  Lightbulb,
  RotateCcw,
  Router,
  SlidersHorizontal,
  Sparkles,
  Wifi,
} from 'lucide-react';
import type {
  CalendarEvent,
  FamilyProfile,
  NetworkSnapshot,
  ProfileOverviewLayout,
  TodoList,
  TransitFeedSnapshot,
  WeatherForecastData,
} from '@shared/types';
import { WeatherWidget } from './WeatherWidget';
import { TransitAlertsCompactWidget } from './TransitAlertsView';
import { CamerasView } from './CamerasView';
import { EventDetailModal } from './calendar/EventDetailModal';
import type { SmartHomeDrillView } from './SmartHomeView';
import { useI18n } from '../i18n';

export type NavTab =
  | 'overview'
  | 'smarthome'
  | 'devices'
  | 'services'
  | 'calendars'
  | 'timetables'
  | 'transit'
  | 'todos'
  | 'media'
  | 'meals'
  | 'shopping'
  | 'family'
  | 'profile'
  | 'admin'
  | 'automations'
  | 'logs'
  | 'settings';

const DEFAULT_OVERVIEW_ORDER = ['weather', 'transit', 'rooms', 'calendars', 'dashboards', 'todos'];

interface OverviewViewProps {
  snapshot: NetworkSnapshot;
  weather: WeatherForecastData | null;
  transitFeed?: TransitFeedSnapshot | null;
  todoLists: TodoList[];
  activeProfile?: FamilyProfile | null;
  hiddenServiceIds: string[];
  visibleCalendarIds: string[];
  overviewLayout?: ProfileOverviewLayout;
  isAdmin: boolean;
  onRefreshWeather: () => void;
  onToggleCalendarVisibility: (sourceId: string) => void;
  onUpdateOverviewLayout?: (next: ProfileOverviewLayout) => Promise<void>;
  onNavigate: (tab: NavTab) => void;
  onOpenSmartHomeDrill: (drill: SmartHomeDrillView) => void;
  onActivateScene: (sceneId: string, groupId?: string) => void;
  onOpenInApp?: (url: string, title: string) => void;
}

const SECTION_META: Record<string, { de: string; en: string }> = {
  weather: { de: 'Wetter & Schnellstatus', en: 'Weather & Quick Stats' },
  transit: { de: 'Nahverkehr & Störungen', en: 'Public Transit & Alerts' },
  rooms: { de: 'Smart Home & Räume', en: 'Smart Home & Rooms' },
  calendars: { de: 'Kalender & Termine', en: 'Calendars & Schedule' },
  dashboards: { de: 'Dienste & Dashboards', en: 'Services & Dashboards' },
  todos: { de: 'To-Do-Listen', en: 'To-Do Lists' },
};

const SYSTEM_LABELS: Record<string, string> = {
  hue: 'Philips Hue',
  bosch: 'Bosch Smart Home',
  home_assistant: 'Home Assistant',
  shelly: 'Shelly',
  tasmota: 'Tasmota',
  esphome: 'ESPHome',
  zigbee2mqtt: 'Zigbee2MQTT',
  matter: 'Matter / HAP',
};

export function OverviewView({
  snapshot,
  weather,
  transitFeed,
  todoLists,
  activeProfile,
  hiddenServiceIds,
  visibleCalendarIds,
  overviewLayout,
  isAdmin,
  onRefreshWeather,
  onToggleCalendarVisibility,
  onUpdateOverviewLayout,
  onNavigate,
  onOpenSmartHomeDrill,
  onActivateScene,
  onOpenInApp,
}: OverviewViewProps) {
  const { t, locale, lang } = useI18n();
  const { stats, smartHome, hueScenes = [], services, calendarEvents, calendarSources } = snapshot;
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [customizeMode, setCustomizeMode] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);

  const orderedIds = useMemo(() => {
    const base = overviewLayout?.order?.length ? overviewLayout.order : DEFAULT_OVERVIEW_ORDER;
    const valid = base.filter((id) => DEFAULT_OVERVIEW_ORDER.includes(id));
    for (const def of DEFAULT_OVERVIEW_ORDER) {
      if (!valid.includes(def)) valid.push(def);
    }
    return valid;
  }, [overviewLayout?.order]);

  const hiddenSet = useMemo(
    () => new Set((overviewLayout?.hidden ?? []).filter((id) => DEFAULT_OVERVIEW_ORDER.includes(id))),
    [overviewLayout?.hidden]
  );

  const visibleOrderedIds = useMemo(
    () => orderedIds.filter((id) => !hiddenSet.has(id)),
    [orderedIds, hiddenSet]
  );

  const saveLayout = (order: string[], hidden: string[]) => {
    void onUpdateOverviewLayout?.({ order, hidden });
  };

  const toggleSectionVisibility = (id: string) => {
    const nextHidden = new Set(hiddenSet);
    if (nextHidden.has(id)) {
      nextHidden.delete(id);
    } else {
      // Keep at least 1 widget visible
      if (orderedIds.length - nextHidden.size <= 1) return;
      nextHidden.add(id);
    }
    saveLayout(orderedIds, Array.from(nextHidden));
  };

  const moveSection = (id: string, dir: -1 | 1) => {
    const visibleIdx = visibleOrderedIds.indexOf(id);
    const targetVisibleIdx = visibleIdx + dir;
    if (visibleIdx < 0 || targetVisibleIdx < 0 || targetVisibleIdx >= visibleOrderedIds.length) return;
    const targetId = visibleOrderedIds[targetVisibleIdx];
    const next = [...orderedIds];
    const fromIdx = next.indexOf(id);
    const toIdx = next.indexOf(targetId);
    [next[fromIdx], next[toIdx]] = [next[toIdx], next[fromIdx]];
    saveLayout(next, Array.from(hiddenSet));
  };

  const dropSection = (targetId: string) => {
    if (!dragId || dragId === targetId) return;
    const from = orderedIds.indexOf(dragId);
    const to = orderedIds.indexOf(targetId);
    if (from < 0 || to < 0) return;
    const next = [...orderedIds];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    setDragId(null);
    saveLayout(next, Array.from(hiddenSet));
  };

  const hiddenSvcSet = new Set(hiddenServiceIds);
  const visibleServices = services.filter((s) => !hiddenSvcSet.has(s.id));

  // Separate non-WebUntis calendars on Overview
  const nonUntisSources = calendarSources.filter((s) => s.type !== 'webuntis');
  const activeCalSet = visibleCalendarIds.length > 0 ? new Set(visibleCalendarIds) : null;
  const upcomingEvents = calendarEvents
    .filter((ev) => {
      if (ev.sourceType === 'webuntis') return false;
      if (activeCalSet && !activeCalSet.has(ev.sourceId)) return false;
      return new Date(ev.end).getTime() >= Date.now();
    })
    .slice(0, 6);

  const openTodos = useMemo(() => {
    const assignedTodoIds = activeProfile?.assignedTodoListIds ?? [];
    const filteredLists =
      assignedTodoIds.length > 0
        ? todoLists.filter((l) => assignedTodoIds.includes(l.id))
        : todoLists;
    const listsToUse = filteredLists.length > 0 ? filteredLists : todoLists;
    return listsToUse
      .flatMap((list) =>
        list.items
          .filter((i) => !i.done)
          .map((item) => ({ ...item, listName: list.name, listColor: list.color }))
      )
      .slice(0, 6);
  }, [todoLists, activeProfile]);

  const roomTiles = useMemo(() => {
    const map = new Map<string, { room: string; total: number; active: number; temp?: string }>();
    for (const e of smartHome) {
      const key = e.room || (lang === 'de' ? 'Allgemein' : 'General');
      const entry = map.get(key) ?? { room: key, total: 0, active: 0 };
      entry.total += 1;
      if (e.state === 'on' || e.state === 'open' || e.state === 'heat') entry.active += 1;
      if (e.domain === 'climate' && typeof e.attributes.currentTemperature === 'number') {
        entry.temp = `${e.attributes.currentTemperature}°C`;
      } else if (e.unit === '°C' && e.numericValue !== undefined && !entry.temp) {
        entry.temp = `${e.numericValue}°C`;
      }
      map.set(key, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [smartHome, lang]);

  const systemTiles = useMemo(() => {
    const map = new Map<string, { source: string; label: string; count: number }>();
    for (const e of smartHome) {
      const entry = map.get(e.source) ?? {
        source: e.source,
        label: SYSTEM_LABELS[e.source] ?? e.source.toUpperCase(),
        count: 0,
      };
      entry.count += 1;
      map.set(e.source, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [smartHome]);

  const copyUrl = (id: string, url: string) => {
    void navigator.clipboard?.writeText(url);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const renderReorderBar = (id: string, idx: number, title: string) =>
    customizeMode ? (
      <div className="mb-2 flex items-center justify-between rounded-2xl border border-cyan-500/35 bg-cyan-500/10 px-3 py-1.5 text-xs text-cyan-200">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <GripVertical className="h-3.5 w-3.5 cursor-grab" />
          {title}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={idx === 0}
            onClick={() => moveSection(id, -1)}
            className="rounded-lg border border-cyan-500/30 bg-slate-900/80 p-1 hover:bg-slate-800 disabled:opacity-30"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={idx === visibleOrderedIds.length - 1}
            onClick={() => moveSection(id, 1)}
            className="rounded-lg border border-cyan-500/30 bg-slate-900/80 p-1 hover:bg-slate-800 disabled:opacity-30"
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={visibleOrderedIds.length <= 1}
            onClick={() => toggleSectionVisibility(id)}
            title={lang === 'de' ? 'Modul ausblenden' : 'Hide widget'}
            className="rounded-lg border border-slate-700 bg-slate-900/80 p-1 text-slate-300 hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-30"
          >
            <EyeOff className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    ) : null;

  const renderSection = (id: string, idx: number) => {
    const wrapProps = customizeMode
      ? {
          draggable: true,
          onDragStart: () => setDragId(id),
          onDragOver: (e: React.DragEvent) => e.preventDefault(),
          onDrop: () => dropSection(id),
        }
      : {};

    if (id === 'transit') {
      return (
        <div key={id} {...wrapProps}>
          {renderReorderBar(id, idx, lang === 'de' ? 'Nahverkehr & Störungen' : 'Public Transit & Alerts')}
          <TransitAlertsCompactWidget
            feed={transitFeed ?? null}
            limit={4}
            onOpenFull={() => onNavigate('transit')}
            onOpenInApp={onOpenInApp}
          />
        </div>
      );
    }

    if (id === 'weather') {
      return (
        <div key={id} {...wrapProps}>
          {renderReorderBar(id, idx, lang === 'de' ? 'Wetter & Schnellstatus' : 'Weather & Quick Stats')}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            <div className="xl:col-span-8">
              <WeatherWidget
                weather={weather}
                onRefresh={onRefreshWeather}
                onConfigure={isAdmin ? () => onNavigate('settings') : undefined}
              />
            </div>

            <div className="grid grid-cols-2 gap-3.5 xl:col-span-4">
              <button
                type="button"
                onClick={() => onNavigate('smarthome')}
                className="np-card np-bento-tile flex flex-col justify-between rounded-3xl p-4 text-left"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                    {t('hub.quickStats.lights')}
                  </span>
                  <Lightbulb className="h-4 w-4 text-amber-400" />
                </div>
                <div className="mt-3 text-3xl font-bold text-white tabular-nums">{stats.activeLights}</div>
                <div className="text-[11px] text-slate-400">
                  {stats.smartHomeCount} {t('sh.devicesCount')}
                </div>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('calendars')}
                className="np-card np-bento-tile flex flex-col justify-between rounded-3xl p-4 text-left"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                    {t('hub.quickStats.events')}
                  </span>
                  <Calendar className="h-4 w-4 text-cyan-400" />
                </div>
                <div className="mt-3 text-3xl font-bold text-white tabular-nums">{upcomingEvents.length}</div>
                <div className="text-[11px] text-slate-400">
                  {nonUntisSources.length} {t('nav.calendars')}
                </div>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('services')}
                className="np-card np-bento-tile flex flex-col justify-between rounded-3xl p-4 text-left"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                    {t('hub.quickStats.dashboards')}
                  </span>
                  <LayoutDashboard className="h-4 w-4 text-indigo-400" />
                </div>
                <div className="mt-3 text-3xl font-bold text-white tabular-nums">{visibleServices.length}</div>
                <div className="text-[11px] text-slate-400">
                  {visibleServices.filter((s) => s.status !== 'down').length} online
                </div>
              </button>

              <button
                type="button"
                onClick={() => (isAdmin ? onNavigate('devices') : onNavigate('todos'))}
                className="np-card np-bento-tile flex flex-col justify-between rounded-3xl p-4 text-left"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                    {t('hub.quickStats.devices')}
                  </span>
                  <Wifi className="h-4 w-4 text-emerald-400" />
                </div>
                <div className="mt-3 text-3xl font-bold text-white tabular-nums">{stats.onlineDevices}</div>
                <div className="inline-flex items-center gap-1 text-[11px] text-slate-400 tabular-nums">
                  <Activity className="h-3 w-3 text-emerald-400" /> {stats.avgLatencyMs} ms
                </div>
              </button>
            </div>
          </div>
        </div>
      );
    }

    if (id === 'rooms') {
      return (
        <section key={id} {...wrapProps} className="np-card space-y-5 rounded-3xl p-5">
          {renderReorderBar(id, idx, `${t('hub.rooms.title')} & ${t('hub.scenes.title')}`)}
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
                <Home className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-white">{t('hub.rooms.title')}</h2>
                <p className="text-[11px] text-slate-400">{t('hub.rooms.subtitle')}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onOpenSmartHomeDrill({ kind: 'overview' })}
              className="inline-flex items-center gap-1 text-xs font-medium text-cyan-400 hover:text-cyan-300"
            >
              {t('nav.smarthome')} <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {systemTiles.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {systemTiles.map((sys) => (
                <button
                  key={sys.source}
                  type="button"
                  onClick={() => onOpenSmartHomeDrill({ kind: 'system', source: sys.source })}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-500/40 hover:text-cyan-200"
                >
                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  <span>{sys.label}</span>
                  <span className="font-mono text-[10px] text-slate-400">{sys.count}</span>
                </button>
              ))}
            </div>
          )}

          {roomTiles.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-slate-800 p-5 text-center text-xs text-slate-400">
              {t('hub.rooms.empty')}
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {roomTiles.slice(0, 8).map((rm) => (
                <button
                  key={rm.room}
                  type="button"
                  onClick={() => onOpenSmartHomeDrill({ kind: 'room', room: rm.room })}
                  className="np-bento-tile flex flex-col justify-between rounded-2xl p-3.5 text-left"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-semibold text-white">{rm.room}</span>
                    <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                  </div>
                  <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
                    <span>
                      {rm.active > 0 ? (
                        <strong className="text-emerald-300">
                          {rm.active} {t('sh.activeCount')}
                        </strong>
                      ) : (
                        `${rm.total} ${t('sh.devicesCount')}`
                      )}
                    </span>
                    {rm.temp && <span className="font-mono text-cyan-300">{rm.temp}</span>}
                  </div>
                </button>
              ))}
            </div>
          )}

          {hueScenes.length > 0 && (
            <div className="space-y-2.5 border-t border-slate-800/80 pt-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                <Sparkles className="h-3.5 w-3.5 text-violet-400" />
                <span>{t('hub.scenes.title')}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {hueScenes.slice(0, 10).map((scene) => (
                  <button
                    key={scene.id}
                    type="button"
                    onClick={() => onActivateScene(scene.id, scene.groupId)}
                    className="rounded-xl border border-violet-500/25 bg-violet-500/10 px-3 py-1.5 text-xs font-medium text-violet-200 transition hover:border-violet-400/50 hover:bg-violet-500/20"
                  >
                    {scene.name}
                    {scene.room ? <span className="ml-1 text-[10px] text-violet-300/70">· {scene.room}</span> : null}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      );
    }

    if (id === 'calendars') {
      return (
        <section key={id} {...wrapProps} className="np-card rounded-3xl p-5">
          {renderReorderBar(id, idx, t('hub.calendar.title'))}
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
                <Calendar className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-white">{t('hub.calendar.title')}</h2>
                <p className="text-[11px] text-slate-400">{t('hub.calendar.tapHint')}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('calendars')}
              className="inline-flex items-center gap-1 text-xs font-medium text-cyan-400 hover:text-cyan-300"
            >
              {t('nav.calendars')} <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {nonUntisSources.length > 0 && (
            <div className="mb-4 flex flex-wrap gap-1.5">
              {nonUntisSources.map((src) => {
                const visible = !activeCalSet || activeCalSet.has(src.id);
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => onToggleCalendarVisibility(src.id)}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] font-medium transition ${
                      visible
                        ? 'border-slate-700 bg-slate-900 text-slate-200'
                        : 'border-slate-800/60 bg-slate-950/40 text-slate-500 opacity-55'
                    }`}
                  >
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: src.color }} />
                    <span className="max-w-[130px] truncate">{src.name}</span>
                  </button>
                );
              })}
            </div>
          )}

          {upcomingEvents.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-800 p-5 text-center text-xs text-slate-400">
              {t('hub.calendar.empty')}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {upcomingEvents.map((ev) => {
                const startDate = new Date(ev.start);
                const endDate = new Date(ev.end);
                const dayLabel = startDate.toLocaleDateString(locale, {
                  weekday: 'short',
                  month: 'short',
                  day: 'numeric',
                });
                const timeLabel = ev.allDay
                  ? lang === 'de'
                    ? 'Ganztägig'
                    : 'All day'
                  : `${startDate.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })} – ${endDate.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}`;
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => setSelectedEvent(ev)}
                    className="flex w-full gap-3 rounded-2xl border border-slate-800/90 bg-slate-950/60 p-3.5 text-left transition hover:border-cyan-500/40"
                  >
                    <div className="mt-0.5 w-1 shrink-0 rounded-full" style={{ backgroundColor: ev.color }} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-medium text-slate-100">{ev.title}</span>
                        <span className="shrink-0 rounded-md bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-300">
                          {ev.sourceName}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-400 tabular-nums">
                        {dayLabel} · {timeLabel}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      );
    }

    if (id === 'dashboards') {
      return (
        <section key={id} {...wrapProps} className="np-card rounded-3xl p-5">
          {renderReorderBar(id, idx, t('hub.dashboards.title'))}
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
                <Router className="h-4 w-4" />
              </div>
              <h2 className="text-sm font-semibold text-white">{t('hub.dashboards.title')}</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('services')}
              className="inline-flex items-center gap-1 text-xs font-medium text-cyan-400 hover:text-cyan-300"
            >
              {t('action.openAll')} ({visibleServices.length}) <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {visibleServices.length === 0 ? (
            <p className="text-xs text-slate-400">{t('hub.dashboards.empty')}</p>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {visibleServices.slice(0, 6).map((svc) => (
                <div
                  key={svc.id}
                  className="np-bento-tile group flex items-center justify-between rounded-2xl p-3.5"
                >
                  <button
                    type="button"
                    onClick={() => onOpenInApp?.(svc.url, svc.name)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          svc.status === 'up'
                            ? 'bg-emerald-400'
                            : svc.status === 'auth_required'
                              ? 'bg-amber-400'
                              : 'bg-rose-500'
                        }`}
                      />
                      <span className="truncate text-sm font-medium text-slate-100 group-hover:text-cyan-300">
                        {svc.name}
                      </span>
                      {svc.protocol === 'https' && (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-emerald-300 uppercase">
                          HTTPS
                        </span>
                      )}
                    </div>
                    <p className="mt-1 truncate font-mono text-[11px] text-slate-500">{svc.url}</p>
                  </button>
                  <div className="ml-2 flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => copyUrl(svc.id, svc.url)}
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-slate-200"
                    >
                      {copiedId === svc.id ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenInApp?.(svc.url, svc.name)}
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-cyan-400"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      );
    }

    if (id === 'todos') {
      return (
        <section key={id} {...wrapProps} className="np-card rounded-3xl p-5">
          {renderReorderBar(id, idx, t('nav.todos'))}
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
                <CheckSquare className="h-4 w-4" />
              </div>
              <h2 className="text-sm font-semibold text-white">{t('nav.todos')}</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('todos')}
              className="inline-flex items-center gap-1 text-xs font-medium text-cyan-400 hover:text-cyan-300"
            >
              {t('action.openAll')} <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
          {openTodos.length === 0 ? (
            <p className="text-xs text-slate-400">
              {lang === 'de' ? 'Alle Aufgaben erledigt.' : 'All tasks completed.'}
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {openTodos.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onNavigate('todos')}
                  className="flex items-center justify-between gap-2 rounded-2xl border border-slate-800/90 bg-slate-950/60 px-3.5 py-2.5 text-left transition hover:border-cyan-500/40"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: item.listColor }} />
                    <span className="truncate text-xs font-medium text-slate-100">{item.title}</span>
                  </div>
                  <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                    {item.listName}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      );
    }

    return null;
  };

  const activeOwnerLabel = activeProfile
    ? activeProfile.displayName || activeProfile.name
    : lang === 'de'
      ? 'Alle / Familie'
      : 'All / Family';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => setCustomizeMode((v) => !v)}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
            customizeMode
              ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
              : 'border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-700 hover:text-white'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span>
            {customizeMode
              ? lang === 'de'
                ? 'Ansicht speichern & fertig'
                : 'Done Customizing'
              : lang === 'de'
                ? 'Ansicht anpassen'
                : 'Customize View'}
          </span>
        </button>
      </div>

      {customizeMode && (
        <div className="np-card space-y-3 rounded-2xl border border-cyan-500/35 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-white">
                {lang === 'de'
                  ? `Persönliche Übersicht für „${activeOwnerLabel}“`
                  : `Personal Overview for "${activeOwnerLabel}"`}
              </div>
              <p className="text-[11px] text-slate-400">
                {lang === 'de'
                  ? 'Wähle Module aus oder blende sie aus und ziehe sie in die gewünschte Reihenfolge. Änderungen werden automatisch für dieses Profil gespeichert.'
                  : 'Toggle widgets on/off and drag or reorder them below. Changes are saved automatically for this profile.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => saveLayout([...DEFAULT_OVERVIEW_ORDER], [])}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 hover:text-white"
            >
              <RotateCcw className="h-3 w-3" />
              <span>{lang === 'de' ? 'Standard' : 'Reset'}</span>
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            {DEFAULT_OVERVIEW_ORDER.map((id) => {
              const visible = !hiddenSet.has(id);
              const meta = SECTION_META[id];
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => toggleSectionVisibility(id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                    visible
                      ? 'border-cyan-500/45 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-slate-950/70 text-slate-500 hover:text-slate-300'
                  }`}
                >
                  {visible ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                  <span>{meta ? (lang === 'de' ? meta.de : meta.en) : id}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {visibleOrderedIds.map((id, idx) => renderSection(id, idx))}

      <CamerasView
        isAdmin={isAdmin}
        activeProfile={activeProfile ?? null}
        compact
        onlyOverviewEnabled
      />

      {selectedEvent && (
        <EventDetailModal event={selectedEvent} onClose={() => setSelectedEvent(null)} />
      )}
    </div>
  );
}
