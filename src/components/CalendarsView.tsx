import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  ArrowLeft,
  Calendar as CalendarIcon,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Columns3,
  GraduationCap,
  Layers,
  LayoutGrid,
  ListTodo,
  CheckSquare,
  MapPin,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Users,
  X,
} from 'lucide-react';
import type { CalendarEvent, CalendarSource, FamilyProfile, TodoList } from '@shared/types';
import { resolveProfileCalendarView } from '@shared/profilePermissions';
import {
  completeTodoItemApi,
  setTaskOccurrenceApi,
  createCalendarEventApi,
  deleteCalendarEventApi,
  createGoogleCalendarSourceApi,
  fetchWritableCalendarsApi,
  type WritableCalendar,
} from '../api';
import {
  type CalendarLayoutMode,
  addDays,
  addMonths,
  atLocalNoon,
  formatDuration,
  formatRelativeAge,
  formatRelativeCountdown,
  formatTimeShort,
  getIsoWeekNumber,
  getMonthGridDays,
  getWeekDays,
  matchesCalendarSearch,
  startOfIsoWeek,
  toLocalDateKey,
} from './calendar/calendarUtils';
import { MiniMonthCalendar } from './calendar/MiniMonthCalendar';
import { TimeGridView } from './calendar/TimeGridView';
import { MonthGridView } from './calendar/MonthGridView';
import { CardBoardWeekGrid } from './calendar/CardBoardWeekGrid';
import { ProfileColumnsView } from './calendar/ProfileColumnsView';
import { EventDetailModal } from './calendar/EventDetailModal';
import { calendarDisplayName, calendarListLabels } from '@shared/calendarDisplayName';
import { Dialog } from './ui/Dialog';
import { useI18n } from '../i18n';
import { ToolbarDrawerPortal, useContextualFab, useToolbarDrawer } from '../context/ToolbarDrawerContext';
import { useLayoutConfig } from '../context/LayoutConfigContext';
import { placePopover } from '../popoverPlacement';
import {
  buildTaskEvents,
  filterTaskEventsForProfile,
  loadShowCalendarTasks,
  saveShowCalendarTasks,
} from '../calendarTasks';
import { hideFinishedAndExpired, sortCalendarEntries } from '../calendarOrder';
import { resolveTimeZone } from '@shared/timeZone';
import { CalendarTaskDialog } from './calendar/CalendarTaskDialog';
import { CalendarTaskActionsContext, type CalendarTaskActions } from './calendar/CalendarTaskActions';
import { TaskMarker, taskEntryClass } from './calendar/TaskMarker';

interface CalendarsViewProps {
  events: CalendarEvent[];
  sources: CalendarSource[];
  profiles?: FamilyProfile[];
  activeProfile?: FamilyProfile | null;
  canManageCalendars?: boolean;
  visibleCalendarIds?: string[];
  onToggleCalendarVisibility?: (sourceId: string) => void;
  onSyncCalendars: () => Promise<void>;
  onProfilesChanged?: (profiles: FamilyProfile[]) => void;
  todoLists?: TodoList[];
  /** The view "All": every allowed task; otherwise only the tasks of the active profile. */
  familyAllView?: boolean;
  /** IANA zone of the household (days, expiry); the device zone if missing. */
  timeZone?: string;
  isAdmin?: boolean;
  onTodoListsChanged?: (next: TodoList[]) => void;
  onOpenTask?: (listId: string, itemId: string) => void;
}

const VIEW_MODES: Array<{ id: CalendarLayoutMode; label: string; icon: typeof Columns3 }> = [
  { id: 'month', label: 'Month', icon: LayoutGrid },
  { id: 'week', label: 'Week', icon: Columns3 },
  { id: 'five_day', label: '5 Days', icon: CalendarDays },
  { id: 'profiles', label: 'Profiles', icon: Users },
  { id: 'day', label: 'Day', icon: CalendarIcon },
  { id: 'agenda', label: 'Agenda', icon: ListTodo },
];

const CARD_BOARD_DROPDOWN_MODES: CalendarLayoutMode[] = ['month', 'week', 'five_day', 'profiles', 'day'];

export function CalendarsView({
  events,
  sources: rawSources,
  profiles = [],
  activeProfile,
  canManageCalendars = false,
  visibleCalendarIds,
  onToggleCalendarVisibility,
  onSyncCalendars,
  onProfilesChanged,
  todoLists = [],
  familyAllView = false,
  timeZone: timeZoneProp,
  isAdmin = false,
  onTodoListsChanged,
  onOpenTask,
}: CalendarsViewProps) {
  const { lang } = useI18n();
  const { drawer: layoutDrawer } = useLayoutConfig();
  const toolbarDrawer = useToolbarDrawer();
  const isCardTabs = Boolean(toolbarDrawer?.isCardTabs);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [viewMenuPos, setViewMenuPos] = useState<{ left: number; top: number } | null>(null);
  const viewTriggerRef = useRef<HTMLButtonElement>(null);
  const viewPanelRef = useRef<HTMLDivElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchPos, setSearchPos] = useState<{ left: number; top: number } | null>(null);
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const searchPanelRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [gcalFormOpen, setGcalFormOpen] = useState(false);
  const [gcalName, setGcalName] = useState('');
  const [gcalIdOrUrl, setGcalIdOrUrl] = useState('');
  const [gcalColor, setGcalColor] = useState('#06b6d4');
  const [gcalAssignIds, setGcalAssignIds] = useState<string[]>([]);
  const [gcalSaving, setGcalSaving] = useState(false);
  const [gcalError, setGcalError] = useState('');
  const sources = useMemo(
    () => rawSources.filter((s) => s.enabled && s.visible !== false && !s.hidden),
    [rawSources]
  );
  const enabledSourceIdSet = useMemo(() => new Set(sources.map((s) => s.id)), [sources]);
  // Calendar names that are e-mail addresses never show; lists need a label all the same
  const sourceLabels = useMemo(() => calendarListLabels(rawSources, profiles), [rawSources, profiles]);
  const [layout, setLayout] = useState<CalendarLayoutMode>(() => resolveProfileCalendarView(activeProfile));
  const lastProfileLayoutKeyRef = useRef<string>(
    `${activeProfile?.id ?? ''}:${activeProfile?.userPreferences?.defaultCalendarView ?? ''}`
  );
  useEffect(() => {
    const nextKey = `${activeProfile?.id ?? ''}:${activeProfile?.userPreferences?.defaultCalendarView ?? ''}`;
    if (nextKey === lastProfileLayoutKeyRef.current) return;
    lastProfileLayoutKeyRef.current = nextKey;
    setLayout(resolveProfileCalendarView(activeProfile));
  }, [activeProfile?.id, activeProfile?.userPreferences?.defaultCalendarView]);
  const [anchorDate, setAnchorDate] = useState<Date>(() => atLocalNoon(new Date()));
  const [selectedInstanceId, setSelectedInstanceId] = useState<string>('ALL');
  const [hiddenSourceIds, setHiddenSourceIds] = useState<Set<string>>(() => new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [inspectedEvent, setInspectedEvent] = useState<CalendarEvent | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const taskPrefProfileId = activeProfile?.id ?? '';
  const [showTasks, setShowTasks] = useState(() => loadShowCalendarTasks(taskPrefProfileId));
  useEffect(() => setShowTasks(loadShowCalendarTasks(taskPrefProfileId)), [taskPrefProfileId]);

  // New Google Calendar Event Modal state
  // Only calendars the server lets this session write to (family calendar: admin/parent, own calendar: its owner);
  // read-only, holiday and other people's calendars never show up, so no misleading error can happen
  const [writableGoogleSources, setWritableGoogleSources] = useState<WritableCalendar[]>([]);
  const sourcesKey = sources.map((s) => `${s.id}:${s.enabled ? 1 : 0}`).join('|');
  useEffect(() => {
    let alive = true;
    void fetchWritableCalendarsApi().then((list) => alive && setWritableGoogleSources(list));
    return () => {
      alive = false;
    };
  }, [activeProfile?.id, isAdmin, sourcesKey]);
  const [newEventOpen, setNewEventOpen] = useState(false);
  const [evSourceId, setEvSourceId] = useState('');
  const [evTitle, setEvTitle] = useState('');
  const [evAllDay, setEvAllDay] = useState(false);
  const [evStartDate, setEvStartDate] = useState('');
  const [evStartTime, setEvStartTime] = useState('09:00');
  const [evEndDate, setEvEndDate] = useState('');
  const [evEndTime, setEvEndTime] = useState('10:00');
  const [evLocation, setEvLocation] = useState('');
  const [evDescription, setEvDescription] = useState('');
  const [evSaving, setEvSaving] = useState(false);
  const [evError, setEvError] = useState('');

  const openNewEventModal = (presetDate?: Date) => {
    const base = presetDate ? new Date(presetDate) : new Date();
    const nextHour = new Date(base);
    if (presetDate) {
      nextHour.setHours(10, 0, 0, 0);
    } else {
      nextHour.setMinutes(0, 0, 0);
      nextHour.setHours(nextHour.getHours() + 1);
    }
    const endHour = new Date(nextHour.getTime() + 60 * 60 * 1000);
    const pad = (n: number) => String(n).padStart(2, '0');
    const defaultSource =
      writableGoogleSources.find((s) => s.id === selectedInstanceId)?.id ??
      writableGoogleSources[0]?.id ??
      '';
    setEvSourceId(defaultSource);
    setEvTitle('');
    setEvAllDay(false);
    setEvStartDate(toLocalDateKey(nextHour));
    setEvStartTime(`${pad(nextHour.getHours())}:${pad(nextHour.getMinutes())}`);
    setEvEndDate(toLocalDateKey(endHour));
    setEvEndTime(`${pad(endHour.getHours())}:${pad(endHour.getMinutes())}`);
    setEvLocation('');
    setEvDescription('');
    setEvError('');
    setNewEventOpen(true);
  };

  useLayoutEffect(() => {
    if (!viewMenuOpen) return;
    const trigger = viewTriggerRef.current;
    const panel = viewPanelRef.current;
    if (!trigger || !panel) return;
    const a = trigger.getBoundingClientRect();
    setViewMenuPos(
      placePopover(
        { left: a.left, right: a.right, top: a.top, bottom: a.bottom },
        { width: panel.offsetWidth, height: panel.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight }
      )
    );
  }, [viewMenuOpen]);

  useEffect(() => {
    if (!viewMenuOpen) {
      setViewMenuPos(null);
      return;
    }
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (viewTriggerRef.current?.contains(target) || viewPanelRef.current?.contains(target)) return;
      setViewMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setViewMenuOpen(false);
        viewTriggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [viewMenuOpen]);

  useLayoutEffect(() => {
    if (!searchOpen) return;
    const trigger = searchTriggerRef.current;
    const panel = searchPanelRef.current;
    if (!trigger || !panel) return;
    const a = trigger.getBoundingClientRect();
    setSearchPos(
      placePopover(
        { left: a.left, right: a.right, top: a.top, bottom: a.bottom },
        { width: panel.offsetWidth, height: panel.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight }
      )
    );
  }, [searchOpen, searchQuery]);

  useEffect(() => {
    if (!searchOpen) {
      setSearchPos(null);
      return;
    }
    const raf = window.requestAnimationFrame(() => searchInputRef.current?.focus());
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (searchTriggerRef.current?.contains(target) || searchPanelRef.current?.contains(target)) return;
      setSearchOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setSearchOpen(false);
        searchTriggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [searchOpen]);

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = evTitle.trim();
    if (!evSourceId) {
      setEvError(lang === 'de' ? 'Bitte einen Google-Kalender auswählen.' : 'Please select a Google Calendar.');
      return;
    }
    if (!title) {
      setEvError(lang === 'de' ? 'Bitte einen Titel eingeben.' : 'Please enter an event title.');
      return;
    }
    const startVal = evAllDay ? evStartDate : `${evStartDate}T${evStartTime}:00`;
    const endVal = evAllDay ? evEndDate || evStartDate : `${evEndDate || evStartDate}T${evEndTime}:00`;
    if (!evAllDay && new Date(endVal).getTime() <= new Date(startVal).getTime()) {
      setEvError(lang === 'de' ? 'Die Endzeit muss nach der Startzeit liegen.' : 'End time must be after start time.');
      return;
    }

    setEvSaving(true);
    setEvError('');
    try {
      const res = await createCalendarEventApi({
        sourceId: evSourceId,
        title,
        start: evAllDay ? startVal : new Date(startVal).toISOString(),
        end: evAllDay ? endVal : new Date(endVal).toISOString(),
        allDay: evAllDay,
        location: evLocation.trim() || undefined,
        description: evDescription.trim() || undefined,
      });
      if (!res.ok) {
        setEvError(res.error || (lang === 'de' ? 'Termin konnte nicht erstellt werden.' : 'Could not create event.'));
        return;
      }
      setNewEventOpen(false);
    } finally {
      setEvSaving(false);
    }
  };

  // Fall back to ALL if the selected calendar instance was deleted
  useEffect(() => {
    if (selectedInstanceId !== 'ALL' && !sources.some((s) => s.id === selectedInstanceId)) {
      setSelectedInstanceId('ALL');
    }
  }, [sources, selectedInstanceId]);

  // Tick every 30s so live status / countdown / progress bars stay accurate
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const handleSync = async () => {
    setSyncing(true);
    try {
      await onSyncCalendars();
    } finally {
      setSyncing(false);
    }
  };

  const isSourceVisibleInMulti = (sourceId: string): boolean => {
    if (visibleCalendarIds && visibleCalendarIds.length > 0) {
      return visibleCalendarIds.includes(sourceId);
    }
    return !hiddenSourceIds.has(sourceId);
  };

  const toggleSource = (sourceId: string) => {
    if (onToggleCalendarVisibility) {
      onToggleCalendarVisibility(sourceId);
      return;
    }
    setHiddenSourceIds((prev) => {
      const next = new Set(prev);
      if (next.has(sourceId)) next.delete(sourceId);
      else next.add(sourceId);
      return next;
    });
  };

  // Zuordnung Kalenderquelle -> zugewiesene Profilnamen (für Personensuche)
  const sourceProfileNamesMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const prof of profiles) {
      const names = [prof.name, prof.displayName].filter((n): n is string => Boolean(n && n.trim()));
      for (const srcId of prof.assignedCalendarIds ?? []) {
        const existing = map.get(srcId) ?? [];
        existing.push(...names);
        map.set(srcId, existing);
      }
    }
    return map;
  }, [profiles]);

  // Tasks of the visible period: the month grid plus the "next week" card; the agenda looks further ahead
  const taskEvents = useMemo(() => {
    if (!showTasks) return [];
    const grid = getMonthGridDays(anchorDate);
    return filterTaskEventsForProfile(
      buildTaskEvents(
        todoLists,
        toLocalDateKey(grid[0]),
        toLocalDateKey(addDays(grid[grid.length - 1], layout === 'agenda' ? 60 : 14))
      ),
      familyAllView ? null : activeProfile?.id
    );
  }, [showTasks, todoLists, anchorDate, layout, familyAllView, activeProfile?.id]);

  // Checkbox on task entries: one tap ticks exactly this day (repeating tasks without points) or the task
  const [tickBusyId, setTickBusyId] = useState<string | null>(null);
  const isTaskManager = Boolean(
    isAdmin || activeProfile?.role === 'admin' || activeProfile?.role === 'parent' || profiles.length === 0
  );
  const taskActions = useMemo<CalendarTaskActions>(() => {
    const itemOf = (ev: CalendarEvent) => {
      const task = ev.meta?.task;
      return task ? todoLists.find((l) => l.id === task.listId)?.items.find((it) => it.id === task.itemId) : undefined;
    };
    const canTick = (ev: CalendarEvent) => {
      const task = ev.meta?.task;
      const item = itemOf(ev);
      if (!task || !item) return false;
      if (!activeProfile && !isAdmin) return false; // guests only read
      const mine = !activeProfile || task.assigneeIds.length === 0 || task.assigneeIds.includes(activeProfile.id);
      if (!isTaskManager && !mine) return false;
      if (task.perDay) return true;
      const individual = task.assigneeIds.length > 1 && item.assignmentMode !== 'first_wins';
      const ownShareOpen = !individual || (activeProfile != null && mine && !item.completionsByUser?.[activeProfile.id]);
      return !task.projected && !task.done && !task.pending && ownShareOpen;
    };
    const tick = (ev: CalendarEvent) => {
      const task = ev.meta?.task;
      const item = itemOf(ev);
      if (!task || !item) return;
      if (!task.perDay) {
        // Points need the question who did it (parents) or approval: the dialog handles that
        if (isTaskManager && profiles.length > 0 && (item.points ?? 0) > 0) {
          setInspectedEvent(ev);
          return;
        }
      }
      setTickBusyId(ev.id);
      const request = task.perDay
        ? setTaskOccurrenceApi(task.listId, task.itemId, task.date, !task.done)
        : completeTodoItemApi(task.listId, task.itemId, activeProfile?.id);
      void request
        .then((res) => {
          if (res.ok && res.todoLists) onTodoListsChanged?.(res.todoLists);
          else if (!res.ok) setInspectedEvent(ev);
        })
        .catch(() => setInspectedEvent(ev))
        .finally(() => setTickBusyId(null));
    };
    return { canTick, tick, busyId: tickBusyId };
  }, [todoLists, activeProfile, isAdmin, isTaskManager, profiles.length, tickBusyId, onTodoListsChanged]);

  const zone = resolveTimeZone(timeZoneProp);

  // Filtered by enabled status, selected instance tab, multi-calendar visibility toggles, and search query
  const visibleEvents = useMemo(() => {
    // Tasks belong to no feed: they go with "all calendars" and follow the search, not the feed toggles
    const tasks =
      selectedInstanceId === 'ALL'
        ? taskEvents.filter((ev) =>
            matchesCalendarSearch(
              ev,
              searchQuery,
              (ev.meta?.task?.assigneeIds ?? []).flatMap((id) => {
                const prof = profiles.find((p) => p.id === id);
                return prof ? [prof.name, prof.displayName || prof.name] : [];
              })
            )
          )
        : [];
    const all = tasks.concat(events.filter((ev) => {
      if (!enabledSourceIdSet.has(ev.sourceId)) return false;
      if (selectedInstanceId !== 'ALL') {
        if (ev.sourceId !== selectedInstanceId) return false;
      } else if (!isSourceVisibleInMulti(ev.sourceId)) {
        return false;
      }
      return matchesCalendarSearch(ev, searchQuery, sourceProfileNamesMap.get(ev.sourceId) ?? []);
    }));
    // Day block first, timed entries ascending. Today: over and finished entries are gone; past days
    // (navigated to) and a search stay complete, and nothing is deleted (the task list still has it).
    const ordered = sortCalendarEntries(all, zone);
    return searchQuery.trim() ? ordered : hideFinishedAndExpired(ordered, nowMs, zone);
  }, [events, taskEvents, profiles, enabledSourceIdSet, selectedInstanceId, hiddenSourceIds, visibleCalendarIds, searchQuery, sourceProfileNamesMap, nowMs, zone]);

  // Kompakte Trefferliste für das Such-Popover (kommende Treffer zuerst)
  const searchMatches = useMemo(() => {
    if (!searchQuery.trim()) return [];
    const upcoming = visibleEvents
      .filter((ev) => new Date(ev.end || ev.start).getTime() >= nowMs - 86_400_000)
      .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
    const past = visibleEvents
      .filter((ev) => new Date(ev.end || ev.start).getTime() < nowMs - 86_400_000)
      .sort((a, b) => new Date(b.start).getTime() - new Date(a.start).getTime());
    return [...upcoming, ...past].slice(0, 8);
  }, [visibleEvents, searchQuery, nowMs]);

  // Live active event or next upcoming event across visible feeds
  const { activeEvent, nextEvent } = useMemo(() => {
    const sorted = visibleEvents.filter((ev) => !ev.meta?.task).sort(
      (a, b) => new Date(a.start).getTime() - new Date(b.start).getTime()
    );
    const active = sorted.find((ev) => {
      if (ev.meta?.code === 'cancelled') return false;
      const s = new Date(ev.start).getTime();
      const e = new Date(ev.end).getTime();
      return nowMs >= s && nowMs <= e;
    });
    const next = sorted.find(
      (ev) => ev.meta?.code !== 'cancelled' && new Date(ev.start).getTime() > nowMs
    );
    return { activeEvent: active, nextEvent: next };
  }, [visibleEvents, nowMs]);

  const weekDays = useMemo(() => getWeekDays(anchorDate), [anchorDate]);

  // Header period title (sauberes deutsches/englisches Datumsformat ohne "2026 (Tag: 20)")
  const locale = lang === 'de' ? 'de-DE' : 'en-GB';
  const periodTitle = useMemo(() => {
    if (layout === 'month') {
      return anchorDate.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
    }
    if (layout === 'day' || layout === 'profiles') {
      return anchorDate.toLocaleDateString(locale, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      });
    }
    const start = weekDays[0];
    const end = layout === 'five_day' ? weekDays[4] : weekDays[6];
    const sameMonth = start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear();
    if (sameMonth) {
      const endFull = end.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
      return lang === 'de' ? `${start.getDate()}. – ${endFull}` : `${start.getDate()} – ${endFull}`;
    }
    const startStr = start.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
    const endStr = end.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
    return `${startStr} – ${endStr}`;
  }, [layout, anchorDate, weekDays, locale, lang]);

  const stepPeriod = (dir: -1 | 1) => {
    if (layout === 'month') {
      setAnchorDate((d) => addMonths(d, dir));
    } else if (layout === 'day' || layout === 'profiles') {
      setAnchorDate((d) => addDays(d, dir));
    } else {
      setAnchorDate((d) => addDays(d, dir * 7));
    }
  };

  const jumpToday = () => {
    setAnchorDate(atLocalNoon(new Date()));
  };

  // Agenda grouping (uses local YYYY-MM-DD keys, anchored at Monday 00:00 of selected ISO week or full sorted when searching)
  const agendaGroups = useMemo(() => {
    const monday = startOfIsoWeek(anchorDate);
    const mondayMidnight = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate(), 0, 0, 0, 0).getTime();
    const startCutoff = searchQuery.trim() ? 0 : mondayMidnight;
    const filtered = visibleEvents
      .filter((ev) => new Date(ev.end).getTime() >= startCutoff)
      .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());

    const groups = new Map<string, CalendarEvent[]>();
    for (const ev of filtered) {
      const key = toLocalDateKey(ev.start);
      const list = groups.get(key) ?? [];
      list.push(ev);
      groups.set(key, list);
    }
    return Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [visibleEvents, anchorDate, searchQuery]);

  // Metrics for current week
  const weekStats = useMemo(() => {
    const weekKeys = new Set(weekDays.map((d) => toLocalDateKey(d)));
    let totalCount = 0;
    let totalMinutes = 0;
    let alertCount = 0;

    for (const ev of visibleEvents) {
      if (ev.meta?.task || !weekKeys.has(toLocalDateKey(ev.start))) continue;
      totalCount++;
      if (ev.meta?.code === 'cancelled' || ev.meta?.code === 'irregular') alertCount++;
      if (!ev.allDay) {
        totalMinutes += Math.max(
          0,
          Math.round((new Date(ev.end).getTime() - new Date(ev.start).getTime()) / 60000)
        );
      }
    }

    return {
      totalCount,
      hoursLabel: `${(totalMinutes / 60).toFixed(1).replace(/\.0$/, '')}h`,
      alertCount,
    };
  }, [visibleEvents, weekDays]);

  const sourceCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const ev of events) {
      map.set(ev.sourceId, (map.get(ev.sourceId) ?? 0) + 1);
    }
    return map;
  }, [events]);

  const todayKey = toLocalDateKey(new Date());
  const tomorrowKey = toLocalDateKey(addDays(new Date(), 1));
  const isoWeek = getIsoWeekNumber(anchorDate);
  const selectedInstance =
    selectedInstanceId === 'ALL'
      ? undefined
      : sources.find((s) => s.id === selectedInstanceId);
  const inspectedSource = inspectedEvent
    ? sources.find((s) => s.id === inspectedEvent.sourceId)
    : undefined;

  const activeCalendarFilterCount =
    (searchQuery.trim() ? 1 : 0) +
    (selectedInstanceId !== 'ALL' ? 1 : 0) +
    (visibleCalendarIds && visibleCalendarIds.length > 0 && visibleCalendarIds.length < sources.length ? 1 : 0);

  const calendarSourceControls = (
    <div className="flex flex-wrap items-center gap-2">
      {canManageCalendars && (
        <button
          type="button"
          onClick={() => {
            setGcalFormOpen((v) => !v);
            setGcalError('');
            toolbarDrawer?.close();
          }}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/20"
        >
          <span>+ {lang === 'de' ? 'Google-Kalender' : 'Google Calendar'}</span>
        </button>
      )}
      <button
        type="button"
        onClick={() => setSelectedInstanceId('ALL')}
        className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
          selectedInstanceId === 'ALL'
            ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200 shadow-[0_0_16px_rgba(6,182,212,0.15)]'
            : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:border-slate-700 hover:text-slate-200'
        }`}
      >
        <Layers className="h-3.5 w-3.5 text-cyan-400" />
        <span>{lang === 'de' ? 'Alle Kalender' : 'All Calendars'}</span>
      </button>

      <button
        type="button"
        data-testid="calendar-tasks-toggle"
        aria-pressed={showTasks}
        onClick={() => {
          saveShowCalendarTasks(taskPrefProfileId, !showTasks);
          setShowTasks(!showTasks);
        }}
        className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg border px-3 text-xs font-semibold transition ${
          showTasks
            ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
            : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-200'
        }`}
      >
        <CheckSquare className="h-3.5 w-3.5" />
        <span>{lang === 'de' ? 'Aufgaben anzeigen' : 'Show tasks'}</span>
      </button>

      {sources.map((src) => {
        const active = selectedInstanceId === src.id;
        const visibleInMulti = isSourceVisibleInMulti(src.id);
        const count = sourceCountMap.get(src.id) ?? src.eventCount ?? 0;
        return (
          <div
            key={src.id}
            className={`inline-flex min-h-[44px] items-center rounded-xl border text-xs font-medium transition ${
              active
                ? 'border-cyan-500/50 bg-slate-800/90 text-white shadow-sm'
                : visibleInMulti
                  ? 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700'
                  : 'border-slate-800/50 bg-slate-950/30 text-slate-500 opacity-55 hover:opacity-80'
            }`}
            style={active ? { borderColor: `${src.color}88`, backgroundColor: `${src.color}18` } : undefined}
          >
            {/* Quick visibility checkbox toggle for multi-calendar view */}
            <button
              type="button"
              onClick={() => {
                if (selectedInstanceId !== 'ALL') setSelectedInstanceId('ALL');
                toggleSource(src.id);
              }}
              title={visibleInMulti ? `Hide ${sourceLabels.get(src.id)} in Multi-Calendar view` : `Show ${sourceLabels.get(src.id)} in Multi-Calendar view`}
              className="flex min-h-[44px] items-center justify-center py-1.5 pr-1 pl-2.5"
            >
              <span
                className="flex h-3.5 w-3.5 items-center justify-center rounded border transition"
                style={{
                  backgroundColor: visibleInMulti ? src.color : 'transparent',
                  borderColor: src.color,
                }}
              >
                {visibleInMulti && <span className="h-1.5 w-1.5 rounded-full bg-slate-950" />}
              </span>
            </button>
            {/* Click name to focus single calendar instance */}
            <button
              type="button"
              onClick={() => setSelectedInstanceId(active ? 'ALL' : src.id)}
              className="inline-flex min-h-[44px] items-center gap-1.5 py-1.5 pr-2.5 pl-1"
              title={active ? 'Back to All Calendars' : `Focus only ${sourceLabels.get(src.id)}`}
            >
              {src.type === 'webuntis' ? (
                <GraduationCap className="h-3.5 w-3.5 shrink-0 text-amber-300" />
              ) : (
                <CalendarIcon className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
              )}
              <span className="max-w-[160px] truncate">{sourceLabels.get(src.id)}</span>
              {src.createdByName && (
                <span className="text-[10px] text-slate-400">· {src.createdByName}</span>
              )}
              {count > 0 && (
                <span className="rounded-md bg-slate-900/90 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 tabular-nums">
                  {count}
                </span>
              )}
              {src.error && <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />}
            </button>
          </div>
        );
      })}
    </div>
  );

  const modeLabel = (id: CalendarLayoutMode): string => {
    if (lang === 'de') {
      switch (id) {
        case 'month':
          return 'Monat';
        case 'week':
          return 'Woche';
        case 'five_day':
          return '5 Tage';
        case 'profiles':
          return 'Profile';
        case 'day':
          return 'Tag';
        case 'agenda':
          return 'Agenda';
      }
    }
    switch (id) {
      case 'month':
        return 'Month';
      case 'week':
        return 'Week';
      case 'five_day':
        return '5 Days';
      case 'profiles':
        return 'Profiles';
      case 'day':
        return 'Day';
      case 'agenda':
        return 'Agenda';
    }
  };

  const kwPills = useMemo(() => {
    const baseMonday = startOfIsoWeek(anchorDate);
    return [0, 1, 2].map((offset) => {
      const d = addDays(baseMonday, offset * 7);
      return { date: d, kw: getIsoWeekNumber(d), active: offset === 0 };
    });
  }, [anchorDate]);

  const dayPills = useMemo(() => {
    return [0, 1].map((offset) => {
      const d = addDays(anchorDate, offset);
      return {
        date: d,
        label: d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'long' }),
        active: offset === 0,
      };
    });
  }, [anchorDate, locale]);

  const isCardBoardFullHeight = isCardTabs && !layoutDrawer;

  useContextualFab(
    writableGoogleSources.length > 0
      ? {
          id: 'calendar-new-event',
          label: lang === 'de' ? 'Termin hinzufügen' : 'Add event',
          onClick: () => {
            toolbarDrawer?.close();
            openNewEventModal();
          },
        }
      : null
  );
  const hasActiveSearch = searchQuery.trim().length > 0;

  const searchTriggerButton = (
    <div className="inline-flex items-center gap-1">
      <button
        ref={searchTriggerRef}
        type="button"
        onClick={() => {
          setViewMenuOpen(false);
          setSearchOpen((v) => !v);
        }}
        aria-haspopup="dialog"
        aria-expanded={searchOpen}
        aria-label={lang === 'de' ? 'Termine suchen' : 'Search events'}
        title={lang === 'de' ? 'Termine suchen' : 'Search events'}
        data-testid="calendar-search-trigger"
        className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold transition ${
          hasActiveSearch || searchOpen
            ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
            : 'border-slate-800/60 bg-slate-900/70 text-slate-300 hover:border-cyan-500/40 hover:text-slate-100'
        }`}
      >
        <Search className="h-4 w-4 shrink-0" />
        {hasActiveSearch && (
          <span className="max-w-[110px] truncate text-[11px]" data-testid="calendar-search-active-label">
            {searchQuery.trim()} ({visibleEvents.length})
          </span>
        )}
      </button>
      {hasActiveSearch && (
        <button
          type="button"
          onClick={() => setSearchQuery('')}
          aria-label={lang === 'de' ? 'Suche zurücksetzen' : 'Clear search'}
          data-testid="calendar-search-reset-chip"
          className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-full border border-slate-800/60 bg-slate-900/70 text-slate-400 transition hover:border-rose-500/40 hover:text-rose-300"
        >
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );

  const searchPopoverPortal =
    searchOpen &&
    createPortal(
      <div
        ref={searchPanelRef}
        role="dialog"
        aria-label={lang === 'de' ? 'Kalendersuche' : 'Calendar search'}
        data-testid="calendar-search-popover"
        style={
          searchPos
            ? { position: 'fixed', left: `${searchPos.left}px`, top: `${searchPos.top}px`, zIndex: 70 }
            : { position: 'fixed', left: '-9999px', top: '0px', zIndex: 70 }
        }
        className="np-card w-[min(360px,calc(100vw-24px))] space-y-2.5 rounded-2xl p-3 shadow-xl"
      >
        <div className="relative flex items-center">
          <Search className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              lang === 'de'
                ? 'Titel, Notiz, Ort, Kalender oder Person…'
                : 'Title, notes, location, calendar or person…'
            }
            data-testid="calendar-search-input"
            className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-950 py-2 pr-11 pl-9 text-xs text-slate-100 placeholder-slate-500 focus:border-cyan-500/60 focus:outline-none"
          />
          {hasActiveSearch && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                searchInputRef.current?.focus();
              }}
              aria-label={lang === 'de' ? 'Suche löschen' : 'Clear search'}
              data-testid="calendar-search-clear"
              className="absolute right-0.5 inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl text-slate-400 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {hasActiveSearch ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-1 text-[11px] font-medium text-slate-400 tabular-nums">
              <span data-testid="calendar-search-count">
                {visibleEvents.length}{' '}
                {lang === 'de'
                  ? visibleEvents.length === 1
                    ? 'Treffer'
                    : 'Treffer'
                  : visibleEvents.length === 1
                    ? 'match'
                    : 'matches'}
              </span>
              <span className="text-[10px] text-slate-500">ESC</span>
            </div>
            {searchMatches.length === 0 ? (
              <p
                data-testid="calendar-search-empty"
                className="rounded-xl border border-dashed border-slate-800 px-3 py-4 text-center text-xs text-slate-400"
              >
                {lang === 'de' ? 'Keine passenden Termine gefunden.' : 'No matching events found.'}
              </p>
            ) : (
              <div className="max-h-[260px] space-y-1 overflow-y-auto" data-testid="calendar-search-results">
                {searchMatches.map((ev) => {
                  const start = new Date(ev.start);
                  const dateText = start.toLocaleDateString(locale, {
                    weekday: 'short',
                    day: '2-digit',
                    month: 'short',
                  });
                  const timeText = ev.allDay
                    ? lang === 'de'
                      ? 'Ganztägig'
                      : 'All day'
                    : formatTimeShort(start);
                  const assignedNames = sourceProfileNamesMap.get(ev.sourceId) ?? [];
                  const personHint = assignedNames[0] || calendarDisplayName(ev.sourceName) || '';
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      data-testid="calendar-search-hit"
                      onClick={() => {
                        setAnchorDate(atLocalNoon(start));
                        setInspectedEvent(ev);
                        setSearchOpen(false);
                      }}
                      className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl border border-slate-800/80 bg-slate-950/60 px-2.5 py-1.5 text-left transition hover:border-cyan-500/40"
                    >
                      <span
                        className="h-7 w-1 shrink-0 rounded-full"
                        style={{ backgroundColor: ev.color || '#0ea5e9' }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold text-slate-100">{ev.title}</div>
                        <div className="truncate text-[10.5px] text-slate-400 tabular-nums">
                          {dateText} · {timeText}
                          {ev.location ? ` · ${ev.location}` : ''}
                          {personHint ? ` · ${personHint}` : ''}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <p className="px-1 text-[11px] text-slate-400">
            {lang === 'de'
              ? 'Tippe zum Filtern nach Titel, Notizen, Ort, Kalender oder Person.'
              : 'Type to filter by title, notes, location, calendar or person.'}
          </p>
        )}
      </div>,
      document.body
    );

  return (
    <CalendarTaskActionsContext.Provider value={taskActions}>
    <div className={isCardBoardFullHeight ? 'oh-fill-view' : 'space-y-4'}>
      {searchPopoverPortal}
      {/* In card-tabs: sekundäre Filter-, Such-, Sync- & Verwaltungsaktionen im Rechts-Drawer */}
      {isCardTabs && (
        <ToolbarDrawerPortal
          title={lang === 'de' ? 'Kalender & Filter' : 'Calendars & Filters'}
          badgeCount={activeCalendarFilterCount}
        >
          <div className="oh-toolbar-drawer-section">
            <div className="oh-toolbar-drawer-label">{lang === 'de' ? 'Suche' : 'Search'}</div>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={lang === 'de' ? 'Termine, Fächer, Räume suchen…' : 'Search events, subjects, rooms…'}
                data-testid="drawer-calendar-search"
                className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-slate-950 py-1.5 pr-8 pl-8 text-xs text-slate-100 placeholder-slate-500 focus:border-cyan-500/50 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute top-1/2 right-2 -translate-y-1/2 text-slate-500 hover:text-slate-200"
                  aria-label={lang === 'de' ? 'Suche löschen' : 'Clear search'}
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>

          <div className="oh-toolbar-drawer-section">
            <div className="oh-toolbar-drawer-label">{lang === 'de' ? 'Aktionen' : 'Actions'}</div>
            <div className="flex flex-col gap-2">
              {writableGoogleSources.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    toolbarDrawer?.close();
                    openNewEventModal();
                  }}
                  className="oh-shell-touch inline-flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-500/45 bg-emerald-500/15 px-3.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
                >
                  <Plus className="h-4 w-4" />
                  <span>{lang === 'de' ? 'Neuer Termin' : 'New Event'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleSync}
                disabled={syncing}
                data-testid="drawer-calendar-sync"
                className="oh-shell-touch inline-flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-500 px-3.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-60"
              >
                <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
                <span>
                  {syncing
                    ? lang === 'de'
                      ? 'Synchronisiere…'
                      : 'Syncing…'
                    : lang === 'de'
                      ? 'Kalender synchronisieren'
                      : 'Sync Calendars'}
                </span>
              </button>
            </div>
          </div>

          <div className="oh-toolbar-drawer-section">
            <div className="oh-toolbar-drawer-label">{lang === 'de' ? 'Kalenderquellen' : 'Calendar Sources'}</div>
            {calendarSourceControls}
          </div>
        </ToolbarDrawerPortal>
      )}

      {/* Instance Switcher Bar (nur außerhalb card-tabs; in card-tabs im Rechts-Drawer) */}
      {!isCardTabs && (
        <div className="np-card flex flex-wrap items-center justify-between gap-2.5 rounded-2xl p-3">
          {calendarSourceControls}
        </div>
      )}

      {/* Quick Google Calendar Creation & Profile Assignment Form */}
      {canManageCalendars && gcalFormOpen && (
        <div className="np-card space-y-3 rounded-2xl border border-cyan-500/35 p-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-white">
              {lang === 'de'
                ? 'Google-Kalender direkt eintragen & Profilen zuweisen'
                : 'Add Google Calendar & Assign to Profiles'}
            </h3>
            <button
              type="button"
              onClick={() => setGcalFormOpen(false)}
              className="text-xs text-slate-400 hover:text-white"
            >
              {lang === 'de' ? 'Schließen' : 'Close'}
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <input
              type="text"
              value={gcalName}
              onChange={(e) => setGcalName(e.target.value)}
              placeholder={lang === 'de' ? 'Kalendername (z. B. Familie)' : 'Calendar name (e.g. Family)'}
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
            <input
              type="text"
              value={gcalIdOrUrl}
              onChange={(e) => setGcalIdOrUrl(e.target.value)}
              placeholder={
                lang === 'de'
                  ? 'Google-Kalender-ID (…@gmail.com) oder .ics-URL'
                  : 'Google Calendar ID (…@gmail.com) or .ics URL'
              }
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
            />
          </div>
          {profiles.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-400">
                {lang === 'de' ? 'Zuweisen an:' : 'Assign to:'}
              </span>
              {profiles.map((p) => {
                const selected = gcalAssignIds.includes(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() =>
                      setGcalAssignIds((prev) =>
                        prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                      )
                    }
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                      selected
                        ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                        : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {p.displayName || p.name}
                  </button>
                );
              })}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-400">{lang === 'de' ? 'Farbe:' : 'Color:'}</span>
              <input
                type="color"
                value={gcalColor}
                onChange={(e) => setGcalColor(e.target.value)}
                className="h-7 w-7 cursor-pointer rounded border border-slate-700 bg-transparent"
              />
            </div>
            <button
              type="button"
              disabled={gcalSaving}
              onClick={async () => {
                const name = gcalName.trim();
                const target = gcalIdOrUrl.trim();
                if (!name || !target) {
                  setGcalError(
                    lang === 'de'
                      ? 'Bitte Name und Google-Kalender-ID oder .ics-URL angeben.'
                      : 'Please enter name and Google Calendar ID or .ics URL.'
                  );
                  return;
                }
                setGcalSaving(true);
                setGcalError('');
                try {
                  const isUrl = /^https?:\/\//i.test(target);
                  const res = await createGoogleCalendarSourceApi({
                    name,
                    ...(isUrl ? { url: target } : { googleCalendarId: target }),
                    color: gcalColor,
                    enabled: true,
                    visible: true,
                    assignProfileIds: gcalAssignIds,
                  });
                  if (!res.ok) {
                    setGcalError(res.error || (lang === 'de' ? 'Speichern fehlgeschlagen' : 'Failed to save'));
                  } else {
                    if (res.profiles && onProfilesChanged) onProfilesChanged(res.profiles);
                    setGcalName('');
                    setGcalIdOrUrl('');
                    setGcalAssignIds([]);
                    setGcalFormOpen(false);
                  }
                } finally {
                  setGcalSaving(false);
                }
              }}
              className="rounded-xl bg-cyan-500 px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
            >
              {lang === 'de' ? 'Speichern & synchronisieren' : 'Save & Sync'}
            </button>
          </div>
          {gcalError && <p className="text-xs text-rose-400">{gcalError}</p>}
        </div>
      )}

      {/* Dedicated Separate Instance View Header (when viewing a single calendar instance) */}
      {selectedInstance && (
        <div
          className="np-card flex flex-col gap-3 rounded-2xl border-l-4 p-4 sm:flex-row sm:items-center sm:justify-between"
          style={{ borderLeftColor: selectedInstance.color }}
        >
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedInstanceId('ALL')}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-[11px] text-slate-400 hover:text-white"
              >
                <ArrowLeft className="h-3 w-3" /> All
              </button>
              <span
                className="rounded-md px-2 py-0.5 text-[10px] font-bold uppercase"
                style={{
                  backgroundColor: `${selectedInstance.color}22`,
                  color: selectedInstance.color,
                }}
              >
                {selectedInstance.type === 'google_ics' || selectedInstance.type === 'google_oauth'
                  ? 'Google Calendar'
                  : selectedInstance.type === 'webuntis'
                    ? 'WebUntis Timetable'
                    : selectedInstance.type.toUpperCase()}
              </span>
              <h3 className="truncate text-base font-bold text-white">{selectedInstance.name}</h3>
            </div>
            <p className="mt-1 truncate text-xs text-slate-400">
              {selectedInstance.type === 'webuntis' && selectedInstance.school
                ? `School: ${selectedInstance.school}`
                : selectedInstance.type === 'google_oauth'
                  ? `Calendar ID: ${selectedInstance.googleCalendarId || 'primary'}`
                  : selectedInstance.url
                    ? `Feed: ${selectedInstance.url.replace(/\/private-[^/]+\//, '/private-••••/')}`
                    : 'Demo feed'}
              {' · '}
              Synced {formatRelativeAge(selectedInstance.lastSynced)}
              {' · '}
              {sourceCountMap.get(selectedInstance.id) ?? 0} total event(s)
            </p>
          </div>
        </div>
      )}

      {/* Top Command Bar */}
      {isCardTabs ? (
        <div
          className="flex shrink-0 flex-wrap items-center justify-between gap-2"
          data-testid="calendar-cardboard-bar"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {/* Heute-Schnellsprung */}
            <button
              type="button"
              onClick={jumpToday}
              title={lang === 'de' ? 'Heute' : 'Today'}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-slate-800/60 bg-slate-900/70 px-3 text-xs font-semibold text-slate-200 transition hover:border-cyan-500/40"
            >
              <CalendarDays className="h-4 w-4 text-slate-400" />
              <span>{lang === 'de' ? 'Heute' : 'Today'}</span>
            </button>

            {/* Suchfunktion (Lupen-Icon) direkt neben dem Ansichts-Umschalter */}
            {searchTriggerButton}

            {/* Ansichts-Dropdown per Portal (Monat / Woche / 5 Tage / Profile / Tag) */}
            <button
              ref={viewTriggerRef}
              type="button"
              onClick={() => {
                setSearchOpen(false);
                setViewMenuOpen((v) => !v);
              }}
              aria-haspopup="menu"
              aria-expanded={viewMenuOpen}
              data-testid="calendar-view-dropdown-trigger"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-slate-800/60 bg-slate-900/70 px-3.5 text-xs font-semibold text-slate-100 transition hover:border-cyan-500/40"
            >
              <span>{modeLabel(layout)}</span>
              <ChevronDown className={`h-3.5 w-3.5 text-slate-400 transition ${viewMenuOpen ? 'rotate-180' : ''}`} />
            </button>

            {viewMenuOpen &&
              createPortal(
                <div
                  ref={viewPanelRef}
                  role="menu"
                  data-testid="calendar-view-dropdown-menu"
                  style={
                    viewMenuPos
                      ? { position: 'fixed', left: `${viewMenuPos.left}px`, top: `${viewMenuPos.top}px`, zIndex: 70 }
                      : { position: 'fixed', left: '-9999px', top: '0px', zIndex: 70 }
                  }
                  className="np-card min-w-[170px] space-y-0.5 rounded-2xl p-1.5 shadow-xl"
                >
                  {CARD_BOARD_DROPDOWN_MODES.map((id) => {
                    const meta = VIEW_MODES.find((m) => m.id === id)!;
                    const Icon = meta.icon;
                    const active = layout === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        data-testid={`calendar-mode-${id}`}
                        onClick={() => {
                          setLayout(id);
                          setViewMenuOpen(false);
                        }}
                        className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-3 text-left text-xs font-semibold transition ${
                          active
                            ? 'bg-cyan-500/15 text-cyan-200'
                            : 'text-slate-200 hover:bg-slate-800/60'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <Icon className="h-4 w-4 shrink-0" />
                          <span>{modeLabel(id)}</span>
                        </span>
                        {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                </div>,
                document.body
              )}

            {/* Vor / Zurück + KW-Pills (Woche/5 Tage) oder Tages-Pills (Profile/Tag) */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => stepPeriod(-1)}
                aria-label={lang === 'de' ? 'Vorheriger Zeitraum' : 'Previous period'}
                className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-full border border-slate-800/60 bg-slate-900/70 text-slate-300 transition hover:border-cyan-500/40"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>

              {(layout === 'week' || layout === 'five_day') &&
                kwPills.map((pill) => (
                  <button
                    key={pill.date.toISOString()}
                    type="button"
                    onClick={() => setAnchorDate(pill.date)}
                    data-testid={pill.active ? 'calendar-kw-active' : undefined}
                    className={`min-h-[44px] rounded-full px-3.5 text-xs font-semibold tabular-nums transition ${
                      pill.active
                        ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40'
                        : 'text-slate-400 hover:bg-slate-800/40 hover:text-slate-100'
                    }`}
                  >
                    {lang === 'de' ? `KW ${pill.kw}` : `W${pill.kw}`}
                  </button>
                ))}

              {(layout === 'profiles' || layout === 'day') &&
                dayPills.map((pill) => (
                  <button
                    key={pill.date.toISOString()}
                    type="button"
                    onClick={() => setAnchorDate(pill.date)}
                    className={`min-h-[44px] rounded-full px-3.5 text-xs font-semibold transition ${
                      pill.active
                        ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40'
                        : 'text-slate-400 hover:bg-slate-800/40 hover:text-slate-100'
                    }`}
                  >
                    {pill.label}
                  </button>
                ))}

              <button
                type="button"
                onClick={() => stepPeriod(1)}
                aria-label={lang === 'de' ? 'Nächster Zeitraum' : 'Next period'}
                className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-full border border-slate-800/60 bg-slate-900/70 text-slate-300 transition hover:border-cyan-500/40"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          <h2
            data-testid="calendar-period-title"
            className="truncate text-sm font-semibold tracking-tight text-slate-200 sm:text-base"
          >
            {periodTitle}
          </h2>
        </div>
      ) : (
      <div className="np-card flex flex-col gap-3 rounded-2xl p-4 lg:flex-row lg:items-center lg:justify-between">
        {/* Left: Navigation & Title */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center rounded-xl border border-slate-800 bg-slate-950 p-0.5">
            <button
              type="button"
              onClick={() => stepPeriod(-1)}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
              aria-label="Previous period"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={jumpToday}
              className="min-h-[44px] rounded-lg px-3 py-1 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 hover:text-cyan-300"
            >
              {lang === 'de' ? 'Heute' : 'Today'}
            </button>
            <button
              type="button"
              onClick={() => stepPeriod(1)}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
              aria-label={lang === 'de' ? 'Nächster Zeitraum' : 'Next period'}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            <h2 data-testid="calendar-period-title" className="text-base font-bold tracking-tight text-white sm:text-lg">{periodTitle}</h2>
            <span className="rounded-lg border border-slate-800 bg-slate-950 px-2 py-0.5 font-mono text-[11px] font-semibold text-cyan-300 tabular-nums">
              {lang === 'de' ? `KW ${isoWeek}` : `W${isoWeek}`}
            </span>
          </div>
        </div>

        {/* Right: Search Trigger, View Modes, Actions */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Suchfunktion (Lupen-Icon) direkt neben dem Ansichts-Umschalter */}
          {searchTriggerButton}

          {/* Layout Switcher */}
          <div className="flex rounded-xl border border-slate-800 bg-slate-950 p-0.5 text-xs">
            {VIEW_MODES.map(({ id, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setLayout(id)}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition ${
                  layout === id
                    ? 'bg-slate-800 text-cyan-300 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{modeLabel(id)}</span>
              </button>
            ))}
          </div>

          {writableGoogleSources.length > 0 && (
            <button
              type="button"
              onClick={() => openNewEventModal()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-emerald-500/45 bg-emerald-500/15 px-3.5 py-1.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{lang === 'de' ? 'Neuer Termin' : 'New Event'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleSync}
            disabled={syncing}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>
              {syncing
                ? lang === 'de'
                  ? 'Synchronisiere…'
                  : 'Syncing…'
                : lang === 'de'
                  ? 'Synchronisieren'
                  : 'Sync'}
            </span>
          </button>
        </div>
      </div>
      )}

      {/* Sync Errors Banner (groups Google OAuth reconnect errors calmly into one actionable notice) */}
      {sources.some((s) => s.error) && (() => {
        const failed = sources.filter((s) => s.error);
        const googleAuthFailed = failed.filter(
          (s) =>
            s.type === 'google_oauth' &&
            /401|neu verbinden|abgelaufen|invalid authentication|oauth|token/i.test(s.error ?? '')
        );
        const otherFailed = failed.filter((s) => !googleAuthFailed.includes(s));
        return (
          <div className="flex flex-col gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {googleAuthFailed.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                  <div>
                    <div className="font-semibold">
                      {lang === 'de'
                        ? `Google-Kalender-Verbindung abgelaufen (${googleAuthFailed.length} Kalender)`
                        : `Google Calendar authorization expired (${googleAuthFailed.length} calendars)`}
                    </div>
                    <div className="mt-0.5 text-[11px] opacity-85">
                      {googleAuthFailed.map((s) => sourceLabels.get(s.id)).filter(Boolean).join(', ')}
                    </div>
                  </div>
                </div>
                {canManageCalendars && (
                  <button
                    type="button"
                    onClick={() => {
                      setGcalFormOpen(true);
                      setGcalError('');
                    }}
                    className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-amber-400/50 bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/30"
                  >
                    {lang === 'de' ? 'Google-Konto neu verbinden' : 'Reconnect Google Account'}
                  </button>
                )}
              </div>
            )}
            {otherFailed.map((s) => (
              <div key={s.id} className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                <span>
                  <strong>{sourceLabels.get(s.id)}:</strong> {s.error}
                </span>
              </div>
            ))}
          </div>
        );
      })()}

      {/* Main Workspace: im Card Board vollflächig ohne überhängende linke Seitenleiste; sonst Split Cockpit */}
      <div className={isCardTabs ? 'flex flex-[1_0_auto] flex-col' : 'grid grid-cols-1 gap-5 xl:grid-cols-12'}>
        {/* Left Sidebar (nur außerhalb Card Board) */}
        {!isCardTabs && (
        <aside className="space-y-4 xl:col-span-3">
          {/* Now / Next Up Live Card */}
          <div className="np-card rounded-2xl p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                {activeEvent ? (
                  <>
                    <Radio className="h-3.5 w-3.5 animate-pulse text-emerald-400" />
                    <span className="text-emerald-300">{lang === 'de' ? 'Läuft gerade' : 'Happening Now'}</span>
                  </>
                ) : (
                  <>
                    <Clock className="h-3.5 w-3.5 text-cyan-400" />
                    <span>{lang === 'de' ? 'Als Nächstes' : 'Next Up'}</span>
                  </>
                )}
              </span>
              {(activeEvent || nextEvent) && (
                <span className="font-mono text-[11px] font-semibold text-cyan-300 tabular-nums">
                  {activeEvent
                    ? `${Math.max(1, Math.round((new Date(activeEvent.end).getTime() - nowMs) / 60000))}m left`
                    : nextEvent
                      ? formatRelativeCountdown(new Date(nextEvent.start).getTime(), nowMs)
                      : ''}
                </span>
              )}
            </div>

            {activeEvent || nextEvent ? (
              (() => {
                const hero = activeEvent ?? nextEvent!;
                const startMs = new Date(hero.start).getTime();
                const endMs = new Date(hero.end).getTime();
                const pct = activeEvent
                  ? Math.min(100, Math.max(5, Math.round(((nowMs - startMs) / Math.max(1, endMs - startMs)) * 100)))
                  : 0;

                return (
                  <button
                    type="button"
                    onClick={() => setInspectedEvent(hero)}
                    className="w-full rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-left transition hover:border-cyan-500/40"
                  >
                    <div className="flex items-start gap-2.5">
                      <span
                        className="mt-1 h-8 w-1 shrink-0 rounded-full"
                        style={{ backgroundColor: hero.color }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-white">{hero.title}</div>
                        <div className="mt-0.5 text-xs text-slate-400 tabular-nums">
                          {hero.allDay
                            ? 'All day'
                            : `${formatTimeShort(new Date(hero.start))} – ${formatTimeShort(new Date(hero.end))}`}
                        </div>
                        {hero.location && (
                          <div className="mt-1 flex items-center gap-1 truncate text-[11px] text-slate-300">
                            <MapPin className="h-3 w-3 shrink-0 text-slate-500" />
                            <span className="truncate">{hero.location}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {activeEvent && (
                      <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                        <div
                          className="h-full rounded-full bg-emerald-400 transition-all duration-500"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    )}
                  </button>
                );
              })()
            ) : (
              <p className="rounded-xl border border-dashed border-slate-800 px-3 py-4 text-center text-xs text-slate-500">
                Schedule clear for now.
              </p>
            )}
          </div>

          {/* Mini Month Calendar */}
          <MiniMonthCalendar
            selectedDate={anchorDate}
            events={visibleEvents}
            onSelectDate={(d) => {
              setAnchorDate(atLocalNoon(d));
              if (layout === 'month') setLayout('day');
            }}
          />

          {/* Feeds Filter Panel */}
          <div className="np-card rounded-2xl p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-semibold tracking-wider text-slate-300 uppercase">
                Calendars &amp; Feeds
              </span>
              {hiddenSourceIds.size > 0 && (
                <button
                  type="button"
                  onClick={() => setHiddenSourceIds(new Set())}
                  className="text-[11px] font-medium text-cyan-400 hover:text-cyan-300"
                >
                  Show all
                </button>
              )}
            </div>

            {sources.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
                {lang === 'de'
                  ? 'Noch keine Kalender eingerichtet. Neue Google- oder CalDAV-Kalender können im Admin-Bereich unter Einstellungen hinzugefügt werden.'
                  : 'No calendar sources configured. Add Google or CalDAV calendars in Admin → Settings.'}
              </div>
            ) : (
              <div className="space-y-2">
                {sources.map((src) => {
                  const isVisible =
                    selectedInstanceId === 'ALL'
                      ? isSourceVisibleInMulti(src.id)
                      : selectedInstanceId === src.id;
                  const count = sourceCountMap.get(src.id) ?? src.eventCount ?? 0;

                  return (
                    <button
                      key={src.id}
                      type="button"
                      onClick={() => {
                        if (selectedInstanceId === 'ALL') {
                          toggleSource(src.id);
                        } else {
                          setSelectedInstanceId(src.id);
                        }
                      }}
                      className={`flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition ${
                        isVisible
                          ? 'border-slate-800 bg-slate-950/70 hover:border-slate-700'
                          : 'border-slate-800/40 bg-slate-950/30 opacity-50 hover:opacity-75'
                      }`}
                    >
                      <span
                        className="flex h-4 w-4 shrink-0 items-center justify-center rounded border transition"
                        style={{
                          backgroundColor: isVisible ? src.color : 'transparent',
                          borderColor: src.color,
                        }}
                      >
                        {isVisible && <span className="h-1.5 w-1.5 rounded-full bg-slate-950" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-xs font-medium text-slate-100">{sourceLabels.get(src.id)}</span>
                          {src.error && <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />}
                        </div>
                        <div className="flex items-center gap-1.5 text-[10px] text-slate-500">
                          <span className="uppercase">{src.type.replace('_', ' ')}</span>
                          <span>·</span>
                          <span>{formatRelativeAge(src.lastSynced)}</span>
                        </div>
                      </div>
                      {count > 0 && (
                        <span className="rounded-md bg-slate-800/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-300 tabular-nums">
                          {count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Weekly Summary Strip */}
          <div className="np-card grid grid-cols-3 divide-x divide-slate-800 rounded-2xl p-3 text-center">
            <div>
              <div className="text-base font-bold text-white tabular-nums">{weekStats.totalCount}</div>
              <div className="text-[10px] text-slate-400 uppercase">This Week</div>
            </div>
            <div>
              <div className="text-base font-bold text-cyan-300 tabular-nums">{weekStats.hoursLabel}</div>
              <div className="text-[10px] text-slate-400 uppercase">Scheduled</div>
            </div>
            <div>
              <div
                className={`text-base font-bold tabular-nums ${
                  weekStats.alertCount > 0 ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {weekStats.alertCount}
              </div>
              <div className="text-[10px] text-slate-400 uppercase">Alerts</div>
            </div>
          </div>
        </aside>
        )}

        {/* Main Calendar Canvas */}
        <main className={isCardTabs ? 'flex flex-[1_0_auto] flex-col' : 'xl:col-span-9'}>
          {layout === 'week' &&
            (isCardTabs ? (
              <CardBoardWeekGrid
                weekDays={weekDays}
                events={visibleEvents}
                profiles={profiles}
                lang={lang === 'de' ? 'de' : 'en'}
                canCreateEvent={writableGoogleSources.length > 0}
                onSelectEvent={setInspectedEvent}
                onAddEventForDate={(d) => openNewEventModal(d)}
                onNextWeek={() => stepPeriod(1)}
              />
            ) : (
              <TimeGridView
                days={weekDays}
                events={visibleEvents}
                onSelectEvent={setInspectedEvent}
                onSelectDay={(d) => {
                  setAnchorDate(atLocalNoon(d));
                  setLayout('day');
                }}
              />
            ))}

          {layout === 'five_day' && (
            <TimeGridView
              days={weekDays.slice(0, 5)}
              events={visibleEvents}
              onSelectEvent={setInspectedEvent}
              onSelectDay={(d) => {
                setAnchorDate(atLocalNoon(d));
                setLayout('day');
              }}
            />
          )}

          {layout === 'profiles' && (
            <ProfileColumnsView
              day={anchorDate}
              events={visibleEvents}
              profiles={profiles}
              lang={lang === 'de' ? 'de' : 'en'}
              canCreateEvent={writableGoogleSources.length > 0}
              onSelectEvent={setInspectedEvent}
              onAddEventForDate={(d) => openNewEventModal(d)}
            />
          )}

          {layout === 'day' && (
            <TimeGridView
              days={[anchorDate]}
              events={visibleEvents}
              onSelectEvent={setInspectedEvent}
            />
          )}

          {layout === 'month' && (
            <MonthGridView
              anchorDate={anchorDate}
              selectedDate={anchorDate}
              events={visibleEvents}
              onSelectEvent={setInspectedEvent}
              onSelectDay={(d) => {
                setAnchorDate(atLocalNoon(d));
                setLayout('day');
              }}
            />
          )}

          {layout === 'agenda' && (
            <div className="space-y-4">
              {agendaGroups.length === 0 ? (
                <div className="np-card rounded-2xl border border-dashed border-slate-800 p-12 text-center">
                  <CalendarIcon className="mx-auto mb-3 h-9 w-9 text-slate-600" />
                  <p className="text-sm font-medium text-slate-300">No matching events</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Try adjusting your date range, search query, or calendar feeds in Settings.
                  </p>
                </div>
              ) : (
                agendaGroups.map(([dayIso, dayEvents]) => {
                  const d = new Date(`${dayIso}T12:00:00`);
                  const isToday = dayIso === todayKey;
                  const isTomorrow = dayIso === tomorrowKey;
                  const heading = d.toLocaleDateString(undefined, {
                    weekday: 'long',
                    month: 'long',
                    day: 'numeric',
                    year: 'numeric',
                  });

                  return (
                    <div key={dayIso} className="np-card rounded-2xl p-5">
                      <div className="mb-3.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <h3 className="text-xs font-semibold tracking-wider text-cyan-300 uppercase">
                            {heading}
                          </h3>
                          {isToday && (
                            <span className="rounded-md bg-cyan-500/20 px-2 py-0.5 text-[10px] font-bold text-cyan-300">
                              TODAY
                            </span>
                          )}
                          {isTomorrow && (
                            <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-slate-300">
                              TOMORROW
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-500 tabular-nums">
                          {dayEvents.length} {dayEvents.length === 1 ? 'event' : 'events'}
                        </span>
                      </div>

                      <div className="space-y-2">
                        {dayEvents.map((ev) => {
                          const start = new Date(ev.start);
                          const end = new Date(ev.end);
                          const isCancelled = ev.meta?.code === 'cancelled';
                          const isIrregular = ev.meta?.code === 'irregular';
                          const isLive = !ev.meta?.task && !isCancelled && nowMs >= start.getTime() && nowMs <= end.getTime();

                          return (
                            <button
                              key={ev.id}
                              type="button"
                              onClick={() => setInspectedEvent(ev)}
                              className={`flex w-full flex-col gap-3 rounded-xl border p-3.5 text-left transition hover:border-cyan-500/40 sm:flex-row sm:items-center ${
                                isCancelled
                                  ? 'border-rose-500/30 bg-rose-500/5 opacity-80'
                                  : isLive
                                    ? 'border-emerald-500/40 bg-emerald-500/[0.06]'
                                    : 'border-slate-800/90 bg-slate-950/60'
                              }`}
                            >
                              <div className="w-28 shrink-0 font-mono text-xs tabular-nums">
                                <div className="font-semibold text-white">
                                  {ev.meta?.task ? (lang === 'de' ? 'AUFGABE' : 'TASK') : ev.allDay ? 'ALL DAY' : `${formatTimeShort(start)} – ${formatTimeShort(end)}`}
                                </div>
                                {!ev.allDay && (
                                  <div className="text-[11px] text-slate-500">
                                    {formatDuration(ev.start, ev.end)}
                                  </div>
                                )}
                              </div>

                              <div
                                className="hidden h-9 w-1 shrink-0 rounded-full sm:block"
                                style={{ backgroundColor: isCancelled ? '#f43f5e' : ev.color }}
                              />

                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span
                                    className={`text-sm font-semibold ${
                                      isCancelled ? 'text-rose-300 line-through' : 'text-white'
                                    }`}
                                  >
                                    <TaskMarker event={ev} />
                                    {ev.title}
                                  </span>
                                  {isLive && (
                                    <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                                      <Radio className="h-2.5 w-2.5 animate-pulse" /> LIVE
                                    </span>
                                  )}
                                  {ev.sourceType === 'webuntis' && (
                                    <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                                      <GraduationCap className="h-3 w-3" /> WebUntis
                                    </span>
                                  )}
                                  {isCancelled && (
                                    <span className="rounded-md bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-300">
                                      CANCELLED
                                    </span>
                                  )}
                                  {isIrregular && (
                                    <span className="rounded-md bg-purple-500/20 px-2 py-0.5 text-[10px] font-semibold text-purple-300">
                                      CHANGED
                                    </span>
                                  )}
                                </div>

                                <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-400">
                                  {ev.location && (
                                    <span className="inline-flex items-center gap-1 text-slate-300">
                                      <MapPin className="h-3.5 w-3.5 text-slate-500" />
                                      {ev.location}
                                    </span>
                                  )}
                                  {ev.description && <span className="text-slate-500">{ev.description}</span>}
                                </div>
                              </div>

                              <span className="self-start rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-400 sm:self-center">
                                {calendarDisplayName(ev.sourceName)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </main>
      </div>

      {/* Create Google Calendar Event Modal (No Backdrop Close) */}
      {newEventOpen && (
        <Dialog
          open={true}
          onClose={() => setNewEventOpen(false)}
          ariaLabel={lang === 'de' ? 'Neuer Google-Kalender-Termin' : 'New Google Calendar Event'}
          backdropClassName="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          panelClassName="np-card w-full max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-slate-800 shadow-2xl"
        >
          <form onSubmit={(e) => void handleCreateEvent(e)}>
            <div className="flex items-center justify-between border-b border-slate-800/80 px-5 py-4">
              <div className="flex items-center gap-2.5">
                <CalendarIcon className="h-5 w-5 text-cyan-400" />
                <h3 className="text-base font-bold text-white">
                  {lang === 'de' ? 'Neuer Google-Kalender-Termin' : 'New Google Calendar Event'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setNewEventOpen(false)}
                aria-label={lang === 'de' ? 'Schließen' : 'Close'}
                className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl text-slate-400 transition hover:bg-slate-800/60 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 p-5">
              <div>
                <label htmlFor="new-event-target" className="mb-1 block text-[11px] font-semibold text-slate-400 uppercase">
                  {lang === 'de' ? 'Ziel-Kalender' : 'Target Calendar'}
                </label>
                <select
                  id="new-event-target"
                  value={evSourceId}
                  onChange={(e) => setEvSourceId(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-cyan-500/60 focus:outline-none"
                >
                  {writableGoogleSources.map((src) => (
                    <option key={src.id} value={src.id}>
                      {sourceLabels.get(src.id) ?? calendarDisplayName(src.name)}
                      {src.kind === 'family'
                        ? lang === 'de' ? ' (Familienkalender)' : ' (Family calendar)'
                        : lang === 'de' ? ' (eigener Kalender)' : ' (own calendar)'}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-400 uppercase">
                  {lang === 'de' ? 'Titel *' : 'Title *'}
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={evTitle}
                  onChange={(e) => setEvTitle(e.target.value)}
                  placeholder={lang === 'de' ? 'z. B. Zahnarzt, Fußballtraining…' : 'e.g. Dentist, Soccer practice…'}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-cyan-500/60 focus:outline-none"
                />
              </div>

              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-300">
                <input
                  type="checkbox"
                  checked={evAllDay}
                  onChange={(e) => setEvAllDay(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 accent-cyan-500"
                />
                <span>{lang === 'de' ? 'Ganztägig' : 'All day'}</span>
              </label>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-400 uppercase">
                    {lang === 'de' ? 'Start' : 'Start'}
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="date"
                      required
                      value={evStartDate}
                      onChange={(e) => {
                        setEvStartDate(e.target.value);
                        if (!evEndDate || evEndDate < e.target.value) setEvEndDate(e.target.value);
                      }}
                      className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                    />
                    {!evAllDay && (
                      <input
                        type="time"
                        required
                        value={evStartTime}
                        onChange={(e) => setEvStartTime(e.target.value)}
                        className="w-28 rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                      />
                    )}
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-400 uppercase">
                    {lang === 'de' ? 'Ende' : 'End'}
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="date"
                      required
                      value={evEndDate}
                      onChange={(e) => setEvEndDate(e.target.value)}
                      className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                    />
                    {!evAllDay && (
                      <input
                        type="time"
                        required
                        value={evEndTime}
                        onChange={(e) => setEvEndTime(e.target.value)}
                        className="w-28 rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                      />
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-400 uppercase">
                  {lang === 'de' ? 'Ort (optional)' : 'Location (optional)'}
                </label>
                <input
                  type="text"
                  value={evLocation}
                  onChange={(e) => setEvLocation(e.target.value)}
                  placeholder={lang === 'de' ? 'z. B. Sporthalle, Praxis…' : 'e.g. Gym, Office…'}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-cyan-500/60 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-400 uppercase">
                  {lang === 'de' ? 'Beschreibung (optional)' : 'Description (optional)'}
                </label>
                <textarea
                  rows={2}
                  value={evDescription}
                  onChange={(e) => setEvDescription(e.target.value)}
                  placeholder={lang === 'de' ? 'Notizen zum Termin…' : 'Event notes…'}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-cyan-500/60 focus:outline-none"
                />
              </div>

              {evError && (
                <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                  {evError}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-800/80 px-5 py-3.5">
              <button
                type="button"
                onClick={() => setNewEventOpen(false)}
                className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-slate-300 transition hover:text-white"
              >
                {lang === 'de' ? 'Abbrechen' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={evSaving}
                className="min-h-[44px] rounded-xl bg-cyan-500 px-4 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
              >
                {evSaving
                  ? lang === 'de'
                    ? 'Speichere…'
                    : 'Saving…'
                  : lang === 'de'
                    ? 'Termin speichern'
                    : 'Save Event'}
              </button>
            </div>
          </form>
        </Dialog>
      )}

      {/* Event Inspector Modal */}
      {inspectedEvent?.meta?.task &&
        (() => {
          const { listId, itemId } = inspectedEvent.meta.task;
          const item = todoLists.find((l) => l.id === listId)?.items.find((it) => it.id === itemId);
          if (!item) return null;
          return (
            <CalendarTaskDialog
              event={inspectedEvent}
              item={item}
              profiles={profiles}
              activeProfile={activeProfile}
              isAdmin={isAdmin}
              onTodoListsChanged={(next) => onTodoListsChanged?.(next)}
              onOpenTask={(l, i) => onOpenTask?.(l, i)}
              onClose={() => setInspectedEvent(null)}
            />
          );
        })()}

      {inspectedEvent && !inspectedEvent.meta?.task && (
        <EventDetailModal
          event={inspectedEvent}
          source={inspectedSource}
          onClose={() => setInspectedEvent(null)}
          onDelete={
            // Only Google events in a calendar this session may write to (the server decides and re-checks)
            inspectedEvent.sourceType === 'google_oauth' &&
            writableGoogleSources.some((c) => c.id === inspectedEvent.sourceId)
              ? async (scope) => {
                  const res = await deleteCalendarEventApi(inspectedEvent.sourceId, inspectedEvent.id, scope);
                  if (!res.ok) return res.error || (lang === 'de' ? 'Termin konnte nicht gelöscht werden.' : 'Could not delete event.');
                  setInspectedEvent(null);
                  return null;
                }
              : undefined
          }
        />
      )}
    </div>
    </CalendarTaskActionsContext.Provider>
  );
}
