import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Calendar,
  CheckSquare,
  Disc3,
  ExternalLink,
  Eye,
  EyeOff,
  Flame,
  GraduationCap,
  GripVertical,
  LayoutGrid,
  Lightbulb,
  Maximize,
  Minimize,
  Minimize2,
  Minus,
  Moon,
  Music,
  Pause,
  Play,
  Plus,
  Power,
  Radio,
  RotateCcw,
  ShoppingCart,
  SlidersHorizontal,
  Sparkles,
  Square,
  Thermometer,
  Tv,
  UtensilsCrossed,
  Volume2,
  VolumeX,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import type {
  CalendarEvent,
  FamilyProfile,
  HubData,
  KioskModuleConfig,
  KioskModuleId,
  NetworkSnapshot,
  SmartHomeActionRequest,
  TransitFeedSnapshot,
  WeatherForecastData,
  WidgetSize,
} from '@shared/types';
import { WeatherWidget } from './WeatherWidget';
import { TransitAlertsCompactWidget } from './TransitAlertsView';
import type { MediaPlaybackSnapshot } from './MediaPlayerView';
import { EventDetailModal } from './calendar/EventDetailModal';
import { calendarDisplayName } from '@shared/calendarDisplayName';
import { AgentWakeSlot } from './AgentWakeSlot';
import { Dialog } from './ui/Dialog';
import { OneHomeMark, OneHomeWordmark } from './ui/OneHomeLogo';
import { CalendarFilterDropdown } from './CalendarFilterDropdown';
import { EmbeddedWebViewer } from './EmbeddedWebViewer';
import { ProfileSwitcher } from './ProfileSwitcher';
import { toLocalDateKey } from './calendar/calendarUtils';
import { buildTaskEvents, filterTaskEventsForProfile, loadShowCalendarTasks } from '../calendarTasks';
import { capKeepingAppointments, hideFinishedAndExpired, sortCalendarEntries } from '../calendarOrder';
import { dayKeyInZone, resolveTimeZone } from '@shared/timeZone';
import { findCatalogMatch } from '../data/foodCatalog';
import { useI18n } from '../i18n';
import { WallDisplayControl } from './WallDisplayControl';
import { usePointerReorder } from '../hooks/usePointerReorder';

export const DEFAULT_KIOSK_LAYOUT: KioskModuleConfig[] = [
  { id: 'weather', visible: true, colSpan: 3, size: 'lg' },
  { id: 'rooms', visible: true, colSpan: 2, size: 'md' },
  { id: 'scenes', visible: true, colSpan: 2, size: 'md' },
  { id: 'climate', visible: true, colSpan: 2, size: 'md' },
  { id: 'calendars', visible: true, colSpan: 2, size: 'md' },
  { id: 'timetables', visible: true, colSpan: 2, size: 'md' },
  { id: 'meals', visible: true, colSpan: 1, size: 'sm' },
  { id: 'shopping', visible: false, colSpan: 1, size: 'sm' },
  { id: 'transit', visible: true, colSpan: 2, size: 'md' },
  { id: 'media', visible: true, colSpan: 1, size: 'sm' },
  { id: 'todos', visible: false, colSpan: 1, size: 'sm' },
  { id: 'dashboards', visible: false, colSpan: 3, size: 'lg' },
];

function resolveKioskSize(mod: KioskModuleConfig): WidgetSize {
  if (mod.size === 'sm' || mod.size === 'md' || mod.size === 'lg') return mod.size;
  if (mod.colSpan === 3) return 'lg';
  if (mod.colSpan === 2) return 'lg';
  return 'md';
}

function sizeToColSpan(size: WidgetSize): 1 | 2 | 3 {
  if (size === 'sm') return 1;
  if (size === 'md') return 2;
  return 3;
}

function kioskGridSpanClass(size: WidgetSize): string {
  if (size === 'sm') return 'col-span-1 md:col-span-6 xl:col-span-4';
  if (size === 'md') return 'col-span-1 md:col-span-6 xl:col-span-6';
  return 'col-span-1 md:col-span-12 xl:col-span-12';
}

const KIOSK_PRESETS: Record<
  'default' | 'compact' | 'living' | 'family',
  { labelDe: string; labelEn: string; layout: KioskModuleConfig[] }
> = {
  default: {
    labelDe: 'Standard',
    labelEn: 'Default',
    layout: DEFAULT_KIOSK_LAYOUT,
  },
  compact: {
    labelDe: 'Kompakt (S/M)',
    labelEn: 'Compact (S/M)',
    layout: [
      { id: 'weather', visible: true, colSpan: 1, size: 'sm' },
      { id: 'rooms', visible: true, colSpan: 1, size: 'sm' },
      { id: 'scenes', visible: true, colSpan: 1, size: 'sm' },
      { id: 'calendars', visible: true, colSpan: 1, size: 'sm' },
      { id: 'timetables', visible: true, colSpan: 1, size: 'sm' },
      { id: 'transit', visible: true, colSpan: 1, size: 'sm' },
      { id: 'meals', visible: true, colSpan: 1, size: 'sm' },
      { id: 'shopping', visible: true, colSpan: 1, size: 'sm' },
      { id: 'media', visible: true, colSpan: 1, size: 'sm' },
      { id: 'climate', visible: false, colSpan: 1, size: 'sm' },
      { id: 'todos', visible: false, colSpan: 1, size: 'sm' },
      { id: 'dashboards', visible: false, colSpan: 2, size: 'md' },
    ],
  },
  living: {
    labelDe: 'Wohnzimmer',
    labelEn: 'Living Room',
    layout: [
      { id: 'weather', visible: true, colSpan: 3, size: 'lg' },
      { id: 'rooms', visible: true, colSpan: 3, size: 'lg' },
      { id: 'scenes', visible: true, colSpan: 2, size: 'md' },
      { id: 'climate', visible: true, colSpan: 2, size: 'md' },
      { id: 'media', visible: true, colSpan: 2, size: 'md' },
      { id: 'transit', visible: true, colSpan: 2, size: 'md' },
      { id: 'calendars', visible: false, colSpan: 2, size: 'md' },
      { id: 'timetables', visible: false, colSpan: 2, size: 'md' },
      { id: 'meals', visible: false, colSpan: 1, size: 'sm' },
      { id: 'shopping', visible: false, colSpan: 1, size: 'sm' },
      { id: 'todos', visible: false, colSpan: 1, size: 'sm' },
      { id: 'dashboards', visible: false, colSpan: 3, size: 'lg' },
    ],
  },
  family: {
    labelDe: 'Familien-Wand',
    labelEn: 'Family Wall',
    layout: [
      { id: 'weather', visible: true, colSpan: 2, size: 'md' },
      { id: 'calendars', visible: true, colSpan: 2, size: 'md' },
      { id: 'timetables', visible: true, colSpan: 2, size: 'md' },
      { id: 'meals', visible: true, colSpan: 2, size: 'md' },
      { id: 'shopping', visible: true, colSpan: 1, size: 'sm' },
      { id: 'todos', visible: true, colSpan: 1, size: 'sm' },
      { id: 'transit', visible: true, colSpan: 1, size: 'sm' },
      { id: 'rooms', visible: true, colSpan: 3, size: 'lg' },
      { id: 'scenes', visible: false, colSpan: 2, size: 'md' },
      { id: 'climate', visible: false, colSpan: 2, size: 'md' },
      { id: 'media', visible: false, colSpan: 1, size: 'sm' },
      { id: 'dashboards', visible: false, colSpan: 3, size: 'lg' },
    ],
  },
};

export function normalizeKioskLayout(raw?: KioskModuleConfig[]): KioskModuleConfig[] {
  const base = (raw?.length ? raw : DEFAULT_KIOSK_LAYOUT).map((m) =>
    m.id === 'smarthome' ? { ...m, id: 'rooms' as KioskModuleId } : m
  );
  const seen = new Set<KioskModuleId>();
  const deduped: KioskModuleConfig[] = [];
  for (const m of base) {
    if (!seen.has(m.id)) {
      seen.add(m.id);
      deduped.push(m);
    }
  }
  for (const def of DEFAULT_KIOSK_LAYOUT) {
    if (!seen.has(def.id)) {
      seen.add(def.id);
      deduped.push(def);
    }
  }
  return deduped;
}

export function getKioskModuleLabel(id: KioskModuleId, lang: 'de' | 'en'): string {
  const map: Record<KioskModuleId, [string, string]> = {
    weather: ['Wetter & Vorhersage', 'Weather & Forecast'],
    rooms: ['Raum-Lichter (Kacheln)', 'Room Lighting Tiles'],
    scenes: ['Szenen-Schnellwahl', 'Quick Scenes'],
    climate: ['Heizung & Raumtemperatur', 'Heating & Climate'],
    calendars: ['Kalender-Tagesübersicht', 'Today’s Calendar'],
    timetables: ['Stundenplan heute', 'Today’s Timetable'],
    meals: ['Essensplan heute', 'Today’s Meal Plan'],
    shopping: ['Einkaufsliste', 'Shopping List'],
    transit: ['ÖPNV-Abfahrten & Störungen', 'Transit & Disruptions'],
    media: ['Kiosk Mini-Player', 'Kiosk Mini-Player'],
    todos: ['Aufgaben', 'Tasks'],
    dashboards: ['Dienste & Dashboards', 'Services & Dashboards'],
    smarthome: ['Raum-Lichter (Kacheln)', 'Room Lighting Tiles'],
  };
  const pair = map[id] ?? [id, id];
  return lang === 'de' ? pair[0] : pair[1];
}

interface KioskViewProps {
  /** IANA zone of the household (days, expiry); the device zone if missing. */
  timeZone?: string;
  snapshot: NetworkSnapshot;
  /** Admin session or admin/parent profile: all appointments, tasks and timetables of the family. */
  familyView?: boolean;
  weather: WeatherForecastData | null;
  transitFeed?: TransitFeedSnapshot | null;
  hub: HubData;
  profiles: FamilyProfile[];
  activeProfile: FamilyProfile | null;
  /** False for guests, who get no network or energy readings from the server. */
  showNetworkStats: boolean;
  hiddenServiceIds: string[];
  visibleCalendarIds: string[];
  kioskLayout?: KioskModuleConfig[];
  kioskHiddenRooms?: string[];
  mediaPlayback?: MediaPlaybackSnapshot;
  onMediaTogglePlay?: () => void;
  onMediaToggleMute?: () => void;
  onMediaChangeVolume?: (v: number) => void;
  onMediaStop?: () => void;
  onOpenMediaFromKiosk?: () => void;
  onRequestSelectProfile: (profileId: string | '') => void;
  onOpenUpdateModal?: () => void;
  onEnterSleepMode?: () => void;
  /** The signed-in session may switch the wall display (admin session or admin/parent with PIN). */
  wallDisplayAllowed?: boolean;
  onUpdateKioskLayout?: (next: KioskModuleConfig[]) => Promise<void>;
  onUpdateKioskHiddenRooms?: (next: string[]) => Promise<void>;
  onToggleCalendarVisibility: (id: string) => void;
  onExitKiosk: () => void;
  onRoomLights: (room: string, state: 'on' | 'off', brightness?: number) => Promise<unknown>;
  onActivateScene: (sceneId: string, groupId?: string) => Promise<void>;
  onSmartAction: (id: string, action: SmartHomeActionRequest) => Promise<unknown>;
}

export function KioskView({
  snapshot,
  familyView = false,
  weather,
  transitFeed,
  hub,
  profiles,
  activeProfile,
  timeZone: timeZoneProp,
  showNetworkStats,
  hiddenServiceIds,
  visibleCalendarIds,
  kioskLayout,
  kioskHiddenRooms = [],
  mediaPlayback,
  onMediaTogglePlay,
  onMediaToggleMute,
  onMediaChangeVolume,
  onMediaStop,
  onOpenMediaFromKiosk,
  onRequestSelectProfile,
  onOpenUpdateModal,
  onEnterSleepMode,
  wallDisplayAllowed = false,
  onUpdateKioskLayout,
  onUpdateKioskHiddenRooms,
  onToggleCalendarVisibility,
  onExitKiosk,
  onRoomLights,
  onActivateScene,
  onSmartAction,
}: KioskViewProps) {
  const { t, locale, lang } = useI18n();
  const [now, setNow] = useState(() => new Date());
  const [autoHideControls, setAutoHideControls] = useState(true);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(() => Boolean(document.fullscreenElement));
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [showCustomize, setShowCustomize] = useState(false);
  const [editGridMode, setEditGridMode] = useState(false);
  const [embeddedTarget, setEmbeddedTarget] = useState<{ url: string; title: string } | null>(null);
  const [dimmerRoom, setDimmerRoom] = useState<string | null>(null);
  const [roomBrightnessDraft, setRoomBrightnessDraft] = useState<Record<string, number>>({});
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const layout = useMemo(() => normalizeKioskLayout(kioskLayout), [kioskLayout]);
  // Days in the zone of the household (not the device): calendar, meal plan and timetable agree
  const zone = resolveTimeZone(timeZoneProp);
  const todayKey = dayKeyInZone(now.getTime(), zone);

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
        hideTimerRef.current = setTimeout(() => setControlsVisible(false), 4500);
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
    if (document.fullscreenElement) void document.exitFullscreen?.();
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  };

  // Permission handling (canExitKiosk, admin session, PIN / password fallback) lives in App's
  // handleRequestExitKiosk; fullscreen is only left once the exit is actually granted there.
  const handleExit = () => {
    onExitKiosk();
  };

  const updateModule = (id: KioskModuleId, patch: Partial<KioskModuleConfig>) => {
    const next = layout.map((m) => (m.id === id ? { ...m, ...patch } : m));
    void onUpdateKioskLayout?.(next);
  };

  const setModuleSize = (id: KioskModuleId, size: WidgetSize) => {
    updateModule(id, { size, colSpan: sizeToColSpan(size) });
  };

  const moveModule = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= layout.length) return;
    const next = [...layout];
    [next[idx], next[target]] = [next[target], next[idx]];
    void onUpdateKioskLayout?.(next);
  };

  const moveVisibleModule = (id: KioskModuleId, dir: -1 | 1) => {
    const vis = layout.filter((m) => m.visible);
    const vIdx = vis.findIndex((m) => m.id === id);
    const tIdx = vIdx + dir;
    if (vIdx < 0 || tIdx < 0 || tIdx >= vis.length) return;
    const fromIdx = layout.findIndex((m) => m.id === id);
    const toIdx = layout.findIndex((m) => m.id === vis[tIdx].id);
    const next = [...layout];
    [next[fromIdx], next[toIdx]] = [next[toIdx], next[fromIdx]];
    void onUpdateKioskLayout?.(next);
  };

  const reorderModules = (sourceId: KioskModuleId, targetId: KioskModuleId) => {
    if (sourceId === targetId) return;
    const fromIdx = layout.findIndex((m) => m.id === sourceId);
    const toIdx = layout.findIndex((m) => m.id === targetId);
    if (fromIdx < 0 || toIdx < 0) return;
    const next = [...layout];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    void onUpdateKioskLayout?.(next);
  };

  const {
    draggingId: draggingKioskId,
    overId: overKioskId,
    getHandleProps: getKioskHandleProps,
    getItemProps: getKioskItemProps,
  } = usePointerReorder<KioskModuleId>({
    enabled: editGridMode,
    onReorder: reorderModules,
    dataAttr: 'data-kiosk-module-id',
  });

  const toggleHiddenRoom = (roomName: string) => {
    const set = new Set(kioskHiddenRooms);
    if (set.has(roomName)) set.delete(roomName);
    else set.add(roomName);
    void onUpdateKioskHiddenRooms?.(Array.from(set));
  };

  // ── 1. Grouped Room Lighting Tiles (NO individual lamps listed!) ────────────
  const allLightRooms = useMemo(() => {
    const map = new Map<
      string,
      { room: string; total: number; onCount: number; dimmable: boolean; avgBrightness: number }
    >();
    for (const e of snapshot.smartHome) {
      if (!e.controllable || e.domain !== 'light') continue;
      const room = e.room || (lang === 'de' ? 'Allgemein' : 'General');
      const cur = map.get(room) ?? { room, total: 0, onCount: 0, dimmable: false, avgBrightness: 0 };
      cur.total += 1;
      const isOn = e.state === 'on';
      if (isOn) cur.onCount += 1;
      if (typeof e.attributes.brightness === 'number' || e.source === 'hue' || e.source === 'home_assistant') {
        cur.dimmable = true;
      }
      if (isOn && typeof e.attributes.brightness === 'number') {
        cur.avgBrightness += e.attributes.brightness;
      }
      map.set(room, cur);
    }
    return Array.from(map.values())
      .map((r) => ({
        ...r,
        avgBrightness: r.onCount > 0 ? Math.round(r.avgBrightness / r.onCount) || 100 : 0,
      }))
      .sort((a, b) => b.total - a.total || a.room.localeCompare(b.room));
  }, [snapshot.smartHome, lang]);

  const hiddenRoomSet = useMemo(() => new Set(kioskHiddenRooms), [kioskHiddenRooms]);
  const visibleLightRooms = useMemo(
    () => allLightRooms.filter((r) => !hiddenRoomSet.has(r.room)),
    [allLightRooms, hiddenRoomSet]
  );

  // ── 2. Climate / Heating Tiles ──────────────────────────────────────────────
  const climateEntities = useMemo(
    () => snapshot.smartHome.filter((e) => e.domain === 'climate' && e.controllable),
    [snapshot.smartHome]
  );
  const tempSensors = useMemo(
    () =>
      snapshot.smartHome.filter(
        (e) => e.domain !== 'climate' && e.unit === '°C' && typeof e.numericValue === 'number'
      ),
    [snapshot.smartHome]
  );

  // ── 3. Calendars (Today + Upcoming) ─────────────────────────────────────────
  const enabledNonUntisSources = useMemo(
    () =>
      snapshot.calendarSources.filter(
        (s) => s.type !== 'webuntis' && s.enabled && s.visible !== false && !s.hidden
      ),
    [snapshot.calendarSources]
  );
  const enabledNonUntisIds = useMemo(
    () => new Set(enabledNonUntisSources.map((s) => s.id)),
    [enabledNonUntisSources]
  );
  const enabledUntisIds = useMemo(
    () =>
      new Set(
        snapshot.calendarSources
          .filter((s) => s.type === 'webuntis' && s.enabled && s.visible !== false && !s.hidden)
          .map((s) => s.id)
      ),
    [snapshot.calendarSources]
  );
  const activeCalFilter = visibleCalendarIds.length > 0 ? new Set(visibleCalendarIds) : null;
  const nowMinute = Math.floor(now.getTime() / 30_000); // re-evaluate expiry twice a minute, not every second
  // Appointments and open tasks together: day block (all-day, tasks) first, timed entries ascending,
  // over (and finished) entries gone. The server already sends only the lists this profile may see
  // (none for guests); a signed-in kiosk profile sees only its own tasks. A tile cap never drops an appointment for a task.
  const calendarEntries = useMemo(() => {
    const appointments = snapshot.calendarEvents.filter((ev) => {
      if (ev.sourceType === 'webuntis') return false;
      if (!enabledNonUntisIds.has(ev.sourceId)) return false;
      return !(activeCalFilter && !activeCalFilter.has(ev.sourceId));
    });
    const today = dayKeyInZone(Date.now(), zone);
    const tasks = loadShowCalendarTasks(activeProfile?.id ?? '')
      ? filterTaskEventsForProfile(
          buildTaskEvents(hub.todoLists ?? [], today, dayKeyInZone(Date.now() + 30 * 86_400_000, zone), today),
          familyView ? null : activeProfile?.id
        ).filter((ev) => !ev.meta?.task?.projected)
      : [];
    return sortCalendarEntries(
      hideFinishedAndExpired(appointments.concat(tasks), nowMinute * 30_000, zone, { upcomingOnly: true }),
      zone
    );
  }, [snapshot.calendarEvents, enabledNonUntisIds, activeCalFilter, hub.todoLists, activeProfile?.id, familyView, zone, nowMinute]);
  // ── 4. Today's WebUntis Timetable (profile-aware) ───────────────────────────
  const todayLessons = useMemo(() => {
    const assignedUntis =
      !familyView && activeProfile && activeProfile.assignedTimetableIds.length > 0
        ? new Set(activeProfile.assignedTimetableIds)
        : null;
    const allUntis = snapshot.calendarEvents.filter((ev) => {
      if (ev.sourceType !== 'webuntis') return false;
      if (!enabledUntisIds.has(ev.sourceId)) return false;
      if (assignedUntis && !assignedUntis.has(ev.sourceId)) return false;
      return true;
    });
    const forToday = allUntis.filter((ev) => dayKeyInZone(ev.start, zone) === todayKey);
    if (forToday.length > 0) return { isToday: true, items: forToday.slice(0, 8) };
    return {
      isToday: false,
      items: allUntis.filter((ev) => new Date(ev.end).getTime() >= Date.now()).slice(0, 6),
    };
  }, [snapshot.calendarEvents, enabledUntisIds, activeProfile, familyView, zone, todayKey]);

  // ── 5. Today's Meal Plan ────────────────────────────────────────────────────
  const todayMeal = useMemo(() => {
    const calEntry = hub.mealCalendar?.[todayKey];
    if (calEntry && (calEntry.breakfast || calEntry.lunch || calEntry.dinner)) return calEntry;
    return null;
  }, [hub.mealCalendar, todayKey]);

  // ── 6. To-Dos & Dashboards ──────────────────────────────────────────────────
  const openTodos = useMemo(() => {
    const assigned =
      !familyView && activeProfile && activeProfile.assignedTodoListIds.length > 0
        ? new Set(activeProfile.assignedTodoListIds)
        : null;
    const lists = assigned ? hub.todoLists.filter((l) => assigned.has(l.id)) : hub.todoLists;
    return (lists.length > 0 ? lists : hub.todoLists)
      .flatMap((l) => l.items.filter((i) => !i.done).map((it) => ({ ...it, listName: l.name, color: l.color })))
      .slice(0, 8);
  }, [hub.todoLists, activeProfile, familyView]);

  const hiddenSvcSet = new Set(hiddenServiceIds);
  const dashboards = snapshot.services.filter((s) => !hiddenSvcSet.has(s.id)).slice(0, 8);
  const hueScenes = snapshot.hueScenes ?? [];

  if (embeddedTarget) {
    return (
      <div className="oh-kiosk-shell">
        <EmbeddedWebViewer
          url={embeddedTarget.url}
          title={embeddedTarget.title}
          onClose={() => setEmbeddedTarget(null)}
        />
      </div>
    );
  }

  return (
    <div className="oh-kiosk-shell select-none sm:p-6">
      <AgentWakeSlot place="kiosk" />
      {/* Kiosk Top Bar */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/80 pb-4">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => onOpenUpdateModal?.()}
            title="OneHome · System & Updates"
            className="oh-brand-mark-box flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl transition hover:opacity-90"
          >
            <OneHomeMark className="h-8 w-8" />
          </button>
          <div>
            <div className="font-mono text-4xl font-bold tracking-tight text-white tabular-nums sm:text-5xl">
              {now.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
              <span className="ml-1.5 text-xl font-normal text-slate-500">
                {String(now.getSeconds()).padStart(2, '0')}
              </span>
            </div>
            <div className="mt-0.5 text-sm text-slate-400">
              <OneHomeWordmark className="font-semibold" /> · ... just another Family Hub ·{' '}
              {now.toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
            </div>
          </div>
        </div>

        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2.5">
          {profiles.length > 0 && (
            <ProfileSwitcher
              profiles={profiles}
              activeProfile={activeProfile}
              variant="kiosk"
              onRequestSelectProfile={onRequestSelectProfile}
            />
          )}
          {showNetworkStats && (
            <>
              <div data-testid="kiosk-network-stat" className="flex items-center gap-2 rounded-2xl border border-slate-800 bg-slate-900/80 px-3.5 py-2 text-xs tabular-nums">
                <Wifi className="h-4 w-4 text-cyan-400" />
                <span>
                  <strong>{snapshot.stats.onlineDevices}</strong> online · {snapshot.stats.avgLatencyMs} ms
                </span>
              </div>
              <div data-testid="kiosk-network-stat" className="flex items-center gap-2 rounded-2xl border border-slate-800 bg-slate-900/80 px-3.5 py-2 text-xs tabular-nums">
                <Zap className="h-4 w-4 text-emerald-400" />
                <span>
                  Solar <strong>{snapshot.stats.solarGenW}W</strong> · <strong>{snapshot.stats.powerDrawW}W</strong>
                </span>
              </div>
            </>
          )}

          {/* Auto-hidden controls only fade out; they stay interactive so the first click / tap on the
              wall display triggers the action directly (previously the first one only revealed them). */}
          <div
            data-kiosk-controls={controlsVisible || editGridMode ? 'visible' : 'faded'}
            className={`flex max-w-full flex-wrap items-center gap-2 transition-opacity duration-300 ${
              controlsVisible || editGridMode ? 'opacity-100' : 'opacity-0 focus-within:opacity-100'
            }`}
          >
            <button
              type="button"
              onClick={() => setEditGridMode((v) => !v)}
              className={`inline-flex min-h-[48px] items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition ${
                editGridMode
                  ? 'border-amber-400 bg-amber-400/15 text-amber-300'
                  : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span>{editGridMode ? (lang === 'de' ? 'Layout fertig' : 'Done') : (lang === 'de' ? 'Layout bearbeiten' : 'Edit Layout')}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowCustomize(true)}
              className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-cyan-400" />
              <span>{lang === 'de' ? 'Widgets & Vorlagen' : 'Widgets & Presets'}</span>
            </button>
            <button
              type="button"
              onClick={() => setAutoHideControls((v) => !v)}
              aria-label={
                autoHideControls
                  ? lang === 'de'
                    ? 'Steuerleiste dauerhaft anzeigen'
                    : 'Keep controls visible'
                  : lang === 'de'
                    ? 'Steuerleiste automatisch ausblenden'
                    : 'Auto-hide controls'
              }
              className="inline-flex min-h-[48px] min-w-[48px] items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800"
            >
              {autoHideControls ? <EyeOff className="h-3.5 w-3.5" aria-hidden="true" /> : <Eye className="h-3.5 w-3.5" aria-hidden="true" />}
            </button>
            <WallDisplayControl allowed={wallDisplayAllowed} kioskMode sessionKey={activeProfile?.id ?? ''} size="kiosk" />
            {onEnterSleepMode && (
              <button
                type="button"
                onClick={onEnterSleepMode}
                aria-label={lang === 'de' ? 'Ruhemodus aktivieren' : 'Activate sleep mode'}
                data-testid="kiosk-sleep-btn"
                className="inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800"
              >
                <Moon className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={toggleFullscreen}
              aria-label={
                isFullscreen
                  ? lang === 'de'
                    ? 'Vollbild beenden'
                    : 'Exit fullscreen'
                  : lang === 'de'
                    ? 'Vollbild aktivieren'
                    : 'Enter fullscreen'
              }
              className="inline-flex min-h-[48px] min-w-[48px] items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-300 hover:bg-slate-800"
            >
              {isFullscreen ? <Minimize className="h-3.5 w-3.5" aria-hidden="true" /> : <Maximize className="h-3.5 w-3.5" aria-hidden="true" />}
            </button>
            <button
              type="button"
              onClick={handleExit}
              className="inline-flex min-h-[48px] items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3.5 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
            >
              <Minimize2 className="h-4 w-4" /> {t('kiosk.exit')}
            </button>
          </div>
        </div>
      </div>

      {/* Modular Touch-Optimized 12-Column Adaptive Kiosk Grid (S / M / L) */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
        {(() => {
          const visibleModules = layout.filter((m) => m.visible);
          const openShoppingKiosk = (hub.shoppingList ?? []).filter((i) => !i.checked);

          const wrapTile = (mod: KioskModuleConfig, vIdx: number, modSize: WidgetSize, inner: React.ReactNode) => {
            const spanClass = kioskGridSpanClass(modSize);
            const isDraggingThis = draggingKioskId === mod.id;
            const isOverThis = overKioskId === mod.id;
            return (
              <div
                key={mod.id}
                {...(editGridMode ? getKioskItemProps(mod.id) : {})}
                className={`${spanClass} flex flex-col transition-all ${
                  isDraggingThis
                    ? 'scale-[0.99] rounded-3xl opacity-65 ring-2 ring-amber-400/80'
                    : isOverThis
                      ? 'rounded-3xl ring-2 ring-cyan-400/80'
                      : ''
                }`}
              >
                {editGridMode && (
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-amber-400/50 bg-slate-900/95 px-2.5 py-1.5 text-[11px]">
                    <div
                      {...getKioskHandleProps(mod.id)}
                      role="button"
                      tabIndex={0}
                      title={lang === 'de' ? 'Ziehen zum Verschieben' : 'Drag to reorder'}
                      className="inline-flex min-h-[48px] cursor-grab items-center gap-1.5 rounded-xl px-2 py-1 font-mono text-[11px] font-semibold tracking-wider text-amber-300 uppercase select-none active:cursor-grabbing"
                    >
                      <GripVertical className="h-4 w-4 shrink-0" />
                      <span>{getKioskModuleLabel(mod.id, lang)}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="mr-1 flex overflow-hidden rounded-lg border border-slate-700 bg-slate-950 font-mono text-[11px]">
                        {(['sm', 'md', 'lg'] as const).map((sz) => (
                          <button
                            key={sz}
                            type="button"
                            onClick={() => setModuleSize(mod.id, sz)}
                            className={`min-h-[48px] min-w-[48px] px-2.5 py-1 font-semibold transition ${
                              modSize === sz ? 'bg-amber-400 text-slate-950' : 'text-slate-400 hover:text-white'
                            }`}
                          >
                            {sz.toUpperCase()}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        disabled={vIdx === 0}
                        onClick={() => moveVisibleModule(mod.id, -1)}
                        title={lang === 'de' ? 'Nach vorne' : 'Move earlier'}
                        className="inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-lg border border-slate-700 bg-slate-950 text-slate-300 transition active:scale-95 disabled:opacity-30"
                      >
                        <ArrowLeft className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        disabled={vIdx === visibleModules.length - 1}
                        onClick={() => moveVisibleModule(mod.id, 1)}
                        title={lang === 'de' ? 'Nach hinten' : 'Move later'}
                        className="inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-lg border border-slate-700 bg-slate-950 text-slate-300 transition active:scale-95 disabled:opacity-30"
                      >
                        <ArrowRight className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => updateModule(mod.id, { visible: false })}
                        title={lang === 'de' ? 'Widget ausblenden' : 'Hide widget'}
                        className="inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-lg border border-slate-700 bg-slate-950 text-slate-400 transition hover:text-rose-400 active:scale-95"
                      >
                        <EyeOff className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                )}
                <div className="flex-1">{inner}</div>
              </div>
            );
          };

          return visibleModules.map((mod, vIdx) => {
            const modSize = resolveKioskSize(mod);

            // ── Weather (sm / md / lg) ──────────────────────────────────────
            if (mod.id === 'weather') {
              return wrapTile(mod, vIdx, modSize, <WeatherWidget weather={weather} size={modSize} />);
            }

            // ── Grouped Room Lighting Tiles (sm = simple, md = normal, lg = details) ──
            if (mod.id === 'rooms') {
              const totalOn = visibleLightRooms.reduce((s, r) => s + r.onCount, 0);
              const displayRooms = modSize === 'sm' ? visibleLightRooms.slice(0, 4) : visibleLightRooms;
              return wrapTile(
                mod,
                vIdx,
                modSize,
                <section className={`np-card h-full space-y-3.5 rounded-3xl ${modSize === 'sm' ? 'p-4' : 'p-5'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Lightbulb className="h-4 w-4 text-amber-400" />
                      <h3 className="text-sm font-bold text-white">
                        {lang === 'de' ? 'Beleuchtung nach Raum' : 'Room Lighting'}
                      </h3>
                      <span className="rounded-lg bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-300 tabular-nums">
                        {totalOn} {lang === 'de' ? 'an' : 'on'}
                      </span>
                    </div>
                    {displayRooms.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void onRoomLights('ALL', 'off')}
                        className={`inline-flex min-h-[48px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-[11px] font-semibold transition active:scale-95 ${
                          totalOn > 0
                            ? 'border-rose-500/45 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
                            : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-rose-500/40 hover:text-rose-300'
                        }`}
                      >
                        <Power className="h-3.5 w-3.5" />
                        <span>
                          {lang === 'de' ? 'Alle Lampen ausschalten' : 'Turn off all lights'}
                        </span>
                      </button>
                    )}
                  </div>

                  {displayRooms.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      {lang === 'de' ? 'Keine Licht-Räume sichtbar.' : 'No lighting rooms visible.'}
                    </p>
                  ) : (
                    <div
                      className={`grid gap-2.5 ${
                        modSize === 'sm'
                          ? 'grid-cols-1'
                          : modSize === 'lg'
                            ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
                            : 'grid-cols-1 sm:grid-cols-2'
                      }`}
                    >
                      {displayRooms.map((rm) => {
                        const anyOn = rm.onCount > 0;
                        const isDimOpen = dimmerRoom === rm.room;
                        const curBri = roomBrightnessDraft[rm.room] ?? (rm.avgBrightness || 80);
                        return (
                          <div
                            key={rm.room}
                            className={`rounded-2xl border transition ${modSize === 'sm' ? 'p-3' : 'p-4'} ${
                              anyOn
                                ? 'border-amber-400/50 bg-amber-500/10'
                                : 'border-slate-800 bg-slate-950/60'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <div className="truncate text-sm font-bold text-white">{rm.room}</div>
                                <div className="mt-0.5 text-xs text-slate-400">
                                  {anyOn
                                    ? lang === 'de'
                                      ? `${rm.onCount}/${rm.total} an`
                                      : `${rm.onCount}/${rm.total} on`
                                    : lang === 'de'
                                      ? `Aus (${rm.total})`
                                      : `Off (${rm.total})`}
                                </div>
                              </div>

                              <div className="flex shrink-0 items-center gap-1.5">
                                {modSize !== 'sm' && rm.dimmable && (
                                  <button
                                    type="button"
                                    onClick={() => setDimmerRoom(isDimOpen ? null : rm.room)}
                                    title={lang === 'de' ? 'Schnell-Dimmer' : 'Quick dimmer'}
                                    className={`inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-xl border p-2.5 text-xs transition ${
                                      isDimOpen
                                        ? 'border-cyan-500/50 bg-cyan-500/20 text-cyan-200'
                                        : 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
                                    }`}
                                  >
                                    <SlidersHorizontal className="h-4 w-4" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void onRoomLights(rm.room, anyOn ? 'off' : 'on')}
                                  aria-label={`${rm.room} ${anyOn ? 'off' : 'on'}`}
                                  className={`flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-2xl border transition active:scale-95 ${
                                    anyOn
                                      ? 'border-amber-400 bg-amber-500 text-slate-950 shadow-lg shadow-amber-500/20'
                                      : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-cyan-500/40'
                                  }`}
                                >
                                  <Power className={modSize === 'sm' ? 'h-4 w-4' : 'h-5 w-5'} />
                                </button>
                              </div>
                            </div>

                            {/* Optional Quick Room Dimmer */}
                            {rm.dimmable && isDimOpen && (
                              <div className="mt-3 space-y-2 border-t border-slate-800/70 pt-3">
                                <div className="flex items-center justify-between text-[11px] text-slate-400">
                                  <span>{lang === 'de' ? 'Raum-Helligkeit' : 'Room Brightness'}</span>
                                  <span className="font-mono font-bold text-amber-300">{curBri}%</span>
                                </div>
                                <input
                                  type="range"
                                  aria-label={`${rm.room} ${lang === 'de' ? 'Helligkeit' : 'Brightness'}`}
                                  min={5}
                                  max={100}
                                  step={5}
                                  value={curBri}
                                  onChange={(e) =>
                                    setRoomBrightnessDraft((prev) => ({
                                      ...prev,
                                      [rm.room]: Number(e.target.value),
                                    }))
                                  }
                                  onMouseUp={(e) =>
                                    void onRoomLights(rm.room, 'on', Number((e.target as HTMLInputElement).value))
                                  }
                                  onTouchEnd={(e) =>
                                    void onRoomLights(rm.room, 'on', Number((e.target as HTMLInputElement).value))
                                  }
                                  className="w-full"
                                />
                                <div className="flex gap-1.5">
                                  {[25, 50, 75, 100].map((pct) => (
                                    <button
                                      key={pct}
                                      type="button"
                                      onClick={() => {
                                        setRoomBrightnessDraft((prev) => ({ ...prev, [rm.room]: pct }));
                                        void onRoomLights(rm.room, 'on', pct);
                                      }}
                                      className="min-h-[48px] flex-1 rounded-lg border border-slate-700 bg-slate-900 py-1 font-mono text-[10px] font-semibold text-slate-200 hover:border-amber-400/60"
                                    >
                                      {pct}%
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            }

            // ── Quick Scenes (sm / md / lg) ─────────────────────────────────
            if (mod.id === 'scenes') {
              const limit = modSize === 'sm' ? 4 : modSize === 'md' ? 6 : 12;
              return wrapTile(
                mod,
                vIdx,
                modSize,
                <section className={`np-card h-full space-y-3 rounded-3xl ${modSize === 'sm' ? 'p-4' : 'p-5'}`}>
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-cyan-400" />
                    <h3 className="text-sm font-bold text-white">
                      {lang === 'de' ? 'Szenen-Schnellwahl' : 'Quick Scenes'}
                    </h3>
                  </div>
                  {hueScenes.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      {lang === 'de' ? 'Keine Hue-Szenen verfügbar.' : 'No scenes available.'}
                    </p>
                  ) : (
                    <div
                      className={`grid gap-2 ${
                        modSize === 'sm'
                          ? 'grid-cols-2'
                          : modSize === 'lg'
                            ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4'
                            : 'grid-cols-2 sm:grid-cols-3'
                      }`}
                    >
                      {hueScenes.slice(0, limit).map((sc) => (
                        <button
                          key={sc.id}
                          type="button"
                          onClick={() => void onActivateScene(sc.id, sc.groupId)}
                          className={`flex flex-col items-start rounded-2xl border border-slate-800 bg-slate-950/70 text-left transition hover:border-cyan-500/50 hover:bg-cyan-500/10 active:scale-95 ${
                            modSize === 'sm' ? 'p-2.5' : 'p-3.5'
                          }`}
                        >
                          <span className="truncate text-xs font-bold text-white">{sc.name}</span>
                          {modSize !== 'sm' && sc.room && (
                            <span className="mt-0.5 truncate text-[10px] text-slate-400">{sc.room}</span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              );
            }

            // ── Heating & Room Temperature (sm / md / lg) ───────────────────
            if (mod.id === 'climate') {
              const limit = modSize === 'sm' ? 3 : modSize === 'md' ? 4 : 8;
              return wrapTile(
                mod,
                vIdx,
                modSize,
                <section className={`np-card h-full space-y-3 rounded-3xl ${modSize === 'sm' ? 'p-4' : 'p-5'}`}>
                  <div className="flex items-center gap-2">
                    <Thermometer className="h-4 w-4 text-orange-400" />
                    <h3 className="text-sm font-bold text-white">
                      {lang === 'de' ? 'Heizung & Raumtemperatur' : 'Heating & Room Climate'}
                    </h3>
                  </div>

                  {climateEntities.length === 0 && tempSensors.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      {lang === 'de' ? 'Keine Thermostate oder Temperatursensoren gefunden.' : 'No thermostats or temperature sensors found.'}
                    </p>
                  ) : (
                    <div
                      className={`grid gap-2.5 ${
                        modSize === 'sm'
                          ? 'grid-cols-1'
                          : modSize === 'lg'
                            ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
                            : 'grid-cols-1 sm:grid-cols-2'
                      }`}
                    >
                      {climateEntities.slice(0, limit).map((cl) => {
                        const target =
                          typeof cl.attributes.targetTemperature === 'number'
                            ? cl.attributes.targetTemperature
                            : cl.numericValue ?? 20;
                        const current =
                          typeof cl.attributes.currentTemperature === 'number'
                            ? cl.attributes.currentTemperature
                            : undefined;
                        const heating = cl.state === 'heat' || (current !== undefined && target > current + 0.3);
                        return (
                          <div
                            key={cl.id}
                            className={`rounded-2xl border ${modSize === 'sm' ? 'p-3' : 'p-3.5'} ${
                              heating
                                ? 'border-orange-500/40 bg-orange-500/10'
                                : 'border-slate-800 bg-slate-950/60'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <div className="truncate text-xs font-bold text-white">{cl.room || cl.name}</div>
                                <div className="text-[11px] text-slate-400">
                                  {current !== undefined
                                    ? `${lang === 'de' ? 'Ist' : 'Now'}: ${current.toFixed(1)}°C`
                                    : cl.name}
                                </div>
                              </div>
                              {modSize === 'sm' ? (
                                <span className="font-mono text-sm font-bold text-orange-300 tabular-nums">
                                  {target.toFixed(1)}°C
                                </span>
                              ) : (
                                heating && <Flame className="h-4 w-4 shrink-0 text-orange-400" />
                              )}
                            </div>
                            {modSize !== 'sm' && (
                              <div className="mt-3 flex items-center justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void onSmartAction(cl.id, {
                                      action: 'set_temperature',
                                      value: Math.max(5, Math.round((target - 0.5) * 2) / 2),
                                    })
                                  }
                                  className="flex h-[48px] w-[48px] items-center justify-center rounded-xl border border-slate-700 bg-slate-900 text-white hover:border-cyan-400 active:scale-95"
                                >
                                  <Minus className="h-4 w-4" />
                                </button>
                                <span className="font-mono text-xl font-bold text-white tabular-nums">
                                  {target.toFixed(1)}°C
                                </span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void onSmartAction(cl.id, {
                                      action: 'set_temperature',
                                      value: Math.min(30, Math.round((target + 0.5) * 2) / 2),
                                    })
                                  }
                                  className="flex h-[48px] w-[48px] items-center justify-center rounded-xl border border-slate-700 bg-slate-900 text-white hover:border-orange-400 active:scale-95"
                                >
                                  <Plus className="h-4 w-4" />
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {(climateEntities.length === 0 || modSize === 'lg') &&
                        tempSensors.slice(0, modSize === 'lg' ? 4 : 3).map((s) => (
                          <div key={s.id} className="rounded-2xl border border-slate-800 bg-slate-950/60 p-3.5">
                            <div className="truncate text-xs text-slate-400">{s.room || s.name}</div>
                            <div className="mt-1 font-mono text-2xl font-bold text-white tabular-nums">
                              {s.numericValue}°C
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </section>
              );
            }

            // ── Today's Calendar (sm / md / lg) ─────────────────────────────
            if (mod.id === 'calendars') {
              const items = capKeepingAppointments(calendarEntries, modSize === 'sm' ? 3 : modSize === 'md' ? 6 : 10);
              return wrapTile(
                mod,
                vIdx,
                modSize,
                <section className={`np-card h-full space-y-3 rounded-3xl ${modSize === 'sm' ? 'p-4' : 'p-5'}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Calendar className="h-4 w-4 text-cyan-400" />
                      <h3 className="text-sm font-bold text-white">
                        {lang === 'de' ? 'Kalender-Tagesübersicht' : 'Today’s Calendar'}
                      </h3>
                    </div>
                    {enabledNonUntisSources.length > 0 && (
                      <CalendarFilterDropdown
                        sources={enabledNonUntisSources}
                        profiles={profiles}
                        allSources={snapshot.calendarSources}
                        visibleCalendarIds={visibleCalendarIds}
                        onToggleCalendar={onToggleCalendarVisibility}
                      />
                    )}
                  </div>
                  {items.length === 0 ? (
                    <p className="text-xs text-slate-500">{t('kiosk.noEvents')}</p>
                  ) : (
                    <div className={modSize === 'lg' ? 'grid grid-cols-1 gap-2 md:grid-cols-2' : 'space-y-2'}>
                      {items.map((ev) => {
                        const isToday = dayKeyInZone(ev.start, zone) === todayKey;
                        return (
                          <button
                            key={ev.id}
                            type="button"
                            onClick={() => {
                              // Tasks are shown read-only on the wall display
                              if (ev.meta?.entryType !== 'task') setSelectedEvent(ev);
                            }}
                            data-testid={ev.meta?.entryType === 'task' ? 'kiosk-task-entry' : undefined}
                            className="flex w-full items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-left transition hover:border-cyan-500/40"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span className="h-7 w-1 shrink-0 rounded-full" style={{ backgroundColor: ev.color }} />
                              <div className="min-w-0">
                                <div className="truncate text-sm font-semibold text-white">{ev.title}</div>
                                {modSize !== 'sm' && (
                                  <div className="truncate text-xs text-slate-400">
                                    {[calendarDisplayName(ev.sourceName), modSize === 'lg' ? ev.location : null].filter(Boolean).join(' · ')}
                                  </div>
                                )}
                              </div>
                            </div>
                            <span className="shrink-0 font-mono text-xs text-cyan-300 tabular-nums">
                              {isToday && !ev.allDay
                                ? new Date(ev.start).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
                                : new Date(ev.start).toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit' })}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            }

            // ── Today's Timetable (WebUntis, sm / md / lg) ──────────────────
            if (mod.id === 'timetables') {
              const items = todayLessons.items.slice(0, modSize === 'sm' ? 3 : modSize === 'md' ? 6 : 12);
              return wrapTile(
                mod,
                vIdx,
                modSize,
                <section className={`np-card h-full space-y-3 rounded-3xl ${modSize === 'sm' ? 'p-4' : 'p-5'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <GraduationCap className="h-4 w-4 text-amber-400" />
                      <h3 className="text-sm font-bold text-white">
                        {todayLessons.isToday
                          ? lang === 'de'
                            ? 'Stundenplan heute'
                            : 'Today’s Timetable'
                          : lang === 'de'
                            ? 'Nächste Schulstunden'
                            : 'Upcoming Lessons'}
                      </h3>
                    </div>
                    {activeProfile && (
                      <span className="rounded-lg bg-slate-900 px-2 py-0.5 text-[10px] text-slate-300">
                        {activeProfile.displayName || activeProfile.name}
                      </span>
                    )}
                  </div>
                  {items.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      {lang === 'de' ? 'Heute kein Unterricht eingetragen.' : 'No classes scheduled today.'}
                    </p>
                  ) : (
                    <div
                      className={`grid gap-2 ${
                        modSize === 'sm'
                          ? 'grid-cols-1'
                          : modSize === 'lg'
                            ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
                            : 'grid-cols-1 sm:grid-cols-2'
                      }`}
                    >
                      {items.map((ev) => {
                        const cancelled = ev.meta?.code === 'cancelled';
                        return (
                          <button
                            key={ev.id}
                            type="button"
                            onClick={() => setSelectedEvent(ev)}
                            className={`flex items-center justify-between gap-2 rounded-2xl border px-3 py-2.5 text-left ${
                              cancelled
                                ? 'border-rose-500/40 bg-rose-500/10'
                                : 'border-slate-800 bg-slate-950/60 hover:border-amber-500/40'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className={`truncate text-xs font-bold ${cancelled ? 'text-rose-300 line-through' : 'text-white'}`}>
                                {ev.meta?.subject || ev.title}
                              </div>
                              {modSize !== 'sm' && (
                                <div className="truncate text-[10px] text-slate-400">
                                  {ev.meta?.room ? `${lang === 'de' ? 'Raum' : 'Room'} ${ev.meta.room}` : calendarDisplayName(ev.sourceName)}
                                  {modSize === 'lg' && ev.meta?.teacher ? ` · ${ev.meta.teacher}` : ''}
                                </div>
                              )}
                            </div>
                            <span className="shrink-0 font-mono text-[11px] text-amber-300 tabular-nums">
                              {new Date(ev.start).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            }

            // ── Today's Meal Plan (sm / md / lg) ────────────────────────────
            if (mod.id === 'meals') {
              const mealRows = todayMeal
                ? ([
                    { key: 'breakfast' as const, label: lang === 'de' ? 'Morgens' : 'Breakfast', text: todayMeal.breakfast },
                    { key: 'lunch' as const, label: lang === 'de' ? 'Mittags' : 'Lunch', text: todayMeal.lunch },
                    { key: 'dinner' as const, label: lang === 'de' ? 'Abends' : 'Dinner', text: todayMeal.dinner },
                  ] as const)
                : [];
              const primary = mealRows.find((r) => r.key === 'dinner' && r.text) ?? mealRows.find((r) => r.text);
              return wrapTile(
                mod,
                vIdx,
                modSize,
                <section className={`np-card h-full space-y-3 rounded-3xl ${modSize === 'sm' ? 'p-4' : 'p-5'}`}>
                  <div className="flex items-center gap-2">
                    <UtensilsCrossed className="h-4 w-4 text-rose-400" />
                    <h3 className="text-sm font-bold text-white">
                      {lang === 'de' ? 'Essensplan heute' : 'Today’s Meal Plan'}
                    </h3>
                  </div>
                  {!todayMeal ? (
                    <p className="text-xs text-slate-500">
                      {lang === 'de' ? 'Für heute sind keine Mahlzeiten geplant.' : 'No meals planned for today.'}
                    </p>
                  ) : modSize === 'sm' ? (
                    <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-3">
                      <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                        {primary?.label ?? (lang === 'de' ? 'Heute' : 'Today')}
                      </div>
                      <div className="mt-0.5 text-sm font-bold text-white">{primary?.text || '—'}</div>
                    </div>
                  ) : (
                    <div className={`grid gap-2.5 ${modSize === 'lg' ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-1'}`}>
                      {mealRows.map((row) => {
                        const rec = todayMeal.recipes?.[row.key];
                        return (
                          <div key={row.key} className="flex items-center gap-3 rounded-2xl border border-slate-800 bg-slate-950/60 p-3">
                            {modSize === 'lg' && rec?.imageUrl && (
                              <img src={rec.imageUrl} alt={row.text} className="h-12 w-12 shrink-0 rounded-xl object-cover" />
                            )}
                            <div className="min-w-0">
                              <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                                {row.label}
                              </div>
                              <div className="mt-0.5 truncate text-sm font-semibold text-white">
                                {row.text || '—'}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            }

            // ── Shopping List (NEW Kiosk Widget, sm / md / lg) ──────────────
            if (mod.id === 'shopping') {
              const limit = modSize === 'sm' ? 4 : modSize === 'md' ? 8 : 12;
              const items = openShoppingKiosk.slice(0, limit);
              return wrapTile(
                mod,
                vIdx,
                modSize,
                <section className={`np-card h-full space-y-3 rounded-3xl ${modSize === 'sm' ? 'p-4' : 'p-5'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShoppingCart className="h-4 w-4 text-emerald-400" />
                      <h3 className="text-sm font-bold text-white">{t('nav.shopping')}</h3>
                    </div>
                    <span className="rounded-lg bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-300 tabular-nums">
                      {openShoppingKiosk.length}
                    </span>
                  </div>
                  {items.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      {lang === 'de' ? 'Einkaufsliste ist leer.' : 'Shopping list is empty.'}
                    </p>
                  ) : (
                    <div
                      className={`grid gap-1.5 ${
                        modSize === 'lg'
                          ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
                          : modSize === 'md'
                            ? 'grid-cols-1 sm:grid-cols-2'
                            : 'grid-cols-1'
                      }`}
                    >
                      {items.map((it) => {
                        const match = findCatalogMatch(it.name);
                        return (
                          <div
                            key={it.id}
                            className="flex items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
                          >
                            <span className="flex min-w-0 items-center gap-1.5 truncate font-medium text-slate-100">
                              {match && <span>{match.icon}</span>}
                              <span className="truncate">{it.name}</span>
                            </span>
                            {it.quantity && (
                              <span className="shrink-0 font-mono text-[10px] text-slate-400">{it.quantity}</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            }

            // ── Public Transit Departures & Disruptions (sm / md / lg) ──────
            if (mod.id === 'transit') {
              return wrapTile(
                mod,
                vIdx,
                modSize,
                <TransitAlertsCompactWidget
                  feed={transitFeed ?? null}
                  size={modSize}
                  onOpenInApp={(url, title) => setEmbeddedTarget({ url, title })}
                />
              );
            }

            // ── Dedicated Kiosk Mini-Player Widget (sm / md / lg) ───────────
            if (mod.id === 'media') {
              const m = mediaPlayback?.media;
              const active = Boolean(mediaPlayback?.sessionActive && m);
              const isRadio = m?.kind === 'radio';
              const isYt = m?.kind === 'youtube';
              const isSpotify = m?.kind === 'spotify';
              const hasPlay = isRadio || isYt || (isSpotify && Boolean(mediaPlayback?.spotifyControlReady));
              const isPlaying = isRadio
                ? mediaPlayback?.playingRadio
                : isYt
                  ? mediaPlayback?.playingYouTube
                  : mediaPlayback?.spotifyControlReady
                    ? Boolean(mediaPlayback?.playingSpotify)
                    : active;
              const MediaIcon = m?.kind === 'spotify' ? Disc3 : m?.kind === 'youtube' ? Tv : m?.kind === 'radio' ? Radio : Music;
              return wrapTile(
                mod,
                vIdx,
                modSize,
                <section className={`np-card h-full space-y-3 rounded-3xl ${modSize === 'sm' ? 'p-4' : 'p-5'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Music className="h-4 w-4 text-cyan-400" />
                      <h3 className="text-sm font-bold text-white">
                        {lang === 'de' ? 'Kiosk Mini-Player' : 'Kiosk Mini-Player'}
                      </h3>
                    </div>
                    {onOpenMediaFromKiosk && (
                      <button
                        type="button"
                        onClick={onOpenMediaFromKiosk}
                        className="text-xs font-medium text-cyan-400 hover:underline"
                      >
                        {lang === 'de' ? 'Mediathek' : 'Media'}
                      </button>
                    )}
                  </div>

                  {!active || !m ? (
                    <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-950/60 p-3.5">
                      <span className="text-xs text-slate-400">
                        {lang === 'de' ? 'Aktuell läuft keine Wiedergabe.' : 'Nothing playing right now.'}
                      </span>
                      {onOpenMediaFromKiosk && (
                        <button
                          type="button"
                          onClick={onOpenMediaFromKiosk}
                          className="min-h-[48px] rounded-xl bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950"
                        >
                          {lang === 'de' ? 'Starten' : 'Start'}
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3 rounded-2xl border border-cyan-500/35 bg-slate-950/70 p-3.5">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-300">
                            <MediaIcon className={`h-5 w-5 ${isPlaying ? 'animate-pulse' : ''}`} />
                          </div>
                          <div className="min-w-0">
                            <div className="truncate text-sm font-bold text-white">{m.title}</div>
                            <div className="truncate text-xs text-slate-400">
                              {m.kind.toUpperCase()} · {isPlaying ? (lang === 'de' ? 'Läuft' : 'Playing') : (lang === 'de' ? 'Pausiert' : 'Paused')}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {hasPlay && onMediaTogglePlay && (
                            <button
                              type="button"
                              onClick={onMediaTogglePlay}
                              className="flex h-[48px] w-[48px] items-center justify-center rounded-xl bg-cyan-500 text-slate-950"
                            >
                              {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                            </button>
                          )}
                          {onMediaStop && (
                            <button
                              type="button"
                              onClick={onMediaStop}
                              className="flex h-[48px] w-[48px] items-center justify-center rounded-xl border border-rose-500/35 bg-rose-500/10 text-rose-300"
                            >
                              <Square className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </div>
                      {modSize !== 'sm' && (
                        (isRadio || isYt) && onMediaToggleMute && onMediaChangeVolume ? (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={onMediaToggleMute}
                              aria-label={
                                mediaPlayback?.muted
                                  ? lang === 'de'
                                    ? 'Stummschaltung aufheben'
                                    : 'Unmute'
                                  : lang === 'de'
                                    ? 'Stummschalten'
                                    : 'Mute'
                              }
                              className="inline-flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-white"
                            >
                              {mediaPlayback?.muted ? <VolumeX className="h-4 w-4 text-rose-300" aria-hidden="true" /> : <Volume2 className="h-4 w-4" aria-hidden="true" />}
                            </button>
                            <input
                              type="range"
                              aria-label={lang === 'de' ? 'Lautstärke' : 'Volume'}
                              min={0}
                              max={1}
                              step={0.05}
                              value={mediaPlayback?.muted ? 0 : (mediaPlayback?.volume ?? 0.75)}
                              onChange={(e) => onMediaChangeVolume(Number(e.target.value))}
                              className="w-full accent-cyan-400"
                            />
                            <span className="w-9 shrink-0 text-right font-mono text-[11px] text-slate-400 tabular-nums">
                              {mediaPlayback?.muted ? '0%' : `${Math.round((mediaPlayback?.volume ?? 0.75) * 100)}%`}
                            </span>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 text-[11px] text-slate-400">
                            <Volume2 className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                            <span>
                              {lang === 'de'
                                ? 'Lautstärke über Gerät/System regeln'
                                : 'Use device/system volume'}
                            </span>
                          </div>
                        )
                      )}
                    </div>
                  )}
                </section>
              );
            }

            // ── To-Dos (sm / md / lg) ───────────────────────────────────────
            if (mod.id === 'todos') {
              const items = openTodos.slice(0, modSize === 'sm' ? 3 : modSize === 'md' ? 6 : 10);
              return wrapTile(
                mod,
                vIdx,
                modSize,
                <section className={`np-card h-full space-y-3 rounded-3xl ${modSize === 'sm' ? 'p-4' : 'p-5'}`}>
                  <div className="flex items-center gap-2">
                    <CheckSquare className="h-4 w-4 text-emerald-400" />
                    <h3 className="text-sm font-bold text-white">{t('nav.todos')}</h3>
                  </div>
                  {items.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      {lang === 'de' ? 'Alle Aufgaben erledigt.' : 'All tasks done.'}
                    </p>
                  ) : (
                    <div className={modSize === 'lg' ? 'grid grid-cols-1 gap-2 md:grid-cols-2' : 'space-y-2'}>
                      {items.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-xs"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
                            <span className="truncate font-medium text-slate-100">{item.title}</span>
                          </div>
                          {modSize !== 'sm' && (
                            <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                              {item.listName}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              );
            }

            // ── Dashboards (sm / md / lg) ───────────────────────────────────
            if (mod.id === 'dashboards') {
              const items = dashboards.slice(0, modSize === 'sm' ? 4 : modSize === 'md' ? 6 : 12);
              return wrapTile(
                mod,
                vIdx,
                modSize,
                <section className={`np-card h-full space-y-3 rounded-3xl ${modSize === 'sm' ? 'p-4' : 'p-5'}`}>
                  <h3 className="text-sm font-bold text-white">{t('hub.dashboards.title')}</h3>
                  <div
                    className={`grid gap-2.5 ${
                      modSize === 'sm'
                        ? 'grid-cols-1 sm:grid-cols-2'
                        : modSize === 'lg'
                          ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4'
                          : 'grid-cols-2 sm:grid-cols-3'
                    }`}
                  >
                    {items.map((svc) => (
                      <button
                        key={svc.id}
                        type="button"
                        onClick={() => setEmbeddedTarget({ url: svc.url, title: svc.name })}
                        className="flex items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/60 px-3 py-2.5 text-left text-xs transition hover:border-cyan-500/40"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                              svc.status === 'down' ? 'bg-rose-500' : 'bg-emerald-400'
                            }`}
                          />
                          <span className="truncate font-semibold text-white">{svc.name}</span>
                        </span>
                        <ExternalLink className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                      </button>
                    ))}
                  </div>
                </section>
              );
            }

            return null;
          });
        })()}
      </div>

      {/* Kiosk Widget, Layout Presets & Room Customizer Modal */}
      {showCustomize && (
        <Dialog
          onClose={() => setShowCustomize(false)}
          ariaLabelledBy="kiosk-customize-title"
          backdropClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          panelClassName="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-3xl border border-slate-700 bg-slate-900 shadow-2xl"
        >
            <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
              <div>
                <h3 id="kiosk-customize-title" className="text-sm font-bold text-white">
                  {lang === 'de' ? 'Kiosk-Layout, Widgets & Größen (S / M / L)' : 'Configure Kiosk Layout, Widgets & Sizes'}
                </h3>
                <p className="text-[11px] text-slate-400">
                  {lang === 'de'
                    ? 'S = Einfach (1/3) · M = Normal (1/2) · L = Details (Volle Breite)'
                    : 'S = Simple (1/3) · M = Normal (1/2) · L = Detailed (Full Width)'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCustomize(false)}
                aria-label={lang === 'de' ? 'Schließen' : 'Close'}
                className="inline-flex h-[48px] w-[48px] items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-6">
              {/* Layout Presets */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                    {lang === 'de' ? 'Layout-Vorlagen' : 'Layout Presets'}
                  </span>
                  <button
                    type="button"
                    onClick={() => void onUpdateKioskLayout?.(DEFAULT_KIOSK_LAYOUT)}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-white"
                  >
                    <RotateCcw className="h-3 w-3" /> {lang === 'de' ? 'Zurücksetzen' : 'Reset'}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(Object.entries(KIOSK_PRESETS) as Array<[keyof typeof KIOSK_PRESETS, (typeof KIOSK_PRESETS)['default']]>).map(
                    ([key, preset]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => void onUpdateKioskLayout?.(preset.layout)}
                        className="min-h-[48px] rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-cyan-500/50 hover:text-cyan-200"
                      >
                        {lang === 'de' ? preset.labelDe : preset.labelEn}
                      </button>
                    )
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  {lang === 'de' ? 'Kiosk-Widgets, Größe & Reihenfolge' : 'Kiosk Widgets, Size & Order'}
                </div>
                {layout.map((mod, idx) => {
                  const modSize = resolveKioskSize(mod);
                  return (
                    <div
                      key={mod.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs"
                    >
                      <label className="flex items-center gap-2.5 text-slate-200">
                        <input
                          type="checkbox"
                          checked={mod.visible}
                          onChange={(e) => updateModule(mod.id, { visible: e.target.checked })}
                          className="h-4 w-4 accent-cyan-500"
                        />
                        <span className="font-medium">{getKioskModuleLabel(mod.id, lang)}</span>
                      </label>
                      <div className="flex items-center gap-1">
                        <div className="mr-1 flex overflow-hidden rounded-lg border border-slate-700 bg-slate-900 font-mono text-[10px]">
                          {(['sm', 'md', 'lg'] as const).map((sz) => (
                            <button
                              key={sz}
                              type="button"
                              onClick={() => setModuleSize(mod.id, sz)}
                              className={`min-h-[48px] min-w-[48px] px-2 py-0.5 font-semibold transition ${
                                modSize === sz ? 'bg-amber-400 text-slate-950' : 'text-slate-400 hover:text-white'
                              }`}
                            >
                              {sz.toUpperCase()}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveModule(idx, -1)}
                          className="inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-lg border border-slate-700 bg-slate-900 p-1 text-slate-300 disabled:opacity-30"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === layout.length - 1}
                          onClick={() => moveModule(idx, 1)}
                          className="inline-flex min-h-[48px] min-w-[48px] items-center justify-center rounded-lg border border-slate-700 bg-slate-900 p-1 text-slate-300 disabled:opacity-30"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {allLightRooms.length > 0 && (
                <div className="space-y-2 border-t border-slate-800 pt-4">
                  <div className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                    {lang === 'de' ? 'Sichtbare Licht-Räume im Kiosk' : 'Visible Lighting Rooms in Kiosk'}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {allLightRooms.map((rm) => {
                      const shown = !hiddenRoomSet.has(rm.room);
                      return (
                        <button
                          key={rm.room}
                          type="button"
                          onClick={() => toggleHiddenRoom(rm.room)}
                          className={`min-h-[48px] rounded-xl border px-3 py-1.5 text-xs font-medium ${
                            shown
                              ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                              : 'border-slate-800 bg-slate-950 text-slate-500 line-through'
                          }`}
                        >
                          {rm.room} ({rm.total})
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
        </Dialog>
      )}

      {selectedEvent && (
        <EventDetailModal event={selectedEvent} onClose={() => setSelectedEvent(null)} />
      )}
    </div>
  );
}
