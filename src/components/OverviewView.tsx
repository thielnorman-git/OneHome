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
import { SwissBadge, SwissMetricCell, SwissSection } from './ui/SwissLayout';
import type { SmartHomeDrillView } from './SmartHomeView';
import { useI18n } from '../i18n';
import { useUiStyle } from '../uiStyle';
import { OverviewViewClassic } from './OverviewView.classic';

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

function OverviewViewSwiss({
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

  const nonUntisSources = calendarSources.filter((s) => s.type !== 'webuntis' && s.enabled);
  const enabledNonUntisIds = new Set(nonUntisSources.map((s) => s.id));
  const activeCalSet = visibleCalendarIds.length > 0 ? new Set(visibleCalendarIds) : null;
  const upcomingEvents = calendarEvents
    .filter((ev) => {
      if (ev.sourceType === 'webuntis') return false;
      if (!enabledNonUntisIds.has(ev.sourceId)) return false;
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
      <div className="mb-2 flex items-center justify-between rounded-[2px] border border-amber-500/40 bg-zinc-900 px-3 py-1.5 text-xs text-amber-400">
        <span className="inline-flex items-center gap-2 font-mono text-[11px] font-medium tracking-wider uppercase">
          <GripVertical className="h-3.5 w-3.5 cursor-grab" />
          {title}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={idx === 0}
            onClick={() => moveSection(id, -1)}
            className="rounded-[2px] border border-zinc-700 bg-zinc-950 p-1 text-zinc-300 hover:border-amber-400 hover:text-amber-400 disabled:opacity-30"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={idx === visibleOrderedIds.length - 1}
            onClick={() => moveSection(id, 1)}
            className="rounded-[2px] border border-zinc-700 bg-zinc-950 p-1 text-zinc-300 hover:border-amber-400 hover:text-amber-400 disabled:opacity-30"
          >
            <ArrowDown className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={visibleOrderedIds.length <= 1}
            onClick={() => toggleSectionVisibility(id)}
            title={lang === 'de' ? 'Modul ausblenden' : 'Hide widget'}
            className="rounded-[2px] border border-zinc-700 bg-zinc-950 p-1 text-zinc-400 hover:border-rose-500 hover:text-rose-400 disabled:opacity-30"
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
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            <div className="xl:col-span-8">
              <WeatherWidget
                weather={weather}
                onRefresh={onRefreshWeather}
                onConfigure={isAdmin ? () => onNavigate('settings') : undefined}
              />
            </div>

            {/* 2x2 Swiss Hairline Telemetry Matrix */}
            <div className="grid grid-cols-2 gap-px rounded-[2px] border border-zinc-800 bg-zinc-800 xl:col-span-4">
              <SwissMetricCell
                label={t('hub.quickStats.lights')}
                value={stats.activeLights}
                meta={`${stats.smartHomeCount} ${t('sh.devicesCount')}`}
                accent={stats.activeLights > 0 ? 'gold' : 'default'}
                icon={<Lightbulb className="h-4 w-4 text-amber-400" />}
                onClick={() => onNavigate('smarthome')}
              />
              <SwissMetricCell
                label={t('hub.quickStats.events')}
                value={upcomingEvents.length}
                meta={`${nonUntisSources.length} ${t('nav.calendars')}`}
                accent="default"
                icon={<Calendar className="h-4 w-4 text-zinc-400" />}
                onClick={() => onNavigate('calendars')}
              />
              <SwissMetricCell
                label={t('hub.quickStats.dashboards')}
                value={visibleServices.length}
                meta={`${visibleServices.filter((s) => s.status !== 'down').length} online`}
                accent="default"
                icon={<LayoutDashboard className="h-4 w-4 text-zinc-400" />}
                onClick={() => onNavigate('services')}
              />
              <SwissMetricCell
                label={t('hub.quickStats.devices')}
                value={stats.onlineDevices}
                meta={
                  <span className="inline-flex items-center gap-1 text-emerald-400">
                    <Activity className="h-3 w-3" /> {stats.avgLatencyMs} ms
                  </span>
                }
                accent="emerald"
                icon={<Wifi className="h-4 w-4 text-emerald-400" />}
                onClick={() => (isAdmin ? onNavigate('devices') : onNavigate('todos'))}
              />
            </div>
          </div>
        </div>
      );
    }

    if (id === 'rooms') {
      return (
        <div key={id} {...wrapProps}>
          {renderReorderBar(id, idx, `${t('hub.rooms.title')} & ${t('hub.scenes.title')}`)}
          <SwissSection
            title={t('hub.rooms.title')}
            subtitle={t('hub.rooms.subtitle')}
            icon={<Home className="h-4 w-4" />}
            noPadding
            action={
              <button
                type="button"
                onClick={() => onOpenSmartHomeDrill({ kind: 'overview' })}
                className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-amber-400 transition-colors hover:text-amber-300"
              >
                {t('nav.smarthome')} <ChevronRight className="h-3.5 w-3.5" />
              </button>
            }
          >
            {systemTiles.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-b border-zinc-800 bg-zinc-950/60 px-5 py-2.5">
                {systemTiles.map((sys) => (
                  <button
                    key={sys.source}
                    type="button"
                    onClick={() => onOpenSmartHomeDrill({ kind: 'system', source: sys.source })}
                    className="inline-flex items-center gap-2 rounded-[2px] border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-300 transition-colors hover:border-amber-400/60 hover:text-zinc-100"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    <span>{sys.label}</span>
                    <span className="font-mono text-[10px] text-zinc-500 tabular-nums">{sys.count}</span>
                  </button>
                ))}
              </div>
            )}

            {roomTiles.length === 0 ? (
              <p className="p-6 text-center text-xs text-zinc-500">{t('hub.rooms.empty')}</p>
            ) : (
              <div className="grid grid-cols-2 gap-px bg-zinc-800 sm:grid-cols-3 lg:grid-cols-4">
                {roomTiles.slice(0, 8).map((rm) => (
                  <button
                    key={rm.room}
                    type="button"
                    onClick={() => onOpenSmartHomeDrill({ kind: 'room', room: rm.room })}
                    className="flex flex-col justify-between bg-zinc-900 p-4 text-left transition-colors hover:bg-zinc-950"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-zinc-100">{rm.room}</span>
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-600" />
                    </div>
                    <div className="mt-3 flex items-center justify-between font-mono text-[11px] text-zinc-400 tabular-nums">
                      <span>
                        {rm.active > 0 ? (
                          <strong className="text-amber-400">
                            {rm.active} {t('sh.activeCount')}
                          </strong>
                        ) : (
                          `${rm.total} ${t('sh.devicesCount')}`
                        )}
                      </span>
                      {rm.temp && <span className="text-cyan-400">{rm.temp}</span>}
                    </div>
                  </button>
                ))}
              </div>
            )}

            {hueScenes.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 border-t border-zinc-800 bg-zinc-950/60 px-5 py-3">
                <span className="mr-1 inline-flex items-center gap-1.5 text-[10px] font-medium tracking-wider text-zinc-400 uppercase">
                  <Sparkles className="h-3 w-3 text-amber-400" />
                  {t('hub.scenes.title')}
                </span>
                {hueScenes.slice(0, 10).map((scene) => (
                  <button
                    key={scene.id}
                    type="button"
                    onClick={() => onActivateScene(scene.id, scene.groupId)}
                    className="rounded-[2px] border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs font-medium text-zinc-200 transition-colors hover:border-amber-400 hover:text-amber-400"
                  >
                    {scene.name}
                    {scene.room ? <span className="ml-1 text-[10px] text-zinc-500">· {scene.room}</span> : null}
                  </button>
                ))}
              </div>
            )}
          </SwissSection>
        </div>
      );
    }

    if (id === 'calendars') {
      return (
        <div key={id} {...wrapProps}>
          {renderReorderBar(id, idx, t('hub.calendar.title'))}
          <SwissSection
            title={t('hub.calendar.title')}
            subtitle={t('hub.calendar.tapHint')}
            icon={<Calendar className="h-4 w-4" />}
            noPadding
            action={
              <button
                type="button"
                onClick={() => onNavigate('calendars')}
                className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-amber-400 transition-colors hover:text-amber-300"
              >
                {t('nav.calendars')} <ChevronRight className="h-3.5 w-3.5" />
              </button>
            }
          >
            {nonUntisSources.length > 0 && (
              <div className="flex flex-wrap gap-1.5 border-b border-zinc-800 bg-zinc-950/60 px-5 py-2.5">
                {nonUntisSources.map((src) => {
                  const visible = !activeCalSet || activeCalSet.has(src.id);
                  return (
                    <button
                      key={src.id}
                      type="button"
                      onClick={() => onToggleCalendarVisibility(src.id)}
                      className={`inline-flex items-center gap-1.5 rounded-[2px] border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        visible
                          ? 'border-zinc-700 bg-zinc-900 text-zinc-200'
                          : 'border-zinc-800 bg-zinc-950 text-zinc-600'
                      }`}
                    >
                      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: src.color }} />
                      <span className="max-w-[130px] truncate">{src.name}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {upcomingEvents.length === 0 ? (
              <div className="p-6 text-center text-xs text-zinc-500">{t('hub.calendar.empty')}</div>
            ) : (
              <div className="grid grid-cols-1 gap-px bg-zinc-800 md:grid-cols-2">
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
                      className="flex w-full items-start gap-3 bg-zinc-900 p-4 text-left transition-colors hover:bg-zinc-950"
                    >
                      <div className="mt-1 h-8 w-0.5 shrink-0" style={{ backgroundColor: ev.color }} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-medium text-zinc-100">{ev.title}</span>
                          <SwissBadge tone="neutral">{ev.sourceName}</SwissBadge>
                        </div>
                        <p className="mt-1 font-mono text-[11px] text-zinc-400 tabular-nums">
                          {dayLabel} · {timeLabel}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </SwissSection>
        </div>
      );
    }

    if (id === 'dashboards') {
      return (
        <div key={id} {...wrapProps}>
          {renderReorderBar(id, idx, t('hub.dashboards.title'))}
          <SwissSection
            title={t('hub.dashboards.title')}
            icon={<Router className="h-4 w-4" />}
            noPadding
            action={
              <button
                type="button"
                onClick={() => onNavigate('services')}
                className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-amber-400 transition-colors hover:text-amber-300"
              >
                {t('action.openAll')} ({visibleServices.length}) <ChevronRight className="h-3.5 w-3.5" />
              </button>
            }
          >
            {visibleServices.length === 0 ? (
              <p className="p-6 text-xs text-zinc-500">{t('hub.dashboards.empty')}</p>
            ) : (
              <div className="grid grid-cols-1 gap-px bg-zinc-800 sm:grid-cols-2 lg:grid-cols-3">
                {visibleServices.slice(0, 6).map((svc) => (
                  <div
                    key={svc.id}
                    className="group flex items-center justify-between bg-zinc-900 p-4 transition-colors hover:bg-zinc-950"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenInApp?.(svc.url, svc.name)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                            svc.status === 'up'
                              ? 'bg-emerald-400'
                              : svc.status === 'auth_required'
                                ? 'bg-amber-400'
                                : 'bg-rose-500'
                          }`}
                        />
                        <span className="truncate text-sm font-medium text-zinc-100 group-hover:text-amber-400">
                          {svc.name}
                        </span>
                        {svc.protocol === 'https' && <SwissBadge tone="emerald">TLS</SwissBadge>}
                      </div>
                      <p className="mt-1 truncate font-mono text-[11px] text-zinc-500">{svc.url}</p>
                    </button>
                    <div className="ml-2 flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => copyUrl(svc.id, svc.url)}
                        className="rounded-[2px] border border-transparent p-1.5 text-zinc-500 transition-colors hover:border-zinc-700 hover:text-zinc-200"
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
                        className="rounded-[2px] border border-transparent p-1.5 text-zinc-500 transition-colors hover:border-zinc-700 hover:text-amber-400"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SwissSection>
        </div>
      );
    }

    if (id === 'todos') {
      return (
        <div key={id} {...wrapProps}>
          {renderReorderBar(id, idx, t('nav.todos'))}
          <SwissSection
            title={t('nav.todos')}
            icon={<CheckSquare className="h-4 w-4" />}
            noPadding
            action={
              <button
                type="button"
                onClick={() => onNavigate('todos')}
                className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-amber-400 transition-colors hover:text-amber-300"
              >
                {t('action.openAll')} <ChevronRight className="h-3.5 w-3.5" />
              </button>
            }
          >
            {openTodos.length === 0 ? (
              <p className="p-6 text-xs text-zinc-500">
                {lang === 'de' ? 'Alle Aufgaben erledigt.' : 'All tasks completed.'}
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-px bg-zinc-800 sm:grid-cols-2 lg:grid-cols-3">
                {openTodos.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate('todos')}
                    className="flex items-center justify-between gap-2 bg-zinc-900 px-4 py-3 text-left transition-colors hover:bg-zinc-950"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: item.listColor }} />
                      <span className="truncate text-xs font-medium text-zinc-200">{item.title}</span>
                    </div>
                    <SwissBadge tone="neutral">{item.listName}</SwissBadge>
                  </button>
                ))}
              </div>
            )}
          </SwissSection>
        </div>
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
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
            {lang === 'de' ? 'Übersicht' : 'Overview'}
          </h1>
          <p className="font-mono text-[11px] text-zinc-400">
            {activeOwnerLabel}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCustomizeMode((v) => !v)}
          className={`inline-flex items-center gap-1.5 rounded-[2px] border px-3 py-1.5 text-xs font-medium transition-colors ${
            customizeMode
              ? 'border-amber-500 bg-amber-500/10 text-amber-400'
              : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-600 hover:text-zinc-100'
          }`}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span>
            {customizeMode
              ? lang === 'de'
                ? 'Ansicht speichern'
                : 'Done'
              : lang === 'de'
                ? 'Layout anpassen'
                : 'Customize Layout'}
          </span>
        </button>
      </div>

      {customizeMode && (
        <div className="space-y-3 rounded-[2px] border border-amber-500/40 bg-zinc-900 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-medium tracking-wider text-amber-400 uppercase">
                {lang === 'de'
                  ? `Layout-Konfiguration · ${activeOwnerLabel}`
                  : `Layout Configuration · ${activeOwnerLabel}`}
              </div>
              <p className="mt-0.5 text-[11px] text-zinc-400">
                {lang === 'de'
                  ? 'Module ein-/ausblenden oder per Pfeil/Drag neu anordnen.'
                  : 'Toggle or reorder dashboard modules below.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => saveLayout([...DEFAULT_OVERVIEW_ORDER], [])}
              className="inline-flex items-center gap-1.5 rounded-[2px] border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-[11px] font-medium text-zinc-300 hover:border-zinc-500 hover:text-zinc-100"
            >
              <RotateCcw className="h-3 w-3" />
              <span>{lang === 'de' ? 'Standard' : 'Reset'}</span>
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {DEFAULT_OVERVIEW_ORDER.map((id) => {
              const visible = !hiddenSet.has(id);
              const meta = SECTION_META[id];
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => toggleSectionVisibility(id)}
                  className={`inline-flex items-center gap-1.5 rounded-[2px] border px-2.5 py-1 text-xs font-medium transition-colors ${
                    visible
                      ? 'border-amber-500/50 bg-amber-500/10 text-amber-400'
                      : 'border-zinc-800 bg-zinc-950 text-zinc-500 hover:text-zinc-300'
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

export function OverviewView(props: OverviewViewProps) {
  const uiStyle = useUiStyle();
  return uiStyle === 'classic' ? <OverviewViewClassic {...props} /> : <OverviewViewSwiss {...props} />;
}
