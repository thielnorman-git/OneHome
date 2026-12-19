import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  CheckSquare,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  GraduationCap,
  GripVertical,
  Home,
  LayoutDashboard,
  LayoutGrid,
  Lightbulb,
  Plus,
  RotateCcw,
  Router,
  ShoppingCart,
  SlidersHorizontal,
  Sparkles,
  UtensilsCrossed,
  Video,
  Wifi,
} from 'lucide-react';
import type {
  CalendarEvent,
  FamilyProfile,
  HubData,
  NetworkSnapshot,
  ProfileOverviewLayout,
  TodoList,
  TransitFeedSnapshot,
  WeatherForecastData,
  WidgetSize,
} from '@shared/types';
import { resolveEffectiveProfileModules } from '@shared/profilePermissions';
import { WeatherWidget } from './WeatherWidget';
import { TransitAlertsCompactWidget } from './TransitAlertsView';
import { CamerasView } from './CamerasView';
import { EventDetailModal } from './calendar/EventDetailModal';
import { CalendarFilterDropdown } from './CalendarFilterDropdown';
import { SwissBadge, SwissMetricCell, SwissSection } from './ui/SwissLayout';
import { MealThumbnail } from './ui/MealThumbnail';
import type { SmartHomeDrillView } from './SmartHomeView';
import { toLocalDateKey } from './calendar/calendarUtils';
import { buildTaskEvents, filterTaskEventsForProfile, loadShowCalendarTasks } from '../calendarTasks';
import { capKeepingAppointments, hideFinishedAndExpired, sortCalendarEntries } from '../calendarOrder';
import { dayKeyInZone, resolveTimeZone } from '@shared/timeZone';
import { SHOPPING_CATEGORIES, findCatalogMatch } from '../data/foodCatalog';
import { useI18n } from '../i18n';
import { usePointerReorder } from '../hooks/usePointerReorder';
import { useLayoutConfig } from '../context/LayoutConfigContext';
import { ToolbarDrawerPortal, useToolbarDrawer } from '../context/ToolbarDrawerContext';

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
  | 'inventory'
  | 'family'
  | 'profile'
  | 'children'
  | 'cameras'
  | 'admin'
  | 'automations'
  | 'logs'
  | 'settings';

export type OverviewWidgetId =
  | 'weather'
  | 'stats'
  | 'transit'
  | 'rooms'
  | 'calendars'
  | 'timetables'
  | 'meals'
  | 'shopping'
  | 'todos'
  | 'dashboards'
  | 'cameras';

const ALL_WIDGET_IDS: OverviewWidgetId[] = [
  'weather',
  'stats',
  'transit',
  'rooms',
  'calendars',
  'timetables',
  'meals',
  'shopping',
  'todos',
  'dashboards',
  'cameras',
];

/** Standard-Reihenfolge im card-tabs-Modus: Termine, Stundenplan & Aufgaben rücken auf die frei gewordene Wetter-Fläche. */
const CARD_TABS_DEFAULT_ORDER: OverviewWidgetId[] = [
  'calendars',
  'timetables',
  'todos',
  'rooms',
  'transit',
  'stats',
  'meals',
  'shopping',
  'dashboards',
  'cameras',
  'weather',
];

const DEFAULT_HIDDEN_WIDGETS: OverviewWidgetId[] = ['meals', 'shopping', 'cameras'];

const DEFAULT_WIDGET_SIZES: Record<OverviewWidgetId, WidgetSize> = {
  weather: 'lg',
  stats: 'md',
  transit: 'md',
  rooms: 'lg',
  calendars: 'md',
  timetables: 'md',
  meals: 'sm',
  shopping: 'sm',
  todos: 'md',
  dashboards: 'md',
  cameras: 'lg',
};

const WIDGET_META: Record<OverviewWidgetId, { de: string; en: string }> = {
  weather: { de: 'Wetter', en: 'Weather' },
  stats: { de: 'Schnellstatus', en: 'Quick Stats' },
  transit: { de: 'Nahverkehr (ÖPNV)', en: 'Public Transit' },
  rooms: { de: 'Smart Home & Räume', en: 'Smart Home & Rooms' },
  calendars: { de: 'Kalender & Termine', en: 'Calendars & Schedule' },
  timetables: { de: 'Stundenplan heute', en: 'Today’s Timetable' },
  meals: { de: 'Essensplan heute', en: 'Today’s Meals' },
  shopping: { de: 'Einkaufsliste', en: 'Shopping List' },
  todos: { de: 'Aufgaben', en: 'Tasks' },
  dashboards: { de: 'Dienste & Dashboards', en: 'Services & Dashboards' },
  cameras: { de: 'Kameras', en: 'Cameras' },
};

const LAYOUT_PRESETS: Record<
  'default' | 'compact' | 'family' | 'detail',
  { labelDe: string; labelEn: string; layout: ProfileOverviewLayout }
> = {
  default: {
    labelDe: 'Standard',
    labelEn: 'Default',
    layout: {
      order: [...ALL_WIDGET_IDS],
      hidden: [...DEFAULT_HIDDEN_WIDGETS],
      sizes: { ...DEFAULT_WIDGET_SIZES },
    },
  },
  compact: {
    labelDe: 'Kompakt',
    labelEn: 'Compact',
    layout: {
      order: ['weather', 'stats', 'transit', 'calendars', 'timetables', 'meals', 'shopping', 'todos', 'rooms', 'dashboards', 'cameras'],
      hidden: ['cameras'],
      sizes: {
        weather: 'sm',
        stats: 'sm',
        transit: 'sm',
        calendars: 'sm',
        timetables: 'sm',
        meals: 'sm',
        shopping: 'sm',
        todos: 'sm',
        rooms: 'md',
        dashboards: 'md',
        cameras: 'sm',
      },
    },
  },
  family: {
    labelDe: 'Familie',
    labelEn: 'Family',
    layout: {
      order: ['weather', 'calendars', 'timetables', 'meals', 'shopping', 'todos', 'transit', 'rooms', 'stats', 'dashboards', 'cameras'],
      hidden: ['stats', 'dashboards', 'cameras'],
      sizes: {
        weather: 'md',
        calendars: 'md',
        timetables: 'md',
        meals: 'md',
        shopping: 'sm',
        todos: 'sm',
        transit: 'sm',
        rooms: 'lg',
        stats: 'sm',
        dashboards: 'md',
        cameras: 'md',
      },
    },
  },
  detail: {
    labelDe: 'Fokus (Groß)',
    labelEn: 'Focus (Large)',
    layout: {
      order: ['weather', 'rooms', 'calendars', 'timetables', 'transit', 'todos', 'meals', 'shopping', 'dashboards', 'stats', 'cameras'],
      hidden: ['cameras'],
      sizes: {
        weather: 'lg',
        stats: 'lg',
        transit: 'lg',
        rooms: 'lg',
        calendars: 'lg',
        timetables: 'lg',
        meals: 'lg',
        shopping: 'lg',
        todos: 'lg',
        dashboards: 'lg',
        cameras: 'lg',
      },
    },
  },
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

function colSpanClass(size: WidgetSize): string {
  if (size === 'sm') return 'xl:col-span-4 lg:col-span-4 md:col-span-4 col-span-1';
  if (size === 'md') return 'xl:col-span-6 lg:col-span-6 md:col-span-6 col-span-1';
  return 'xl:col-span-12 lg:col-span-12 md:col-span-12 col-span-1';
}

const ROOM_SHORT_FORM_MAP: Record<string, string> = {
  flo: 'florian',
  maxi: 'max',
  kizi: 'kinderzimmer',
  kz: 'kinderzimmer',
  wozi: 'wohnzimmer',
  wz: 'wohnzimmer',
  sz: 'schlafzimmer',
  ez: 'esszimmer',
  az: 'arbeitszimmer',
  bad: 'badezimmer',
};

const TECHNICAL_ROOM_PATTERNS = [
  /^philips\s*hue$/i,
  /\bhue\s*bridge\b/i,
  /\bbridges?\b/i,
  /\bhubs?\b/i,
  /\btv\s*ambilight\b/i,
  /\bambilight\b/i,
  /^system$/i,
  /^system\s*(&|und)\s*bridges$/i,
  /^allgemein$/i,
  /^general$/i,
  /^unassigned$/i,
  /^nicht\s+zugewiesen$/i,
  /^home\s*assistant$/i,
  /^bosch(\s+smart\s+home)?$/i,
  /\bzigbee\b/i,
  /\bfritz(\.?box)?\b/i,
  /\brouter\b/i,
  /\bnetzwerk\b/i,
  /\bnetwork\b/i,
  /\bhomelab\b/i,
  /\bserver\b/i,
  /\bgateway\b/i,
  /\bcontroller\b/i,
];

export function isTechnicalSmartHomeRoom(rawName: string): boolean {
  const s = rawName.trim();
  if (!s) return true;
  return TECHNICAL_ROOM_PATTERNS.some((rx) => rx.test(s));
}

export function normalizeRoomMergeKey(rawName: string): string {
  const cleaned = rawName
    .trim()
    .toLowerCase()
    .replace(/[ä]/g, 'ae')
    .replace(/[ö]/g, 'oe')
    .replace(/[ü]/g, 'ue')
    .replace(/[ß]/g, 'ss')
    .replace(/[&+/\\_-]+/g, ' ')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  const tokens = cleaned
    .split(' ')
    .filter((tok) => tok && tok !== 'und' && tok !== 'and')
    .map((tok) => ROOM_SHORT_FORM_MAP[tok] ?? tok);
  return tokens.join(' ');
}

function pickPreferredRoomLabel(current: string, candidate: string, candidateIsAlias: boolean): string {
  if (candidateIsAlias) return candidate;
  const curHasAmp = current.includes('&');
  const candHasAmp = candidate.includes('&');
  if (candHasAmp && !curHasAmp) return candidate;
  if (curHasAmp && !candHasAmp) return current;
  return candidate.length > current.length ? candidate : current;
}

interface OverviewViewProps {
  snapshot: NetworkSnapshot;
  weather: WeatherForecastData | null;
  transitFeed?: TransitFeedSnapshot | null;
  hub?: HubData;
  todoLists: TodoList[];
  activeProfile?: FamilyProfile | null;
  /** True when the user switched to the household-wide "Alle" family view. */
  familyAllView?: boolean;
  /** IANA zone of the household (days, expiry); the device zone if missing. */
  timeZone?: string;
  /** A camera names this profile, so it may see the cameras widget without the camera permission. */
  cameraSelected?: boolean;
  /** Paired wall display without a profile (Familie): reads calendars, tasks, timetables and meals. */
  familyDisplay?: boolean;
  hiddenServiceIds: string[];
  visibleCalendarIds: string[];
  hiddenDashboardRooms?: string[];
  roomNameAliases?: Record<string, string>;
  overviewLayout?: ProfileOverviewLayout;
  isAdmin: boolean;
  onRefreshWeather: () => void;
  onToggleCalendarVisibility: (sourceId: string) => void;
  onUpdateOverviewLayout?: (next: ProfileOverviewLayout) => Promise<void>;
  onNavigate: (tab: NavTab) => void;
  onOpenSmartHomeDrill: (drill: SmartHomeDrillView) => void;
  onToggleRoomLights?: (rawRooms: string[], state: 'on' | 'off') => Promise<void> | void;
  onActivateScene: (sceneId: string, groupId?: string) => void;
  onOpenInApp?: (url: string, title: string) => void;
}

export function OverviewView({
  snapshot,
  weather,
  transitFeed,
  hub,
  todoLists,
  activeProfile,
  familyAllView = false,
  timeZone: timeZoneProp,
  cameraSelected = false,
  familyDisplay = false,
  hiddenServiceIds,
  visibleCalendarIds,
  hiddenDashboardRooms = [],
  roomNameAliases = {},
  overviewLayout,
  isAdmin,
  onRefreshWeather,
  onToggleCalendarVisibility,
  onUpdateOverviewLayout,
  onNavigate,
  onOpenSmartHomeDrill,
  onToggleRoomLights,
  onActivateScene,
  onOpenInApp,
}: OverviewViewProps) {
  const { t, locale, lang } = useI18n();
  const { drawer: layoutDrawer } = useLayoutConfig();
  const toolbarDrawer = useToolbarDrawer();
  const isCardTabs = Boolean(toolbarDrawer?.isCardTabs);
  const { stats, smartHome, hueScenes = [], services, calendarEvents, calendarSources, webUntisData = [] } = snapshot;

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null);
  const [customizeMode, setCustomizeMode] = useState(false);
  const [tabletTabId, setTabletTabId] = useState<OverviewWidgetId | null>(null);
  const [busyRoomKey, setBusyRoomKey] = useState<string | null>(null);
  const [sceneRoomFilter, setSceneRoomFilter] = useState<string>('all');
  const [showAllScenes, setShowAllScenes] = useState(false);

  const todayKey = toLocalDateKey(new Date());

  const orderedIds = useMemo<OverviewWidgetId[]>(() => {
    const defaultOrder = isCardTabs ? CARD_TABS_DEFAULT_ORDER : ALL_WIDGET_IDS;
    const base = overviewLayout?.order?.length ? overviewLayout.order : defaultOrder;
    const valid = base.filter((id): id is OverviewWidgetId => ALL_WIDGET_IDS.includes(id as OverviewWidgetId));
    for (const def of defaultOrder) {
      if (!valid.includes(def)) valid.push(def);
    }
    return valid;
  }, [overviewLayout?.order, isCardTabs]);

  const hiddenSet = useMemo(() => {
    // If user never saved any layout yet, start with clean defaults (meals/shopping/cameras opt-in)
    const hasCustomLayout =
      Boolean(overviewLayout?.order?.length) ||
      Boolean(overviewLayout?.hidden?.length) ||
      Boolean(overviewLayout?.sizes && Object.keys(overviewLayout.sizes).length > 0);
    const rawHidden = hasCustomLayout ? (overviewLayout?.hidden ?? []) : DEFAULT_HIDDEN_WIDGETS;
    return new Set(rawHidden.filter((id): id is OverviewWidgetId => ALL_WIDGET_IDS.includes(id as OverviewWidgetId)));
  }, [overviewLayout]);

  const sizesMap = useMemo<Record<OverviewWidgetId, WidgetSize>>(() => {
    const map = { ...DEFAULT_WIDGET_SIZES };
    if (overviewLayout?.sizes) {
      for (const id of ALL_WIDGET_IDS) {
        const s = overviewLayout.sizes[id];
        if (s === 'sm' || s === 'md' || s === 'lg') map[id] = s;
      }
    }
    return map;
  }, [overviewLayout?.sizes]);

  const effectiveModules = useMemo(
    () => resolveEffectiveProfileModules(activeProfile ?? null, Boolean(isAdmin), { cameraSelected, familyDisplay }),
    [activeProfile, isAdmin, cameraSelected, familyDisplay]
  );

  const canViewCameras = effectiveModules.visible.cameras;

  const isWidgetAllowed = (id: OverviewWidgetId): boolean => {
    const v = effectiveModules.visible;
    // In allen drei Shells (Card Board, Klassisch, Swiss Grid) lebt das Wetter kompakt in der Kopfzeile (+ WeatherOverlay).
    if (id === 'weather') return false;
    if (id === 'stats') return !effectiveModules.isGuest;
    if (id === 'transit') return v.transit;
    if (id === 'rooms') return v.smarthome;
    if (id === 'calendars') return v.calendars;
    if (id === 'timetables') return v.timetables;
    if (id === 'meals') return v.meals;
    if (id === 'shopping') return v.shopping;
    if (id === 'todos') return v.todos;
    if (id === 'dashboards') return v.services;
    if (id === 'cameras') return v.cameras;
    return false;
  };

  const allowedWidgetIds = useMemo(
    () => ALL_WIDGET_IDS.filter((id) => isWidgetAllowed(id)),
    [effectiveModules, isCardTabs]
  );

  const visibleOrderedIds = useMemo(
    () =>
      orderedIds.filter((id) => {
        if (!isWidgetAllowed(id)) return false;
        return !hiddenSet.has(id);
      }),
    [orderedIds, hiddenSet, effectiveModules, isCardTabs]
  );

  const saveLayout = (order: OverviewWidgetId[], hidden: OverviewWidgetId[], sizes: Record<string, WidgetSize>) => {
    void onUpdateOverviewLayout?.({ order, hidden, sizes });
  };

  const toggleWidgetVisibility = (id: OverviewWidgetId) => {
    const nextHidden = new Set(hiddenSet);
    if (nextHidden.has(id)) {
      nextHidden.delete(id);
    } else {
      if (orderedIds.length - nextHidden.size <= 1) return;
      nextHidden.add(id);
    }
    saveLayout(orderedIds, Array.from(nextHidden), sizesMap);
  };

  const setWidgetSize = (id: OverviewWidgetId, size: WidgetSize) => {
    saveLayout(orderedIds, Array.from(hiddenSet), { ...sizesMap, [id]: size });
  };

  const moveWidget = (id: OverviewWidgetId, dir: -1 | 1) => {
    const visibleIdx = visibleOrderedIds.indexOf(id);
    const targetVisibleIdx = visibleIdx + dir;
    if (visibleIdx < 0 || targetVisibleIdx < 0 || targetVisibleIdx >= visibleOrderedIds.length) return;
    const targetId = visibleOrderedIds[targetVisibleIdx];
    const next = [...orderedIds];
    const fromIdx = next.indexOf(id);
    const toIdx = next.indexOf(targetId);
    [next[fromIdx], next[toIdx]] = [next[toIdx], next[fromIdx]];
    saveLayout(next, Array.from(hiddenSet), sizesMap);
  };

  const reorderWidgets = (sourceId: OverviewWidgetId, targetId: OverviewWidgetId) => {
    if (sourceId === targetId) return;
    const from = orderedIds.indexOf(sourceId);
    const to = orderedIds.indexOf(targetId);
    if (from < 0 || to < 0) return;
    const next = [...orderedIds];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    saveLayout(next, Array.from(hiddenSet), sizesMap);
  };

  const {
    draggingId: draggingWidgetId,
    overId: overWidgetId,
    getHandleProps: getWidgetHandleProps,
    getItemProps: getWidgetItemProps,
  } = usePointerReorder<OverviewWidgetId>({
    enabled: customizeMode,
    onReorder: reorderWidgets,
    dataAttr: 'data-overview-widget-id',
  });

  // ── Data Derivations ───────────────────────────────────────────────────────
  const hiddenSvcSet = new Set(hiddenServiceIds);
  const visibleServices = services.filter((s) => !hiddenSvcSet.has(s.id));

  const nonUntisSources = calendarSources.filter(
    (s) => s.type !== 'webuntis' && s.enabled && s.visible !== false && !s.hidden
  );
  const enabledNonUntisIds = new Set(nonUntisSources.map((s) => s.id));
  const activeCalSet = visibleCalendarIds.length > 0 ? new Set(visibleCalendarIds) : null;
  // Open tasks with a day (the lists are already filtered by the server for module and profile), same switch as the calendar
  const zone = resolveTimeZone(timeZoneProp);
  const widgetTaskEvents = useMemo(() => {
    if (!loadShowCalendarTasks(activeProfile?.id ?? '')) return [];
    const today = dayKeyInZone(Date.now(), zone);
    const to = dayKeyInZone(Date.now() + 30 * 86_400_000, zone);
    return filterTaskEventsForProfile(
      buildTaskEvents(todoLists ?? [], today, to, today),
      familyAllView ? null : activeProfile?.id
    ).filter((ev) => !ev.meta?.task?.projected);
  }, [todoLists, activeProfile?.id, familyAllView, zone]);
  // Day block (all-day, tasks) on top, then the timed entries; over and finished entries are gone
  const upcomingEventsAll = sortCalendarEntries(
    hideFinishedAndExpired(
      calendarEvents
        .filter((ev) => {
          if (ev.sourceType === 'webuntis') return false;
          if (!enabledNonUntisIds.has(ev.sourceId)) return false;
          return !(activeCalSet && !activeCalSet.has(ev.sourceId));
        })
        .concat(widgetTaskEvents),
      Date.now(),
      zone,
      { upcomingOnly: true }
    ),
    zone
  );
  const enabledUntisIds = useMemo(
    () => new Set(calendarSources.filter((s) => s.type === 'webuntis' && s.enabled).map((s) => s.id)),
    [calendarSources]
  );

  const todayLessons = useMemo(() => {
    const assigned =
      !familyAllView && activeProfile && activeProfile.assignedTimetableIds.length > 0
        ? new Set(activeProfile.assignedTimetableIds)
        : null;
    const allUntis = calendarEvents.filter((ev) => {
      if (ev.sourceType !== 'webuntis') return false;
      if (!enabledUntisIds.has(ev.sourceId)) return false;
      if (assigned && !assigned.has(ev.sourceId)) return false;
      return true;
    });
    const forToday = allUntis.filter((ev) => toLocalDateKey(new Date(ev.start)) === todayKey);
    if (forToday.length > 0) return { isToday: true, items: forToday };
    return {
      isToday: false,
      items: allUntis.filter((ev) => new Date(ev.end).getTime() >= Date.now()).slice(0, 10),
    };
  }, [calendarEvents, enabledUntisIds, activeProfile, familyAllView, todayKey]);

  const openHomeworks = useMemo(() => {
    return webUntisData
      .filter((d) => enabledUntisIds.has(d.sourceId))
      .flatMap((d) => d.homeworks)
      .filter((hw) => !hw.completed && hw.dueDate >= todayKey)
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .slice(0, 4);
  }, [webUntisData, enabledUntisIds, todayKey]);

  const openTodos = useMemo(() => {
    const assignedTodoIds = familyAllView ? [] : (activeProfile?.assignedTodoListIds ?? []);
    const filteredLists =
      assignedTodoIds.length > 0 ? todoLists.filter((l) => assignedTodoIds.includes(l.id)) : todoLists;
    const listsToUse = filteredLists.length > 0 ? filteredLists : todoLists;
    return listsToUse.flatMap((list) =>
      list.items.filter((i) => !i.done).map((item) => ({ ...item, listName: list.name, listColor: list.color }))
    );
  }, [todoLists, activeProfile, familyAllView]);

  const todayMeal = useMemo(() => {
    const entry = hub?.mealCalendar?.[todayKey];
    if (entry && (entry.breakfast || entry.lunch || entry.dinner)) return entry;
    return null;
  }, [hub?.mealCalendar, todayKey]);

  const openShoppingItems = useMemo(
    () => (hub?.shoppingList ?? []).filter((i) => !i.checked),
    [hub?.shoppingList]
  );

  const { roomTiles, technicalSummary } = useMemo(() => {
    const hiddenSet = new Set(hiddenDashboardRooms.map((r) => r.trim().toLowerCase()).filter(Boolean));
    const aliasLookup = new Map<string, string>();
    for (const [rawKey, targetLabel] of Object.entries(roomNameAliases)) {
      const k = rawKey.trim().toLowerCase();
      const v = String(targetLabel ?? '').trim();
      if (k && v) aliasLookup.set(k, v);
    }

    const map = new Map<
      string,
      {
        mergeKey: string;
        room: string;
        hasAlias: boolean;
        drillRoom: string;
        rawRooms: Set<string>;
        lightRawRooms: Set<string>;
        total: number;
        active: number;
        lightCount: number;
        lightsOnCount: number;
        temp?: string;
      }
    >();
    let technicalCount = 0;
    const technicalRawRooms = new Set<string>();

    for (const e of smartHome) {
      const rawRoom = (e.room || '').trim();
      const rawLower = rawRoom.toLowerCase();
      if (rawLower && hiddenSet.has(rawLower)) continue;

      const explicitAlias = rawLower ? aliasLookup.get(rawLower) : undefined;
      const effectiveLabel = explicitAlias || rawRoom;

      if (!explicitAlias && isTechnicalSmartHomeRoom(effectiveLabel)) {
        technicalCount += 1;
        if (rawRoom) technicalRawRooms.add(rawRoom);
        continue;
      }

      const mergeKey = normalizeRoomMergeKey(effectiveLabel) || effectiveLabel.toLowerCase();
      if (!mergeKey) continue;
      if (hiddenSet.has(mergeKey)) continue;

      let entry = map.get(mergeKey);
      if (!entry) {
        entry = {
          mergeKey,
          room: effectiveLabel,
          hasAlias: Boolean(explicitAlias),
          drillRoom: rawRoom || effectiveLabel,
          rawRooms: new Set<string>(),
          lightRawRooms: new Set<string>(),
          total: 0,
          active: 0,
          lightCount: 0,
          lightsOnCount: 0,
        };
        map.set(mergeKey, entry);
      } else {
        if (!entry.hasAlias) {
          entry.room = pickPreferredRoomLabel(entry.room, effectiveLabel, Boolean(explicitAlias));
          if (explicitAlias) entry.hasAlias = true;
        }
      }

      if (rawRoom) entry.rawRooms.add(rawRoom);
      entry.total += 1;
      const isActive = e.state === 'on' || e.state === 'open' || e.state === 'heat';
      if (isActive) entry.active += 1;
      if (e.domain === 'light' && e.controllable) {
        entry.lightCount += 1;
        if (rawRoom) entry.lightRawRooms.add(rawRoom);
        if (e.state === 'on') entry.lightsOnCount += 1;
      }
      if (e.domain === 'climate' && typeof e.attributes.currentTemperature === 'number') {
        entry.temp = `${Math.round(e.attributes.currentTemperature * 10) / 10}°C`;
      } else if (e.unit === '°C' && e.numericValue !== undefined && !entry.temp) {
        entry.temp = `${Math.round(e.numericValue * 10) / 10}°C`;
      }
    }

    const tiles = Array.from(map.values())
      .map((entry) => ({
        mergeKey: entry.mergeKey,
        room: entry.room,
        drillRoom: entry.drillRoom,
        rawRooms: Array.from(entry.rawRooms),
        lightRawRooms: Array.from(entry.lightRawRooms),
        total: entry.total,
        active: entry.active,
        lightCount: entry.lightCount,
        lightsOnCount: entry.lightsOnCount,
        temp: entry.temp,
      }))
      .sort((a, b) => (b.active > 0 ? 1 : 0) - (a.active > 0 ? 1 : 0) || b.total - a.total || a.room.localeCompare(b.room));

    return {
      roomTiles: tiles,
      technicalSummary: {
        count: technicalCount,
        rooms: Array.from(technicalRawRooms),
      },
    };
  }, [smartHome, hiddenDashboardRooms, roomNameAliases]);

  const { dedupedScenes, sceneRooms } = useMemo(() => {
    const seen = new Set<string>();
    const roomsMap = new Map<string, string>();
    const list: Array<{
      id: string;
      name: string;
      groupId?: string;
      roomKey: string;
      roomLabel?: string;
    }> = [];

    const roomLabelByKey = new Map<string, string>();
    for (const rt of roomTiles) roomLabelByKey.set(rt.mergeKey, rt.room);

    for (const sc of hueScenes) {
      const rawRoom = (sc.room || '').trim();
      if (rawRoom && isTechnicalSmartHomeRoom(rawRoom)) continue;
      const roomKey = rawRoom ? normalizeRoomMergeKey(rawRoom) : '';
      const roomLabel = roomKey ? roomLabelByKey.get(roomKey) || rawRoom : undefined;
      const dedupeKey = `${roomKey}::${sc.name.trim().toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      if (roomKey && roomLabel) roomsMap.set(roomKey, roomLabel);
      list.push({
        id: sc.id,
        name: sc.name,
        groupId: sc.groupId,
        roomKey,
        roomLabel,
      });
    }

    return {
      dedupedScenes: list,
      sceneRooms: Array.from(roomsMap.entries())
        .map(([key, label]) => ({ key, label }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    };
  }, [hueScenes, roomTiles]);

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
    return Array.from(map.values())
      .filter((s) => s.count > 0)
      .sort((a, b) => b.count - a.count);
  }, [smartHome]);

  const copyUrl = (id: string, url: string) => {
    void navigator.clipboard?.writeText(url);
    setCopiedId(id);
    setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1400);
  };

  // ── Widget Edit Header (Drag, Reorder, S/M/L Size Switcher, Hide) ──────────
  const renderWidgetEditBar = (id: OverviewWidgetId, idx: number, size: WidgetSize) =>
    customizeMode ? (
      <div
        className="mb-1.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/50 bg-slate-900 px-2.5 py-1.5 text-[11px]"
      >
        <div
          {...getWidgetHandleProps(id)}
          role="button"
          tabIndex={0}
          title={lang === 'de' ? 'Ziehen zum Verschieben' : 'Drag to reorder'}
          className="inline-flex min-h-[44px] cursor-grab items-center gap-1.5 rounded-lg px-2 py-1 font-mono text-[11px] font-semibold tracking-wider text-amber-400 uppercase select-none active:cursor-grabbing"
        >
          <GripVertical className="h-4 w-4 shrink-0" />
          <span>{WIDGET_META[id][lang]}</span>
        </div>

        <div className="flex items-center gap-1.5">
          {/* S / M / L Size Switcher */}
          <div className="mr-1 flex overflow-hidden rounded-lg border border-slate-700 bg-slate-950 font-mono text-[11px]">
            {(
              [
                { s: 'sm' as const, label: 'S', titleDe: 'Klein (Einfach)', titleEn: 'Small (Simple)' },
                { s: 'md' as const, label: 'M', titleDe: 'Normal', titleEn: 'Medium (Normal)' },
                { s: 'lg' as const, label: 'L', titleDe: 'Groß (Details)', titleEn: 'Large (Details)' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.s}
                type="button"
                aria-pressed={size === opt.s}
                aria-label={`${WIDGET_META[id][lang]}: ${lang === 'de' ? opt.titleDe : opt.titleEn}`}
                data-widget-size-btn={`${id}-${opt.s}`}
                title={lang === 'de' ? opt.titleDe : opt.titleEn}
                onClick={() => setWidgetSize(id, opt.s)}
                className={`min-h-[44px] min-w-[44px] border-r border-slate-800 px-2.5 py-1 font-semibold transition last:border-r-0 ${
                  size === opt.s
                    ? 'bg-amber-400 text-slate-950'
                    : 'text-slate-400 hover:bg-slate-900 hover:text-slate-100'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={idx === 0}
            onClick={() => moveWidget(id, -1)}
            title={lang === 'de' ? 'Nach vorne' : 'Move earlier'}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-700 bg-slate-950 text-slate-300 transition hover:border-amber-400 hover:text-amber-400 active:scale-95 disabled:opacity-30"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={idx === visibleOrderedIds.length - 1}
            onClick={() => moveWidget(id, 1)}
            title={lang === 'de' ? 'Nach hinten' : 'Move later'}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-700 bg-slate-950 text-slate-300 transition hover:border-amber-400 hover:text-amber-400 active:scale-95 disabled:opacity-30"
          >
            <ArrowRight className="h-4 w-4" />
          </button>
          <button
            type="button"
            disabled={visibleOrderedIds.length <= 1}
            onClick={() => toggleWidgetVisibility(id)}
            title={lang === 'de' ? 'Widget entfernen' : 'Remove widget'}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-700 bg-slate-950 text-slate-400 transition hover:border-rose-500 hover:text-rose-400 active:scale-95 disabled:opacity-30"
          >
            <EyeOff className="h-4 w-4" />
          </button>
        </div>
      </div>
    ) : null;

  // Shared card container for Swiss vs Classic
  const renderCard = (
    title: string,
    icon: React.ReactNode,
    body: React.ReactNode,
    opts?: { subtitle?: string; action?: React.ReactNode; noPadding?: boolean }
  ) => (
    <SwissSection
      title={title}
      subtitle={opts?.subtitle}
      icon={icon}
      action={opts?.action}
      noPadding={opts?.noPadding}
      className="h-full"
    >
      {body}
    </SwissSection>
  );

  // ── Adaptive Widget Renderer (sm = Simple, md = Normal, lg = Detailed) ─────
  const renderWidget = (id: OverviewWidgetId, idx: number) => {
    const size = sizesMap[id] ?? DEFAULT_WIDGET_SIZES[id];
    const isDraggingThis = draggingWidgetId === id;
    const isOverThis = overWidgetId === id;
    const wrapClass = `${colSpanClass(size)} flex min-w-0 flex-col ${
      isDraggingThis
        ? 'opacity-65 scale-[0.99] ring-2 ring-amber-400/70 rounded-2xl'
        : isOverThis
          ? 'ring-2 ring-cyan-400/80 rounded-2xl'
          : ''
    }`;
    const dragProps = customizeMode ? getWidgetItemProps(id) : {};

    let content: React.ReactNode = null;

    // 1. WEATHER
    if (id === 'weather') {
      content = (
        <WeatherWidget
          rounded
          weather={weather}
          size={size}
          onRefresh={onRefreshWeather}
          onConfigure={isAdmin ? () => onNavigate('settings') : undefined}
        />
      );
    }

    // 2. QUICK STATS / TELEMETRY
    if (id === 'stats') {
      if (size === 'sm') {
        content = renderCard(
          lang === 'de' ? 'Schnellstatus' : 'Quick Stats',
          <Activity className="h-4 w-4" />,
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onNavigate('smarthome')}
              className="rounded-xl border border-slate-800 bg-slate-950 p-2.5 text-left hover:border-amber-400/50"
            >
              <div className="text-[10px] text-slate-500 uppercase">{t('hub.quickStats.lights')}</div>
              <div className="mt-0.5 font-mono text-lg font-semibold text-amber-400 tabular-nums">
                {stats.activeLights}
              </div>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('calendars')}
              className="rounded-xl border border-slate-800 bg-slate-950 p-2.5 text-left hover:border-cyan-400/50"
            >
              <div className="text-[10px] text-slate-500 uppercase">{t('hub.quickStats.events')}</div>
              <div className="mt-0.5 font-mono text-lg font-semibold text-slate-100 tabular-nums">
                {upcomingEventsAll.length}
              </div>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('services')}
              className="rounded-xl border border-slate-800 bg-slate-950 p-2.5 text-left hover:border-cyan-400/50"
            >
              <div className="text-[10px] text-slate-500 uppercase">{t('hub.quickStats.dashboards')}</div>
              <div className="mt-0.5 font-mono text-lg font-semibold text-slate-100 tabular-nums">
                {visibleServices.length}
              </div>
            </button>
            <button
              type="button"
              onClick={() => (isAdmin ? onNavigate('devices') : onNavigate('todos'))}
              className="rounded-xl border border-slate-800 bg-slate-950 p-2.5 text-left hover:border-emerald-400/50"
            >
              <div className="text-[10px] text-slate-500 uppercase">{t('hub.quickStats.devices')}</div>
              <div className="mt-0.5 font-mono text-lg font-semibold text-emerald-400 tabular-nums">
                {stats.onlineDevices}
              </div>
            </button>
          </div>
        );
      } else {
        content = (
          <div
            className={`grid h-full gap-px overflow-hidden rounded-2xl border border-slate-800 bg-slate-800 ${size === 'lg' ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-2'}`}
          >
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
              value={upcomingEventsAll.length}
              meta={`${nonUntisSources.length} ${t('nav.calendars')}`}
              accent="default"
              icon={<Calendar className="h-4 w-4 text-slate-400" />}
              onClick={() => onNavigate('calendars')}
            />
            <SwissMetricCell
              label={t('hub.quickStats.dashboards')}
              value={visibleServices.length}
              meta={`${visibleServices.filter((s) => s.status !== 'down').length} online`}
              accent="default"
              icon={<LayoutDashboard className="h-4 w-4 text-slate-400" />}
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
        );
      }
    }

    // 3. PUBLIC TRANSIT
    if (id === 'transit') {
      content = (
        <TransitAlertsCompactWidget
          rounded
          feed={transitFeed ?? null}
          size={size}
          onOpenFull={() => onNavigate('transit')}
          onOpenInApp={onOpenInApp}
        />
      );
    }

    // 4. SMART HOME & ROOMS
    if (id === 'rooms') {
      const maxRooms = size === 'sm' ? 4 : size === 'md' ? 8 : 20;
      const canControlLights = Boolean(
        onToggleRoomLights && (!activeProfile || activeProfile.permissions.canManageSmartHome)
      );
      const filteredScenes =
        sceneRoomFilter === 'all'
          ? dedupedScenes
          : dedupedScenes.filter((sc) => sc.roomKey === sceneRoomFilter);
      const visibleScenes = showAllScenes ? filteredScenes : filteredScenes.slice(0, 6);

      content = renderCard(
        t('hub.rooms.title'),
        <Home className="h-4 w-4" />,
        <div>
          {/* Active Household Integrations + Subtle "System & Bridges" Chip */}
          {size !== 'sm' && (systemTiles.length > 0 || technicalSummary.count > 0) && (
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-800/80 bg-slate-950/60 px-4 py-2.5 sm:px-5">
              {systemTiles.map((sys) => (
                <button
                  key={sys.source}
                  type="button"
                  onClick={() => onOpenSmartHomeDrill({ kind: 'system', source: sys.source })}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1 text-xs font-medium text-slate-300 transition-colors hover:border-amber-400/50 hover:text-slate-100"
                >
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  <span>{sys.label}</span>
                  <span className="font-mono text-[10px] text-slate-500 tabular-nums">{sys.count}</span>
                </button>
              ))}
              {technicalSummary.count > 0 && (
                <button
                  type="button"
                  onClick={() => onOpenSmartHomeDrill({ kind: 'overview' })}
                  title={technicalSummary.rooms.join(', ')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800/80 bg-slate-950 px-2.5 py-1 text-xs font-medium text-slate-400 transition-colors hover:border-slate-700 hover:text-slate-200"
                >
                  <Router className="h-3 w-3 text-slate-500" />
                  <span>{lang === 'de' ? 'System & Bridges' : 'System & Bridges'}</span>
                  <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                    {technicalSummary.count}
                  </span>
                </button>
              )}
            </div>
          )}

          {roomTiles.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500">{t('hub.rooms.empty')}</p>
          ) : (
            <div
              className={`grid gap-2.5 p-3.5 sm:p-4 ${
                size === 'sm'
                  ? 'grid-cols-2'
                  : size === 'md'
                    ? 'grid-cols-2 md:grid-cols-3'
                    : 'grid-cols-2 md:grid-cols-3 lg:grid-cols-4'
              }`}
            >
              {roomTiles.slice(0, maxRooms).map((tile) => {
                const isLit = tile.lightsOnCount > 0;
                const isBusy = busyRoomKey === tile.mergeKey;
                const deviceLabel =
                  lang === 'de'
                    ? tile.total === 1
                      ? '1 Gerät'
                      : `${tile.total} Geräte`
                    : tile.total === 1
                      ? '1 device'
                      : `${tile.total} devices`;

                return (
                  <div
                    key={tile.mergeKey}
                    className={`group flex items-center justify-between gap-2.5 rounded-xl border p-3.5 text-left transition ${
                      tile.active > 0
                        ? 'border-amber-500/35 bg-slate-950/90 hover:border-amber-400/55 hover:bg-slate-900/90'
                        : 'border-slate-800/90 bg-slate-900/70 hover:border-slate-700 hover:bg-slate-900'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onOpenSmartHomeDrill({ kind: 'room', room: tile.drillRoom })}
                      className="min-w-0 flex-1 space-y-2 text-left"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold text-slate-100">{tile.room}</span>
                        {tile.temp && (
                          <span className="shrink-0 font-mono text-[11px] font-medium text-cyan-400 tabular-nums">
                            {tile.temp}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] tabular-nums">
                        <span className="text-slate-400">{deviceLabel}</span>
                        <span
                          className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
                            tile.active > 0
                              ? 'border-amber-500/35 bg-amber-500/15 text-amber-300'
                              : 'border-slate-800 bg-slate-950/70 text-slate-400'
                          }`}
                        >
                          {tile.active > 0
                            ? `${tile.active} ${lang === 'de' ? 'AN' : 'ON'}`
                            : lang === 'de'
                              ? 'Alle aus'
                              : 'All off'}
                        </span>
                      </div>
                    </button>

                    {tile.lightCount > 0 && canControlLights && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          if (!onToggleRoomLights) return;
                          setBusyRoomKey(tile.mergeKey);
                          try {
                            await onToggleRoomLights(
                              tile.lightRawRooms.length > 0 ? tile.lightRawRooms : tile.rawRooms,
                              isLit ? 'off' : 'on'
                            );
                          } finally {
                            setBusyRoomKey(null);
                          }
                        }}
                        title={
                          isLit
                            ? lang === 'de'
                              ? `Licht in ${tile.room} ausschalten`
                              : `Turn off lights in ${tile.room}`
                            : lang === 'de'
                              ? `Licht in ${tile.room} einschalten`
                              : `Turn on lights in ${tile.room}`
                        }
                        aria-label={
                          isLit
                            ? lang === 'de'
                              ? `Licht in ${tile.room} ausschalten`
                              : `Turn off lights in ${tile.room}`
                            : lang === 'de'
                              ? `Licht in ${tile.room} einschalten`
                              : `Turn on lights in ${tile.room}`
                        }
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition disabled:opacity-50 ${
                          isLit
                            ? 'border-amber-400/50 bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
                            : 'border-slate-800 bg-slate-950/80 text-slate-500 hover:border-slate-700 hover:text-slate-200'
                        }`}
                      >
                        <Lightbulb className={`h-3.5 w-3.5 ${isLit ? 'fill-amber-400/35' : ''}`} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Compact, Deduplicated & Room-Filterable Scenes Bar */}
          {size === 'lg' && dedupedScenes.length > 0 && (
            <div className="space-y-2 border-t border-slate-800/80 bg-slate-950/60 px-4 py-3 sm:px-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  <Sparkles className="h-3 w-3 text-amber-400" /> {t('hub.scenes.title')}
                </span>
                {sceneRooms.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setSceneRoomFilter('all');
                        setShowAllScenes(false);
                      }}
                      className={`rounded-lg border px-2 py-0.5 text-[10px] font-medium transition ${
                        sceneRoomFilter === 'all'
                          ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                          : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {lang === 'de' ? 'Alle' : 'All'}
                    </button>
                    {sceneRooms.slice(0, 5).map((rm) => (
                      <button
                        key={rm.key}
                        type="button"
                        onClick={() => {
                          setSceneRoomFilter(rm.key);
                          setShowAllScenes(false);
                        }}
                        className={`rounded-lg border px-2 py-0.5 text-[10px] font-medium transition ${
                          sceneRoomFilter === rm.key
                            ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                            : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {rm.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {visibleScenes.map((sc) => (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => onActivateScene(sc.id, sc.groupId)}
                    className="rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:border-amber-400/60 hover:text-amber-200"
                  >
                    {sc.name}
                    {sceneRoomFilter === 'all' && sc.roomLabel ? (
                      <span className="ml-1 text-slate-500">· {sc.roomLabel}</span>
                    ) : null}
                  </button>
                ))}
                {filteredScenes.length > 6 && (
                  <button
                    type="button"
                    onClick={() => setShowAllScenes((v) => !v)}
                    className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] font-medium text-slate-400 transition-colors hover:border-slate-700 hover:text-slate-200"
                  >
                    {showAllScenes
                      ? lang === 'de'
                        ? 'Weniger'
                        : 'Less'
                      : `+${filteredScenes.length - 6} ${lang === 'de' ? 'mehr' : 'more'}`}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>,
        {
          subtitle: size === 'sm' ? undefined : t('hub.rooms.subtitle'),
          noPadding: true,
          action: (
            <button
              type="button"
              onClick={() => onOpenSmartHomeDrill({ kind: 'overview' })}
              className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-amber-400 hover:text-amber-300"
            >
              {t('nav.smarthome')} <ChevronRight className="h-3.5 w-3.5" />
            </button>
          ),
        }
      );
    }

    // 5. CALENDARS
    if (id === 'calendars') {
      const limit = size === 'sm' ? 3 : size === 'md' ? 6 : 10;
      const events = capKeepingAppointments(upcomingEventsAll, limit);
      content = renderCard(
        lang === 'de' ? 'Kalender & Termine' : 'Calendars & Schedule',
        <Calendar className="h-4 w-4" />,
        <div>
          {events.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500">
              {lang === 'de' ? 'Keine anstehenden Termine.' : 'No upcoming events.'}
            </p>
          ) : (
            <div
              className={
                size === 'lg'
                  ? 'grid grid-cols-1 gap-px bg-slate-800 md:grid-cols-2'
                  : 'divide-y divide-slate-800'
              }
            >
              {events.map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() => (ev.meta?.entryType === 'task' ? onNavigate('todos') : setSelectedEvent(ev))}
                  data-testid={ev.meta?.entryType === 'task' ? 'overview-task-entry' : undefined}
                  className="flex w-full items-center justify-between gap-3 bg-slate-900 px-5 py-3 text-left transition-colors focus-visible:-outline-offset-2 hover:bg-slate-950"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="h-6 w-0.5 shrink-0" style={{ backgroundColor: ev.color }} />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-slate-100">{ev.title}</div>
                      {size !== 'sm' && (
                        <div className="truncate text-[11px] text-slate-500">
                          {ev.sourceName}
                          {size === 'lg' && ev.location ? ` · ${ev.location}` : ''}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="shrink-0 text-right font-mono text-[11px] text-slate-400 tabular-nums">
                    <div>
                      {new Date(ev.start).toLocaleDateString(locale, {
                        weekday: 'short',
                        day: '2-digit',
                        month: '2-digit',
                      })}
                    </div>
                    {!ev.allDay && (
                      <div className="text-[10px] text-amber-400">
                        {new Date(ev.start).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
                      </div>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>,
        {
          noPadding: true,
          action: (
            <div className="flex items-center gap-2">
              {nonUntisSources.length > 0 && (
                <CalendarFilterDropdown
                  rounded
                  sources={nonUntisSources}
                  visibleCalendarIds={visibleCalendarIds}
                  onToggleCalendar={onToggleCalendarVisibility}
                />
              )}
              <button
                type="button"
                onClick={() => onNavigate('calendars')}
                className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-amber-400 hover:text-amber-300"
              >
                {t('nav.calendars')} <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          ),
        }
      );
    }

    // 6. WEBUNTIS TIMETABLE TODAY
    if (id === 'timetables') {
      const limit = size === 'sm' ? 3 : size === 'md' ? 6 : 12;
      const items = todayLessons.items.slice(0, limit);
      content = renderCard(
        todayLessons.isToday
          ? lang === 'de'
            ? 'Stundenplan heute'
            : 'Today’s Timetable'
          : lang === 'de'
            ? 'Nächste Schulstunden'
            : 'Upcoming Lessons',
        <GraduationCap className="h-4 w-4 text-amber-400" />,
        <div>
          {items.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500">
              {lang === 'de' ? 'Keine aktiven WebUntis-Schulstunden.' : 'No active WebUntis lessons.'}
            </p>
          ) : (
            <div
              className={
                size === 'lg'
                  ? 'grid grid-cols-1 gap-px bg-slate-800 md:grid-cols-2'
                  : 'divide-y divide-slate-800'
              }
            >
              {items.map((ev) => {
                const cancelled = ev.meta?.code === 'cancelled';
                const irregular = ev.meta?.code === 'irregular';
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => setSelectedEvent(ev)}
                    className="flex w-full items-center justify-between gap-3 bg-slate-900 px-4 py-2.5 text-left transition focus-visible:-outline-offset-2 hover:bg-slate-950"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="h-7 w-1 shrink-0 rounded-full" style={{ backgroundColor: ev.color }} />
                      <div className="min-w-0">
                        <div
                          className={`truncate text-xs font-semibold ${
                            cancelled ? 'text-rose-400 line-through' : 'text-slate-100'
                          }`}
                        >
                          {ev.meta?.subject || ev.title}
                        </div>
                        {size !== 'sm' && (
                          <div className="truncate text-[10px] text-slate-500">
                            {ev.sourceName}
                            {ev.meta?.room ? ` · R ${ev.meta.room}` : ''}
                            {size === 'lg' && ev.meta?.teacher ? ` · ${ev.meta.teacher}` : ''}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                      <span className={cancelled ? 'text-rose-400' : irregular ? 'text-amber-400' : 'text-slate-300'}>
                        {new Date(ev.start).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      {size === 'lg' && (cancelled || irregular) && (
                        <div className={`text-[10px] uppercase ${cancelled ? 'text-rose-400' : 'text-amber-400'}`}>
                          {cancelled ? (lang === 'de' ? 'Entfall' : 'Canc.') : lang === 'de' ? 'Änderung' : 'Sub'}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Extra details in lg: upcoming homeworks */}
          {size === 'lg' && openHomeworks.length > 0 && (
            <div className="border-t border-slate-800 bg-slate-950/60 px-5 py-3">
              <div className="mb-1.5 text-[10px] font-semibold tracking-wider text-amber-400 uppercase">
                {lang === 'de' ? 'Offene Hausaufgaben' : 'Open Homework'} ({openHomeworks.length})
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {openHomeworks.map((hw) => (
                  <div
                    key={hw.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="truncate text-slate-200">
                      <strong className="text-amber-300">{hw.subject}:</strong> {hw.text}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-slate-500">{hw.dueDate.slice(5)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>,
        {
          noPadding: true,
          action: (
            <button
              type="button"
              onClick={() => onNavigate('timetables')}
              className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-amber-400 hover:text-amber-300"
            >
              WebUntis <ChevronRight className="h-3.5 w-3.5" />
            </button>
          ),
        }
      );
    }

    // 7. TODAY'S MEAL PLAN
    if (id === 'meals') {
      const savedRecipes = hub?.savedRecipes ?? [];
      const resolveOverviewRecipe = (slot: 'breakfast' | 'lunch' | 'dinner', val?: string) => {
        const embedded = todayMeal?.recipes?.[slot];
        const title = (embedded?.title || val || '').trim();
        const bookMatch = title
          ? savedRecipes.find(
              (r) =>
                (embedded?.id && r.id === embedded.id) ||
                r.title.trim().toLowerCase() === title.toLowerCase()
            )
          : undefined;
        if (!embedded && !bookMatch) return null;
        return {
          ...bookMatch,
          ...embedded,
          imageUrl: embedded?.imageUrl || bookMatch?.imageUrl,
          prepTime: embedded?.prepTime || bookMatch?.prepTime,
          ingredients:
            embedded?.ingredients && embedded.ingredients.length > 0
              ? embedded.ingredients
              : (bookMatch?.ingredients ?? []),
        };
      };
      const mealEntries = todayMeal
        ? [
            {
              slot: 'breakfast' as const,
              label: lang === 'de' ? 'Morgens' : 'Morning',
              val: todayMeal.breakfast,
              dot: 'bg-amber-400',
              accent: 'text-amber-400',
            },
            {
              slot: 'lunch' as const,
              label: lang === 'de' ? 'Mittags' : 'Noon',
              val: todayMeal.lunch,
              dot: 'bg-cyan-400',
              accent: 'text-cyan-400',
            },
            {
              slot: 'dinner' as const,
              label: lang === 'de' ? 'Abends' : 'Evening',
              val: todayMeal.dinner,
              dot: 'bg-emerald-400',
              accent: 'text-emerald-400',
            },
          ]
        : [];
      const primaryMeal = mealEntries.find((m) => m.slot === 'dinner' && m.val) ?? mealEntries.find((m) => m.val);
      const primaryRecipe = primaryMeal ? resolveOverviewRecipe(primaryMeal.slot, primaryMeal.val) : null;

      content = renderCard(
        lang === 'de' ? 'Essensplan heute' : 'Today’s Meals',
        <UtensilsCrossed className="h-4 w-4 text-amber-400" />,
        !todayMeal ? (
          <p className="text-xs text-slate-500">
            {lang === 'de' ? 'Heute noch nichts im Wochenplan eingetragen.' : 'No meals planned for today.'}
          </p>
        ) : size === 'sm' ? (
          <div className="space-y-1.5">
            {primaryMeal && (
              <div className="flex items-center gap-2.5">
                <MealThumbnail
                  src={primaryRecipe?.imageUrl}
                  alt={primaryMeal.val}
                  size="md"
                  accentClass={primaryMeal.accent}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-[10px] tracking-wider text-slate-500 uppercase">{primaryMeal.label}</div>
                  <div className="truncate text-sm font-semibold text-slate-100">{primaryMeal.val}</div>
                </div>
              </div>
            )}
            {mealEntries.filter((m) => m.val && m.slot !== primaryMeal?.slot).length > 0 && (
              <div className="text-[11px] text-slate-400">
                {mealEntries
                  .filter((m) => m.val && m.slot !== primaryMeal?.slot)
                  .map((m) => `${m.label}: ${m.val}`)
                  .join(' · ')}
              </div>
            )}
          </div>
        ) : (
          <div className={`grid gap-2.5 ${size === 'lg' ? 'grid-cols-1 md:grid-cols-3' : 'grid-cols-1'}`}>
            {mealEntries.map((m) => {
              const rec = resolveOverviewRecipe(m.slot, m.val);
              return (
                <div
                  key={m.slot}
                  className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-950 p-3"
                >
                  {m.val?.trim() && (
                    <MealThumbnail
                      src={rec?.imageUrl}
                      alt={m.val}
                      size={size === 'lg' ? 'lg' : 'md'}
                      accentClass={m.accent}
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[10px] tracking-wider text-slate-500 uppercase">
                      <span className={`h-1.5 w-1.5 rounded-full ${m.dot}`} />
                      <span>{m.label}</span>
                    </div>
                    <div className={`mt-0.5 truncate text-xs font-semibold ${m.val ? 'text-slate-100' : 'text-slate-600'}`}>
                      {m.val || '—'}
                    </div>
                    {size === 'lg' && (rec?.prepTime || (rec?.ingredients.length ?? 0) > 0) && (
                      <div className="mt-1 flex items-center gap-2 font-mono text-[10px] text-slate-500">
                        {rec?.prepTime && (
                          <span className="inline-flex items-center gap-0.5">
                            <Clock className="h-2.5 w-2.5" /> {rec.prepTime}
                          </span>
                        )}
                        {rec && rec.ingredients.length > 0 && <span>{rec.ingredients.length} Zut.</span>}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ),
        {
          action: (
            <button
              type="button"
              onClick={() => onNavigate('meals')}
              className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-amber-400 hover:text-amber-300"
            >
              {lang === 'de' ? 'Wochenplan' : 'Meals'} <ChevronRight className="h-3.5 w-3.5" />
            </button>
          ),
        }
      );
    }

    // 8. SHOPPING LIST
    if (id === 'shopping') {
      const limit = size === 'sm' ? 4 : size === 'md' ? 8 : 14;
      const items = openShoppingItems.slice(0, limit);
      content = renderCard(
        openShoppingItems.length > 0
          ? lang === 'de'
            ? `Einkaufsliste (${openShoppingItems.length})`
            : `Shopping List (${openShoppingItems.length})`
          : lang === 'de'
            ? 'Einkaufsliste'
            : 'Shopping List',
        <ShoppingCart className="h-4 w-4 text-emerald-400" />,
        items.length === 0 ? (
          <p className="text-xs text-slate-500">
            {lang === 'de' ? 'Keine offenen Artikel auf der Einkaufsliste.' : 'No open items on shopping list.'}
          </p>
        ) : size === 'lg' ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {SHOPPING_CATEGORIES.map((cat) => {
              const catItems = items.filter((i) => i.category === cat.id);
              if (!catItems.length) return null;
              return (
                <div key={cat.id} className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                  <div className={`mb-1.5 text-[10px] font-semibold uppercase ${cat.accent}`}>
                    {cat.icon} {lang === 'de' ? cat.labelDe : cat.labelEn}
                  </div>
                  <div className="space-y-1">
                    {catItems.map((it) => (
                      <div key={it.id} className="flex items-center justify-between gap-2 text-xs text-slate-200">
                        <span className="truncate">{it.name}</span>
                        {it.quantity && <span className="font-mono text-[10px] text-slate-500">{it.quantity}</span>}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className={`grid gap-1.5 ${size === 'md' ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
            {items.map((it) => {
              const match = findCatalogMatch(it.name);
              return (
                <div
                  key={it.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs"
                >
                  <span className="flex min-w-0 items-center gap-1.5 truncate text-slate-200">
                    {match && <span>{match.icon}</span>}
                    <span className="truncate">{it.name}</span>
                  </span>
                  {it.quantity && (
                    <span className="shrink-0 font-mono text-[10px] text-slate-500">{it.quantity}</span>
                  )}
                </div>
              );
            })}
          </div>
        ),
        {
          action: (
            <button
              type="button"
              onClick={() => onNavigate('shopping')}
              className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-emerald-400 hover:text-emerald-300"
            >
              {t('nav.shopping')} <ChevronRight className="h-3.5 w-3.5" />
            </button>
          ),
        }
      );
    }

    // 9. TO-DO LISTS
    if (id === 'todos') {
      const limit = size === 'sm' ? 3 : size === 'md' ? 6 : 10;
      const items = openTodos.slice(0, limit);
      content = renderCard(
        t('nav.todos'),
        <CheckSquare className="h-4 w-4 text-emerald-400" />,
        items.length === 0 ? (
          <p className="p-6 text-center text-xs text-slate-500">
            {lang === 'de' ? 'Alle Aufgaben erledigt.' : 'All tasks done.'}
          </p>
        ) : (
          <div
            className={
              size === 'lg'
                ? 'grid grid-cols-1 gap-px bg-slate-800 md:grid-cols-2'
                : 'divide-y divide-slate-800'
            }
          >
            {items.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-3 bg-slate-900 px-5 py-2.5 transition-colors hover:bg-slate-950"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: item.listColor }} />
                  {item.origin?.kind === 'webuntis-homework' && (
                    <span className="shrink-0 rounded-md border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                      WebUntis{item.origin.subject ? ` · ${item.origin.subject}` : ''}
                    </span>
                  )}
                  <span className="truncate text-xs font-medium text-slate-200">{item.title}</span>
                </div>
                {size !== 'sm' && (
                  <div className="flex shrink-0 items-center gap-2">
                    {size === 'lg' && item.dueDate && (
                      <span className="font-mono text-[10px] text-amber-400">{item.dueDate}</span>
                    )}
                    <span className="font-mono text-[10px] text-slate-500 uppercase">{item.listName}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        ),
        {
          noPadding: true,
          action: (
            <button
              type="button"
              onClick={() => onNavigate('todos')}
              className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-amber-400 hover:text-amber-300"
            >
              {t('nav.todos')} <ChevronRight className="h-3.5 w-3.5" />
            </button>
          ),
        }
      );
    }

    // 10. SERVICES & DASHBOARDS
    if (id === 'dashboards') {
      const limit = size === 'sm' ? 4 : size === 'md' ? 6 : 16;
      const items = visibleServices.slice(0, limit);
      content = renderCard(
        t('hub.dashboards.title'),
        <LayoutDashboard className="h-4 w-4" />,
        items.length === 0 ? (
          <p className="p-6 text-center text-xs text-slate-500">{t('hub.dashboards.empty')}</p>
        ) : (
          <div
            className={`grid gap-px bg-slate-800 ${
              size === 'sm'
                ? 'grid-cols-1'
                : size === 'md'
                  ? 'grid-cols-1 sm:grid-cols-2'
                  : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
            }`}
          >
            {items.map((svc) => (
              <div
                key={svc.id}
                className="flex flex-col justify-between gap-2.5 bg-slate-900 p-3.5 transition-colors hover:bg-slate-950"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        svc.status === 'down' ? 'bg-rose-500' : 'bg-emerald-400'
                      }`}
                    />
                    <span className="truncate text-xs font-semibold text-slate-100">{svc.name}</span>
                  </div>
                  {size !== 'sm' && <SwissBadge tone="neutral">{svc.kind.toUpperCase()}</SwissBadge>}
                </div>

                {size === 'lg' && (
                  <div className="truncate font-mono text-[10px] text-slate-500">{svc.url}</div>
                )}

                <div className="flex items-center gap-1.5">
                  {onOpenInApp ? (
                    <button
                      type="button"
                      onClick={() => onOpenInApp(svc.url, svc.name)}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:border-amber-400 hover:text-amber-400"
                    >
                      {t('action.open')} <ExternalLink className="h-3 w-3" />
                    </button>
                  ) : (
                    <a
                      href={svc.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:border-amber-400 hover:text-amber-400"
                    >
                      {t('action.open')} <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  {size === 'lg' && (
                    <button
                      type="button"
                      onClick={() => copyUrl(svc.id, svc.url)}
                      className="rounded-lg border border-slate-800 bg-slate-950 p-1 text-slate-400 hover:border-slate-600 hover:text-slate-100"
                      title={lang === 'de' ? 'URL kopieren' : 'Copy URL'}
                    >
                      {copiedId === svc.id ? (
                        <Check className="h-3 w-3 text-emerald-400" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        ),
        {
          noPadding: true,
          action: (
            <button
              type="button"
              onClick={() => onNavigate('services')}
              className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-amber-400 hover:text-amber-300"
            >
              {t('nav.services')} <ChevronRight className="h-3.5 w-3.5" />
            </button>
          ),
        }
      );
    }

    // 11. CAMERAS (Strict Default-Deny: completely omitted from DOM when unauthorized)
    if (id === 'cameras') {
      if (!canViewCameras) return null;
      content = renderCard(
        lang === 'de' ? 'Kameras' : 'Cameras',
        <Video className="h-4 w-4 text-cyan-400" />,
        <CamerasView
          compact
          isAdmin={isAdmin}
          activeProfile={activeProfile ?? null}
          onOpenAdminSettings={isAdmin ? () => onNavigate('settings') : undefined}
        />
      );
    }

    if (!content) return null;

    return (
      <div
        key={id}
        data-widget-id={id}
        data-widget-size={size}
        {...dragProps}
        className={`${wrapClass} ${customizeMode ? 'transition-all' : ''}`}
      >
        {renderWidgetEditBar(id, idx, size)}
        <div className="flex-1">{content}</div>
      </div>
    );
  };

  const layoutPresetsBlock = (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 inline-flex items-center gap-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            <LayoutGrid className="h-3.5 w-3.5 text-amber-400" />
            {lang === 'de' ? 'Layout-Vorlagen:' : 'Layout Presets:'}
          </span>
          {(Object.entries(LAYOUT_PRESETS) as Array<[keyof typeof LAYOUT_PRESETS, (typeof LAYOUT_PRESETS)['default']]>).map(
            ([key, preset]) => (
              <button
                key={key}
                type="button"
                onClick={() => void onUpdateOverviewLayout?.(preset.layout)}
                className="min-h-[44px] rounded-lg border border-slate-700 bg-slate-950 px-3 py-1 text-xs font-medium text-slate-200 transition hover:border-amber-400 hover:text-amber-300"
              >
                {lang === 'de' ? preset.labelDe : preset.labelEn}
              </button>
            )
          )}
        </div>

        <button
          type="button"
          onClick={() => void onUpdateOverviewLayout?.(LAYOUT_PRESETS.default.layout)}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950 px-3 py-1 text-xs text-slate-400 hover:border-slate-600 hover:text-slate-100"
        >
          <RotateCcw className="h-3.5 w-3.5" /> {lang === 'de' ? 'Zurücksetzen' : 'Reset'}
        </button>
      </div>

      <div className="space-y-2 border-t border-slate-800 pt-3">
        <div className="text-[11px] text-slate-400">
          {lang === 'de'
            ? 'Widgets ein-/ausblenden (Wetter befindet sich in Card Tabs in der Kopfzeile):'
            : 'Show / hide widgets (weather lives in the Card Tabs header):'}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {allowedWidgetIds.map((id) => {
            const visible = !hiddenSet.has(id);
            const sz = sizesMap[id] ?? DEFAULT_WIDGET_SIZES[id];
            return (
              <button
                key={id}
                type="button"
                onClick={() => toggleWidgetVisibility(id)}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-medium transition-colors ${
                  visible
                    ? 'border-amber-400/50 bg-amber-400/10 text-amber-300'
                    : 'border-slate-800 bg-slate-950 text-slate-500 hover:border-slate-700 hover:text-slate-300'
                }`}
              >
                {visible ? <Eye className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                <span>{WIDGET_META[id][lang]}</span>
                {visible && (
                  <span className="rounded-md bg-slate-950 px-1 font-mono text-[9px] text-slate-400 uppercase">
                    {sz}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-5">
      {/* In card-tabs wandern Layout-Anpassung, Widget-Filter & Admin-Netzwerkstatus in das Rechts-Drawer ("View First"). */}
      {isCardTabs && (
        <ToolbarDrawerPortal
          title={lang === 'de' ? 'Startseite & Widgets' : 'Home & Widgets'}
          badgeCount={0}
        >
          {!effectiveModules.isGuest && (
            <>
              <div className="oh-toolbar-drawer-section">
                <div className="oh-toolbar-drawer-label">
                  {lang === 'de' ? 'Ansicht anpassen' : 'Customize View'}
                </div>
                <button
                  type="button"
                  data-testid="drawer-overview-customize"
                  onClick={() => {
                    setCustomizeMode((v) => !v);
                    toolbarDrawer?.close();
                  }}
                  className="oh-shell-touch inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3.5 text-xs font-semibold text-slate-100 transition hover:border-amber-400"
                >
                  <SlidersHorizontal className="h-4 w-4" />
                  <span>
                    {customizeMode
                      ? lang === 'de'
                        ? 'Layout-Bearbeitung beenden'
                        : 'Finish Layout Editing'
                      : lang === 'de'
                        ? 'Reihenfolge & Größen bearbeiten'
                        : 'Edit Order & Sizes'}
                  </span>
                </button>
              </div>
              <div className="oh-toolbar-drawer-section">{layoutPresetsBlock}</div>
            </>
          )}
          {isAdmin && (
            <div className="oh-toolbar-drawer-section">
              <div className="oh-toolbar-drawer-label">
                {lang === 'de' ? 'Netzwerk & Geräte' : 'Network & Devices'}
              </div>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                  <Router className="h-3.5 w-3.5 text-amber-400" />
                  {stats.onlineDevices}/{stats.totalDevices} · {stats.avgLatencyMs} ms
                </span>
                <button
                  type="button"
                  onClick={() => {
                    toolbarDrawer?.close();
                    onNavigate('devices');
                  }}
                  className="min-h-[44px] rounded-lg px-2.5 font-mono text-xs font-medium text-amber-400 hover:underline"
                >
                  {t('nav.devices')} →
                </button>
              </div>
            </div>
          )}
        </ToolbarDrawerPortal>
      )}

      {/* Top Customize Toolbar (Standard-Shells & Auto; in card-tabs nur während aktiver Layout-Bearbeitung) */}
      {(!isCardTabs || customizeMode) && (
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
          <span className="text-[11px] font-medium tracking-wider uppercase">
            {familyAllView
              ? lang === 'de'
                ? 'Dashboard · Alle (Familie)'
                : 'Dashboard · All (Family)'
              : activeProfile
                ? `${lang === 'de' ? 'Dashboard' : 'Dashboard'} · ${activeProfile.displayName || activeProfile.name}`
                : isAdmin
                  ? lang === 'de'
                    ? 'Dashboard · Verwaltung'
                    : 'Dashboard · Administration'
                  : lang === 'de'
                    ? 'Familie · Lesende Ansicht'
                    : 'Family · Read-only view'}
          </span>
          <span className="font-mono text-[10px] text-slate-600 tabular-nums">
            · {visibleOrderedIds.length}/{allowedWidgetIds.length} {lang === 'de' ? 'Widgets' : 'widgets'}
          </span>
        </div>

        {!effectiveModules.isGuest && (
          <button
            type="button"
            onClick={() => setCustomizeMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
              customizeMode
                ? 'border-amber-400 bg-amber-400/15 text-amber-400'
                : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700 hover:text-slate-100'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>
              {customizeMode
                ? lang === 'de'
                  ? 'Layout fertig'
                  : 'Done'
                : lang === 'de'
                  ? 'Layout & Widgets anpassen'
                  : 'Customize Layout & Widgets'}
            </span>
          </button>
        )}
      </div>
      )}

      {/* Expanded Layout Editor: Presets + Add/Remove Widget Catalog */}
      {customizeMode && !effectiveModules.isGuest && (
        <div
          className="space-y-4 rounded-2xl border border-amber-400/40 bg-slate-900 p-4"
        >
          {/* Presets Row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 inline-flex items-center gap-1 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                <LayoutGrid className="h-3.5 w-3.5 text-amber-400" />
                {lang === 'de' ? 'Layout-Vorlagen:' : 'Layout Presets:'}
              </span>
              {(Object.entries(LAYOUT_PRESETS) as Array<[keyof typeof LAYOUT_PRESETS, (typeof LAYOUT_PRESETS)['default']]>).map(
                ([key, preset]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => void onUpdateOverviewLayout?.(preset.layout)}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-amber-400 hover:text-amber-300"
                  >
                    {lang === 'de' ? preset.labelDe : preset.labelEn}
                  </button>
                )
              )}
            </div>

            <button
              type="button"
              onClick={() => void onUpdateOverviewLayout?.(LAYOUT_PRESETS.default.layout)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-400 hover:border-slate-600 hover:text-slate-100"
            >
              <RotateCcw className="h-3 w-3" /> {lang === 'de' ? 'Zurücksetzen' : 'Reset'}
            </button>
          </div>

          {/* Add / Remove Widgets */}
          <div className="space-y-2 border-t border-slate-800 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
              <span className="font-medium text-slate-200">
                {lang === 'de'
                  ? 'Widgets hinzufügen / entfernen · Unten per Drag & Drop sortieren & Größe wählen (S = Einfach, M = Normal, L = Details):'
                  : 'Add / remove widgets · Reorder via drag & drop and pick size (S = Simple, M = Normal, L = Detailed):'}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {allowedWidgetIds.map((id) => {
                const visible = !hiddenSet.has(id);
                const sz = sizesMap[id] ?? DEFAULT_WIDGET_SIZES[id];
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => toggleWidgetVisibility(id)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                      visible
                        ? 'border-amber-400/50 bg-amber-400/10 text-amber-300'
                        : 'border-slate-800 bg-slate-950 text-slate-500 hover:border-slate-700 hover:text-slate-300'
                    }`}
                  >
                    {visible ? <Eye className="h-3 w-3" /> : <Plus className="h-3 w-3" />}
                    <span>{WIDGET_META[id][lang]}</span>
                    {visible && (
                      <span className="rounded-md bg-slate-950 px-1 font-mono text-[9px] text-slate-400 uppercase">
                        {sz}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Tablet Segment Tab Bar (nur außerhalb card-tabs; card-tabs nutzt PagedGrid/Drawer) */}
      {!isCardTabs && !customizeMode && visibleOrderedIds.length > 1 && (
        <div
          role="tablist"
          aria-label={lang === 'de' ? 'Dashboard-Bereiche' : 'Dashboard Sections'}
          className="oh-tab-strip np-card hidden rounded-2xl p-1.5 md:flex min-[75rem]:hidden"
        >
          {visibleOrderedIds.map((id) => {
            const activeTab = (tabletTabId && visibleOrderedIds.includes(tabletTabId)
              ? tabletTabId
              : visibleOrderedIds[0]) === id;
            return (
              <button
                key={id}
                role="tab"
                aria-selected={activeTab}
                type="button"
                onClick={() => setTabletTabId(id)}
                className={`inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition ${
                  activeTab
                    ? 'bg-slate-800 text-white shadow-xs ring-1 ring-cyan-500/40'
                    : 'text-slate-400 hover:bg-slate-900/60 hover:text-slate-200'
                }`}
              >
                <span>{WIDGET_META[id][lang]}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
        {visibleOrderedIds.map((id, idx) => {
          const activeTabletId =
            tabletTabId && visibleOrderedIds.includes(tabletTabId)
              ? tabletTabId
              : visibleOrderedIds[0];
          const hiddenOnTablet = !isCardTabs && !customizeMode && id !== activeTabletId;
          return (
            <div
              key={id}
              className={
                hiddenOnTablet
                  ? 'contents md:hidden min-[75rem]:contents'
                  : !isCardTabs && !customizeMode
                    ? 'contents md:col-span-12 md:block min-[75rem]:contents'
                    : 'contents'
              }
            >
              {renderWidget(id, idx)}
            </div>
          );
        })}
      </div>

      {/* Admin Network Bar (in card-tabs im Rechts-Drawer) */}
      {isAdmin && !isCardTabs && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900 px-5 py-3 text-xs text-slate-400"
        >
          <span className="inline-flex items-center gap-2 font-mono text-[11px] tabular-nums">
            <Router className="h-3.5 w-3.5 text-amber-400" />
            <span>
              {stats.onlineDevices}/{stats.totalDevices} {t('sh.devicesCount')} · {stats.avgLatencyMs} ms
              {stats.untrustedDevices > 0
                ? ` · ${stats.untrustedDevices} ${lang === 'de' ? 'neue Geräte' : 'new devices'}`
                : ''}
            </span>
          </span>
          <button
            type="button"
            onClick={() => onNavigate('devices')}
            className="font-mono text-[11px] font-medium text-amber-400 transition-colors hover:text-amber-300"
          >
            {t('nav.devices')} →
          </button>
        </div>
      )}

      {selectedEvent && <EventDetailModal event={selectedEvent} onClose={() => setSelectedEvent(null)} />}
    </div>
  );
}
