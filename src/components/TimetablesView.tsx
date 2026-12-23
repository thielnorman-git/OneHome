import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { calendarDisplayName } from '@shared/calendarDisplayName';
import { createPortal } from 'react-dom';
import {
  Award,
  Calendar as CalendarIcon,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Copy,
  Download,
  Globe,
  GraduationCap,
  Info,
  Layers,
  LayoutGrid,
  Mail,
  Megaphone,
  Palmtree,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type {
  CalendarEvent,
  CalendarSource,
  FamilyProfile,
  WebUntisAbsenceItem,
  WebUntisClassbookEntry,
  WebUntisExamItem,
  WebUntisHomeworkItem,
  WebUntisMessageItem,
  WebUntisSourceExtras,
} from '@shared/types';
import { resolveProfileWebUntisView } from '@shared/profilePermissions';
import {
  addDays,
  atLocalNoon,
  formatTimeShort,
  getIsoWeekNumber,
  getWeekDays,
  matchesCalendarSearch,
  startOfIsoWeek,
  toLocalDateKey,
} from './calendar/calendarUtils';
import { EventDetailModal } from './calendar/EventDetailModal';
import { Dialog } from './ui/Dialog';
import { SchoolRankingCard } from './webuntis/SchoolRankingCard';
import { extractHolidayInfo, extractSchoolExtras, findProfileForUntisSource } from './webuntis/webUntisHelpers';
import { TimetableWeekMatrixGrid } from './webuntis/TimetableWeekMatrixGrid';
import { TimetableProfileColumnsView } from './webuntis/TimetableProfileColumnsView';
import { TimetableDayView } from './webuntis/TimetableDayView';
import { SwissBadge, SwissMetricCell, SwissSection } from './ui/SwissLayout';
import { useI18n } from '../i18n';
import { compareNewestFirst, isExamDone } from '../schoolEntries';
import { ToolbarDrawerPortal, useContextualFab, useToolbarDrawer } from '../context/ToolbarDrawerContext';
import { useLayoutConfig } from '../context/LayoutConfigContext';
import { placePopover } from '../popoverPlacement';

interface TimetablesViewProps {
  events: CalendarEvent[];
  sources: CalendarSource[];
  webUntisData?: WebUntisSourceExtras[];
  profiles?: FamilyProfile[];
  activeProfile?: FamilyProfile | null;
  familyAllView?: boolean;
  onSyncCalendars: () => Promise<void>;
  onOpenInApp?: (url: string, title: string) => void;
}

type SchoolSubTab = 'timetable' | 'exams_hw' | 'messages' | 'classbook';
type TimetableLayoutMode = 'week_matrix' | 'profiles' | 'day';

type SearchHit =
  | { kind: 'lesson'; id: string; title: string; subtitle: string; color: string; event: CalendarEvent }
  | { kind: 'exam'; id: string; title: string; subtitle: string; color: string; date: string }
  | { kind: 'homework'; id: string; title: string; subtitle: string; color: string; date: string }
  | { kind: 'message'; id: string; title: string; subtitle: string; color: string; date: string };

const DEFAULT_UNTIS_WEB_URL = 'http://192.168.1.145/untis';

const TIMETABLE_VIEW_MODES: Array<{ id: TimetableLayoutMode; icon: typeof LayoutGrid }> = [
  { id: 'week_matrix', icon: LayoutGrid },
  { id: 'profiles', icon: Users },
  { id: 'day', icon: CalendarIcon },
];

function formatShortDeDate(dateStr: string, locale: string): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return dateStr;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit' });
}

function formatFullDeDate(dateStr: string, locale: string): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return dateStr;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function TimetablesView({
  events,
  sources,
  webUntisData = [],
  profiles = [],
  activeProfile,
  familyAllView = false,
  onSyncCalendars,
  onOpenInApp,
}: TimetablesViewProps) {
  const { lang, locale } = useI18n();
  const { drawer: layoutDrawer } = useLayoutConfig();
  const toolbarDrawer = useToolbarDrawer();
  const isCardTabs = Boolean(toolbarDrawer?.isCardTabs);
  const isCardBoardFullHeight = isCardTabs && !layoutDrawer;
  const [composeMsgOpen, setComposeMsgOpen] = useState(false);
  const [composeRecipient, setComposeRecipient] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [composeCopied, setComposeCopied] = useState(false);

  const [anchorDate, setAnchorDate] = useState<Date>(() => atLocalNoon(new Date()));
  const [layout, setLayout] = useState<TimetableLayoutMode>(() => resolveProfileWebUntisView(activeProfile));
  const lastProfileLayoutKeyRef = useRef<string>(
    `${activeProfile?.id ?? ''}:${activeProfile?.userPreferences?.defaultWebUntisView ?? ''}`
  );
  useEffect(() => {
    const nextKey = `${activeProfile?.id ?? ''}:${activeProfile?.userPreferences?.defaultWebUntisView ?? ''}`;
    if (nextKey === lastProfileLayoutKeyRef.current) return;
    lastProfileLayoutKeyRef.current = nextKey;
    setLayout(resolveProfileWebUntisView(activeProfile));
  }, [activeProfile?.id, activeProfile?.userPreferences?.defaultWebUntisView]);
  /** `null` = alle freigeschalteten Stundenpläne; Array = gezielte Auswahl (1..N Pläne) */
  const [selectedSourceIds, setSelectedSourceIds] = useState<string[] | null>(null);
  const [subTab, setSubTab] = useState<SchoolSubTab>('timetable');
  const [searchQuery, setSearchQuery] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [inspectedEvent, setInspectedEvent] = useState<CalendarEvent | null>(null);
  const [showLiveFrame, setShowLiveFrame] = useState(false);
  const [copiedIcs, setCopiedIcs] = useState(false);
  const [scopeFilter, setScopeFilter] = useState<'week' | 'all'>('all');
  const [hwStatusFilter, setHwStatusFilter] = useState<'all' | 'open'>('all');
  const [msgBox, setMsgBox] = useState<'incoming' | 'sent'>('incoming');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showAbsences, setShowAbsences] = useState(false);

  // Portal dropdowns & popovers (Ansicht, Stundenplan-Auswahl, Suche, Fehlzeiten)
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [viewMenuPos, setViewMenuPos] = useState<{ left: number; top: number } | null>(null);
  const viewTriggerRef = useRef<HTMLButtonElement>(null);
  const viewPanelRef = useRef<HTMLDivElement>(null);

  const [sourceMenuOpen, setSourceMenuOpen] = useState(false);
  const [sourceMenuPos, setSourceMenuPos] = useState<{ left: number; top: number } | null>(null);
  const sourceTriggerRef = useRef<HTMLButtonElement>(null);
  const sourcePanelRef = useRef<HTMLDivElement>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchPos, setSearchPos] = useState<{ left: number; top: number } | null>(null);
  const searchTriggerRef = useRef<HTMLButtonElement>(null);
  const searchPanelRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [absencesPos, setAbsencesPos] = useState<{ left: number; top: number } | null>(null);
  const absencesTriggerRef = useRef<HTMLButtonElement>(null);
  const absencesPanelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (familyAllView) setSelectedSourceIds(null);
  }, [familyAllView]);

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(t);
  }, []);

  // Portal positioning: View dropdown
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

  // Portal positioning: Timetable source selector dropdown
  useLayoutEffect(() => {
    if (!sourceMenuOpen) return;
    const trigger = sourceTriggerRef.current;
    const panel = sourcePanelRef.current;
    if (!trigger || !panel) return;
    const a = trigger.getBoundingClientRect();
    setSourceMenuPos(
      placePopover(
        { left: a.left, right: a.right, top: a.top, bottom: a.bottom },
        { width: panel.offsetWidth, height: panel.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight }
      )
    );
  }, [sourceMenuOpen]);

  useEffect(() => {
    if (!sourceMenuOpen) {
      setSourceMenuPos(null);
      return;
    }
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (sourceTriggerRef.current?.contains(target) || sourcePanelRef.current?.contains(target)) return;
      setSourceMenuOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setSourceMenuOpen(false);
        sourceTriggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [sourceMenuOpen]);

  // Portal positioning: Search popover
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

  // Portal positioning: Absences / Ranking popover
  useLayoutEffect(() => {
    if (!showAbsences) return;
    const trigger = absencesTriggerRef.current;
    const panel = absencesPanelRef.current;
    if (!trigger || !panel) return;
    const a = trigger.getBoundingClientRect();
    setAbsencesPos(
      placePopover(
        { left: a.left, right: a.right, top: a.top, bottom: a.bottom },
        { width: panel.offsetWidth, height: panel.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight }
      )
    );
  }, [showAbsences]);

  useEffect(() => {
    if (!showAbsences) {
      setAbsencesPos(null);
      return;
    }
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (absencesTriggerRef.current?.contains(target) || absencesPanelRef.current?.contains(target)) return;
      setShowAbsences(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setShowAbsences(false);
        absencesTriggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showAbsences]);

  const untisSources = useMemo(
    () => sources.filter((s) => s.type === 'webuntis' && s.enabled && s.visible !== false && !s.hidden),
    [sources]
  );
  const assignedIds = useMemo(
    () => (activeProfile?.assignedTimetableIds ?? []).filter((id) => untisSources.some((s) => s.id === id)),
    [activeProfile, untisSources]
  );

  const untisIdsKey = untisSources.map((s) => s.id).join(',');

  // Profilwechsel / Quellen-Änderung sauber synchronisieren
  useEffect(() => {
    if (assignedIds.length === 1) {
      setSelectedSourceIds([assignedIds[0]]);
    } else if (assignedIds.length > 1 && assignedIds.length < untisSources.length) {
      setSelectedSourceIds(assignedIds);
    } else {
      setSelectedSourceIds(null);
    }
  }, [activeProfile?.id, assignedIds.join(','), untisIdsKey]);

  const effectiveSelectedIds = useMemo(() => {
    if (selectedSourceIds === null) return untisSources.map((s) => s.id);
    const valid = selectedSourceIds.filter((id) => untisSources.some((s) => s.id === id));
    return valid.length > 0 ? valid : untisSources.map((s) => s.id);
  }, [selectedSourceIds, untisSources]);

  const activeSourceIds = useMemo(() => new Set(effectiveSelectedIds), [effectiveSelectedIds]);

  const activeSources = useMemo(
    () => untisSources.filter((s) => activeSourceIds.has(s.id)),
    [untisSources, activeSourceIds]
  );

  const isAllSourcesSelected =
    untisSources.length > 0 && activeSources.length === untisSources.length;

  const selectAllSources = () => setSelectedSourceIds(null);

  const focusSingleSource = (sourceId: string) => {
    setSelectedSourceIds((prev) => {
      if (prev && prev.length === 1 && prev[0] === sourceId && untisSources.length > 1) {
        return null;
      }
      return [sourceId];
    });
  };

  const toggleSourceInSelection = (sourceId: string) => {
    const allIds = untisSources.map((s) => s.id);
    if (allIds.length <= 1) return;
    setSelectedSourceIds((prev) => {
      const current = new Set(prev ?? allIds);
      if (current.has(sourceId)) {
        if (current.size <= 1) return prev; // Mindestens ein Plan bleibt aktiv
        current.delete(sourceId);
      } else {
        current.add(sourceId);
      }
      return current.size === allIds.length ? null : allIds.filter((id) => current.has(id));
    });
  };

  const sourceDisplayName = (src: CalendarSource): string => {
    const prof = findProfileForUntisSource(src.id, profiles);
    return (
      prof?.displayName ||
      prof?.name ||
      src.name.replace(/^webuntis\s+/i, '').replace(/^stundenplan\s+/i, '').trim() ||
      src.name
    );
  };

  const sourceSelectorTriggerLabel = useMemo(() => {
    if (untisSources.length === 0) return lang === 'de' ? 'Kein Plan' : 'No timetable';
    if (untisSources.length === 1) return sourceDisplayName(untisSources[0]);
    if (isAllSourcesSelected) {
      return lang === 'de' ? `Alle Pläne (${untisSources.length})` : `All (${untisSources.length})`;
    }
    if (activeSources.length === 1) return sourceDisplayName(activeSources[0]);
    return activeSources.map(sourceDisplayName).join(', ');
  }, [untisSources, isAllSourcesSelected, activeSources, lang, profiles]);

  // Zuordnung WebUntis-Quelle -> Profilnamen für Suche
  const sourceProfileNamesMap = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const prof of profiles) {
      const names = [prof.name, prof.displayName].filter((n): n is string => Boolean(n && n.trim()));
      for (const srcId of prof.assignedTimetableIds ?? []) {
        const existing = map.get(srcId) ?? [];
        existing.push(...names);
        map.set(srcId, existing);
      }
    }
    return map;
  }, [profiles]);

  const allSourceEvents = useMemo(
    () => events.filter((ev) => ev.sourceType === 'webuntis' && activeSourceIds.has(ev.sourceId)),
    [events, activeSourceIds]
  );

  const untisEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allSourceEvents;
    return allSourceEvents.filter((ev) => {
      if (matchesCalendarSearch(ev, q, sourceProfileNamesMap.get(ev.sourceId) ?? [])) return true;
      const extraText = [ev.meta?.originalRoom, ev.meta?.originalTeacher, ev.meta?.substText, ev.meta?.info]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return extraText.includes(q);
    });
  }, [allSourceEvents, searchQuery, sourceProfileNamesMap]);

  const filteredExtras = useMemo(
    () => webUntisData.filter((d) => activeSourceIds.has(d.sourceId)),
    [webUntisData, activeSourceIds]
  );

  const weekStart = useMemo(() => startOfIsoWeek(anchorDate), [anchorDate]);
  const fullWeekDays = useMemo(() => getWeekDays(weekStart), [weekStart]);
  const schoolDays = useMemo(() => fullWeekDays.slice(0, 5), [fullWeekDays]);
  const weekStartKey = toLocalDateKey(schoolDays[0]);
  const weekEndKey = toLocalDateKey(schoolDays[4]);
  const kwNumber = getIsoWeekNumber(weekStart);
  const todayKey = toLocalDateKey(new Date(nowMs));

  const isInActiveWeek = (dateStr: string) => dateStr >= weekStartKey && dateStr <= weekEndKey;

  const allHomeworks = useMemo<WebUntisHomeworkItem[]>(
    () => filteredExtras.flatMap((x) => x.homeworks).sort((a, b) => compareNewestFirst(a.dueDate, b.dueDate)),
    [filteredExtras]
  );
  const allExams = useMemo<WebUntisExamItem[]>(
    () => filteredExtras.flatMap((x) => x.exams).sort((a, b) => compareNewestFirst(a.examDate, b.examDate)),
    [filteredExtras]
  );
  const allMessages = useMemo<WebUntisMessageItem[]>(
    () =>
      filteredExtras
        .flatMap((x) => x.messages)
        .sort((a, b) => (b.sentDateTime ?? b.date).localeCompare(a.sentDateTime ?? a.date)),
    [filteredExtras]
  );
  const allAbsences = useMemo<WebUntisAbsenceItem[]>(
    () => filteredExtras.flatMap((x) => x.absences).sort((a, b) => b.startDate.localeCompare(a.startDate)),
    [filteredExtras]
  );
  const allClassbook = useMemo<WebUntisClassbookEntry[]>(
    () =>
      filteredExtras
        .flatMap((x) => x.classbookEntries)
        .sort((a, b) => `${b.date} ${b.time ?? ''}`.localeCompare(`${a.date} ${a.time ?? ''}`)),
    [filteredExtras]
  );

  const weekHomeworks = useMemo(
    () => allHomeworks.filter((h) => isInActiveWeek(h.dueDate)),
    [allHomeworks, weekStartKey, weekEndKey]
  );
  const weekExams = useMemo(
    () => allExams.filter((e) => isInActiveWeek(e.examDate)),
    [allExams, weekStartKey, weekEndKey]
  );
  const weekMessages = useMemo(
    () =>
      allMessages.filter(
        (m) => isInActiveWeek(m.date) || m.targetDates.some((td) => isInActiveWeek(td))
      ),
    [allMessages, weekStartKey, weekEndKey]
  );
  const weekAbsences = useMemo(
    () => allAbsences.filter((a) => a.startDate <= weekEndKey && a.endDate >= weekStartKey),
    [allAbsences, weekStartKey, weekEndKey]
  );
  const weekClassbook = useMemo(
    () => allClassbook.filter((c) => isInActiveWeek(c.date)),
    [allClassbook, weekStartKey, weekEndKey]
  );

  const { allHolidays, nextHoliday } = useMemo(
    () => extractHolidayInfo(filteredExtras, todayKey),
    [filteredExtras, todayKey]
  );

  const {
    sentMessages: allSentMessages,
    classServices: allClassServices,
    exemptions: allExemptions,
    newsOfDay,
    systemMessage,
    className: activeClassName,
  } = useMemo(() => extractSchoolExtras(filteredExtras), [filteredExtras]);

  const weekSentMessages = useMemo(
    () => allSentMessages.filter((m) => isInActiveWeek(m.date)),
    [allSentMessages, weekStartKey, weekEndKey]
  );

  const visibleClassServices = useMemo(
    () =>
      scopeFilter === 'week'
        ? allClassServices.filter((s) => s.startDate <= weekEndKey && s.endDate >= weekStartKey)
        : allClassServices,
    [allClassServices, scopeFilter, weekStartKey, weekEndKey]
  );

  const visibleExemptions = useMemo(
    () =>
      scopeFilter === 'week'
        ? allExemptions.filter((e) => e.startDate <= weekEndKey && e.endDate >= weekStartKey)
        : allExemptions,
    [allExemptions, scopeFilter, weekStartKey, weekEndKey]
  );

  const capabilities = useMemo(() => {
    const check = (key: keyof WebUntisSourceExtras['capabilities']) => {
      if (filteredExtras.length === 0) return 'unknown' as const;
      if (filteredExtras.some((x) => x.capabilities[key] === 'ok')) return 'ok' as const;
      if (filteredExtras.some((x) => x.capabilities[key] === 'forbidden')) return 'forbidden' as const;
      return 'unavailable' as const;
    };
    return {
      homeworks: check('homeworks'),
      exams: check('exams'),
      messages: check('messages'),
      absences: check('absences'),
      classbook: check('classbook'),
    };
  }, [filteredExtras]);

  // Kombinierte Suchtrefferliste (Stunden + Prüfungen + Hausaufgaben + Mitteilungen)
  const searchHits = useMemo<SearchHit[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const hits: SearchHit[] = [];

    const upcomingLessons = untisEvents
      .filter((ev) => new Date(ev.end || ev.start).getTime() >= nowMs - 86_400_000)
      .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
    const pastLessons = untisEvents
      .filter((ev) => new Date(ev.end || ev.start).getTime() < nowMs - 86_400_000)
      .sort((a, b) => new Date(b.start).getTime() - new Date(a.start).getTime());

    for (const ev of [...upcomingLessons, ...pastLessons].slice(0, 6)) {
      const start = new Date(ev.start);
      const dateText = start.toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: 'short' });
      const timeText = ev.allDay ? (lang === 'de' ? 'Ganztägig' : 'All day') : formatTimeShort(start);
      const parts = [dateText, timeText, ev.meta?.room, ev.meta?.teacher, calendarDisplayName(ev.sourceName)].filter(Boolean);
      hits.push({
        kind: 'lesson',
        id: `lesson-${ev.id}`,
        title: ev.meta?.subject || ev.title,
        subtitle: parts.join(' · '),
        color: ev.meta?.code === 'cancelled' ? '#e11d48' : ev.color || '#f59e0b',
        event: ev,
      });
    }

    for (const ex of allExams) {
      const hay = [ex.subject, ex.examType, ex.name, ex.text, ex.sourceName, ...ex.teachers, ...ex.rooms]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) continue;
      hits.push({
        kind: 'exam',
        id: `exam-${ex.id}`,
        title: `${ex.examType || (lang === 'de' ? 'Prüfung' : 'Exam')}: ${ex.subject}`,
        subtitle: `${formatShortDeDate(ex.examDate, locale)}${ex.name ? ` · ${ex.name}` : ''}`,
        color: '#d946ef',
        date: ex.examDate,
      });
    }

    for (const hw of allHomeworks) {
      const hay = [hw.subject, hw.text, hw.remark, hw.sourceName, ...hw.teachers]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) continue;
      hits.push({
        kind: 'homework',
        id: `hw-${hw.id}`,
        title: `HA ${hw.subject}: ${hw.text}`,
        subtitle: `${lang === 'de' ? 'Fällig' : 'Due'} ${formatShortDeDate(hw.dueDate, locale)}`,
        color: '#10b981',
        date: hw.dueDate,
      });
    }

    for (const m of allMessages) {
      const hay = [m.subject, m.body, m.sender, m.sourceName].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q)) continue;
      hits.push({
        kind: 'message',
        id: `msg-${m.id}`,
        title: m.subject,
        subtitle: `${formatShortDeDate(m.date, locale)}${m.sender ? ` · ${m.sender}` : ''}`,
        color: '#06b6d4',
        date: m.date,
      });
    }

    return hits;
  }, [searchQuery, untisEvents, allExams, allHomeworks, allMessages, nowMs, locale, lang]);

  const weekEventCount = useMemo(() => {
    const keys = new Set(schoolDays.map((d) => toLocalDateKey(d)));
    return untisEvents.filter((ev) => keys.has(toLocalDateKey(ev.start))).length;
  }, [untisEvents, schoolDays]);

  const exportSourceId = activeSources.length === 1 ? activeSources[0].id : 'all';
  const icsRelativeUrl = `/api/webuntis/${encodeURIComponent(exportSourceId)}/export.ics`;

  const liveFrameUrl = useMemo(() => {
    const single = activeSources[0] ?? untisSources[0];
    if (single?.url) {
      const base = /^https?:\/\//i.test(single.url)
        ? single.url.replace(/\/+$/, '')
        : `https://${single.url.replace(/\/+$/, '')}`;
      return single.school ? `${base}/WebUntis/?school=${encodeURIComponent(single.school)}` : base;
    }
    return DEFAULT_UNTIS_WEB_URL;
  }, [activeSources, untisSources]);

  const knownTeachers = useMemo(() => {
    const set = new Set<string>();
    for (const m of allMessages) {
      const s = (m.sender ?? '').trim();
      if (s && s.length <= 60) set.add(s);
    }
    for (const ev of untisEvents) {
      const t = ((ev as CalendarEvent & { teacher?: string }).teacher ?? '').trim();
      if (t && t.length <= 60) set.add(t);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, locale)).slice(0, 16);
  }, [allMessages, untisEvents, locale]);

  useContextualFab(
    untisSources.length > 0
      ? {
          id: 'webuntis-new-message',
          label: lang === 'de' ? 'Nachricht an Lehrer' : 'Message teacher',
          onClick: () => {
            toolbarDrawer?.close();
            setComposeCopied(false);
            setComposeMsgOpen(true);
          },
        }
      : null
  );

  const handleSync = async () => {
    setSyncing(true);
    try {
      await onSyncCalendars();
    } finally {
      setSyncing(false);
    }
  };

  const handleCopyIcsUrl = async () => {
    const fullUrl = `${window.location.origin}${icsRelativeUrl}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedIcs(true);
      window.setTimeout(() => setCopiedIcs(false), 2200);
    } catch {
      window.open(fullUrl, '_blank');
    }
  };

  const stepPeriod = (dir: -1 | 1) => {
    if (layout === 'day' || layout === 'profiles') {
      setAnchorDate((d) => addDays(d, dir));
    } else {
      setAnchorDate((d) => addDays(d, dir * 7));
    }
  };

  const jumpToday = () => {
    setAnchorDate(atLocalNoon(new Date()));
  };

  const modeLabel = (id: TimetableLayoutMode): string => {
    if (lang === 'de') {
      switch (id) {
        case 'week_matrix':
          return 'Woche Mo–Fr';
        case 'profiles':
          return 'Schüler / Profile';
        case 'day':
          return 'Tag';
      }
    }
    switch (id) {
      case 'week_matrix':
        return 'Week Mon–Fri';
      case 'profiles':
        return 'Students / Profiles';
      case 'day':
        return 'Day';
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
        label: d.toLocaleDateString(locale, { weekday: 'short', day: 'numeric', month: 'short' }),
        active: offset === 0,
      };
    });
  }, [anchorDate, locale]);

  const periodTitle = useMemo(() => {
    if (layout === 'day' || layout === 'profiles') {
      return anchorDate.toLocaleDateString(locale, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      });
    }
    const start = schoolDays[0];
    const end = schoolDays[4];
    const sameMonth = start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear();
    if (sameMonth) {
      const endFull = end.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
      return lang === 'de' ? `${start.getDate()}. – ${endFull}` : `${start.getDate()} – ${endFull}`;
    }
    const startStr = start.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
    const endStr = end.toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' });
    return `${startStr} – ${endStr}`;
  }, [layout, anchorDate, schoolDays, locale, lang]);

  const hasActiveSearch = searchQuery.trim().length > 0;
  const absenceLateCount = allAbsences.filter((a) => a.isLate).length;
  const lateCount = (scopeFilter === 'week' ? weekAbsences : allAbsences).filter((a) => a.isLate).length;
  const unexcusedCount = (scopeFilter === 'week' ? weekAbsences : allAbsences).filter(
    (a) => a.isExcused === false
  ).length;

  const visibleExams = scopeFilter === 'week' ? weekExams : allExams;
  const visibleHomeworks = (scopeFilter === 'week' ? weekHomeworks : allHomeworks).filter((h) =>
    hwStatusFilter === 'open' ? !h.completed : true
  );
  const visibleMessages =
    msgBox === 'sent'
      ? scopeFilter === 'week'
        ? weekSentMessages
        : allSentMessages
      : scopeFilter === 'week'
        ? weekMessages
        : allMessages;
  const visibleAbsences = scopeFilter === 'week' ? weekAbsences : allAbsences;
  const visibleClassbook = scopeFilter === 'week' ? weekClassbook : allClassbook;

  const showSourceBadgeOnCell = activeSources.length > 1;
  const activeFilterCount =
    (hasActiveSearch ? 1 : 0) +
    (!isAllSourcesSelected && untisSources.length > 1 ? 1 : 0) +
    (showLiveFrame ? 1 : 0);

  const selectedSourceIdForRanking = activeSources.length === 1 ? activeSources[0].id : 'ALL';

  // Gemeinsame Stundenplan-Auswahlliste (synchron genutzt im Portal-Dropdown & ToolbarDrawerPortal)
  const renderSourceSelectorList = (closeOnPick: boolean) => (
    <div className="space-y-1">
      {untisSources.length > 1 && (
        <button
          type="button"
          role="menuitemradio"
          aria-checked={isAllSourcesSelected}
          data-testid={closeOnPick ? 'timetable-source-all' : 'drawer-timetable-source-all'}
          onClick={() => {
            selectAllSources();
            if (closeOnPick) setSourceMenuOpen(false);
          }}
          className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-3 text-left text-xs font-semibold transition ${
            isAllSourcesSelected
              ? 'bg-amber-500/15 text-amber-300'
              : 'text-slate-200 hover:bg-slate-800/60'
          }`}
        >
          <span className="flex items-center gap-2">
            <Layers className="h-4 w-4 shrink-0 text-amber-400" />
            <span>
              {lang === 'de' ? `Alle Pläne (${untisSources.length})` : `All timetables (${untisSources.length})`}
            </span>
          </span>
          {isAllSourcesSelected && <Check className="h-3.5 w-3.5 shrink-0" />}
        </button>
      )}

      {untisSources.map((src) => {
        const included = activeSourceIds.has(src.id);
        const focusedOnly = !isAllSourcesSelected && activeSources.length === 1 && activeSources[0].id === src.id;
        const prof = findProfileForUntisSource(src.id, profiles);
        const color = prof?.color || src.color || '#f59e0b';
        const label = sourceDisplayName(src);
        return (
          <div
            key={src.id}
            className={`flex min-h-[44px] items-center rounded-xl border transition ${
              focusedOnly
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                : included
                  ? 'border-slate-800/70 bg-slate-950/60 text-slate-200'
                  : 'border-slate-800/40 bg-slate-950/25 text-slate-500 opacity-70'
            }`}
          >
            {untisSources.length > 1 && (
              <button
                type="button"
                data-testid={closeOnPick ? `timetable-source-toggle-${src.id}` : `drawer-timetable-source-toggle-${src.id}`}
                onClick={() => toggleSourceInSelection(src.id)}
                aria-label={
                  included
                    ? lang === 'de'
                      ? `${label} ausblenden`
                      : `Hide ${label}`
                    : lang === 'de'
                      ? `${label} einblenden`
                      : `Show ${label}`
                }
                aria-pressed={included}
                className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-l-xl"
              >
                <span
                  className="flex h-4 w-4 items-center justify-center rounded-md border transition"
                  style={{
                    backgroundColor: included ? color : 'transparent',
                    borderColor: color,
                  }}
                >
                  {included && <Check className="h-3 w-3 text-slate-950" />}
                </span>
              </button>
            )}
            <button
              type="button"
              data-testid={closeOnPick ? `timetable-source-focus-${src.id}` : `drawer-timetable-source-focus-${src.id}`}
              onClick={() => {
                focusSingleSource(src.id);
                if (closeOnPick) setSourceMenuOpen(false);
              }}
              className={`flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-2 pr-3 text-left text-xs font-semibold ${
                untisSources.length > 1 ? 'pl-1' : 'pl-3'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2">
                {untisSources.length === 1 && (
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
                )}
                <span className="truncate">{label}</span>
              </span>
              {src.className && (
                <span className="shrink-0 font-mono text-[10px] text-slate-400">{src.className}</span>
              )}
              {src.error && (
                <span className="shrink-0 font-mono text-[10px] text-rose-400" title={src.error}>
                  !
                </span>
              )}
            </button>
          </div>
        );
      })}
    </div>
  );

  // Portal-Such-Popover
  const searchPopoverPortal =
    searchOpen &&
    createPortal(
      <div
        ref={searchPanelRef}
        role="dialog"
        aria-label={lang === 'de' ? 'Stundenplan-Suche' : 'Timetable search'}
        data-testid="timetable-search-popover"
        style={
          searchPos
            ? { position: 'fixed', left: `${searchPos.left}px`, top: `${searchPos.top}px`, zIndex: 70 }
            : { position: 'fixed', left: '-9999px', top: '0px', zIndex: 70 }
        }
        className="np-card w-[min(370px,calc(100vw-24px))] space-y-2.5 rounded-2xl p-3 shadow-xl"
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
                ? 'Fach, Lehrkraft, Raum, Hausaufgabe, Prüfung…'
                : 'Subject, teacher, room, homework, exam…'
            }
            data-testid="timetable-search-input"
            className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-950 py-2 pr-11 pl-9 text-xs text-slate-100 placeholder-slate-500 focus:border-amber-500/60 focus:outline-none"
          />
          {hasActiveSearch && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                searchInputRef.current?.focus();
              }}
              aria-label={lang === 'de' ? 'Suche löschen' : 'Clear search'}
              data-testid="timetable-search-clear"
              className="absolute right-0.5 inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl text-slate-400 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {hasActiveSearch ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between px-1 text-[11px] font-medium text-slate-400 tabular-nums">
              <span data-testid="timetable-search-count">
                {searchHits.length}{' '}
                {lang === 'de' ? 'Treffer' : searchHits.length === 1 ? 'match' : 'matches'}
              </span>
              <span className="text-[10px] text-slate-500">ESC</span>
            </div>
            {searchHits.length === 0 ? (
              <p
                data-testid="timetable-search-empty"
                className="rounded-xl border border-dashed border-slate-800 px-3 py-4 text-center text-xs text-slate-400"
              >
                {lang === 'de' ? 'Keine passenden Einträge gefunden.' : 'No matching entries found.'}
              </p>
            ) : (
              <div className="max-h-[260px] space-y-1 overflow-y-auto" data-testid="timetable-search-results">
                {searchHits.slice(0, 10).map((hit) => (
                  <button
                    key={hit.id}
                    type="button"
                    data-testid="timetable-search-hit"
                    onClick={() => {
                      if (hit.kind === 'lesson') {
                        setSubTab('timetable');
                        setAnchorDate(atLocalNoon(new Date(hit.event.start)));
                        setInspectedEvent(hit.event);
                      } else if (hit.kind === 'exam' || hit.kind === 'homework') {
                        setSubTab('exams_hw');
                        setScopeFilter('all');
                      } else {
                        setSubTab('messages');
                        setScopeFilter('all');
                      }
                      setSearchOpen(false);
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl border border-slate-800/80 bg-slate-950/60 px-2.5 py-1.5 text-left transition hover:border-amber-500/40"
                  >
                    <span
                      className="h-7 w-1 shrink-0 rounded-full"
                      style={{ backgroundColor: hit.color }}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-semibold text-slate-100">{hit.title}</div>
                      <div className="truncate text-[10.5px] text-slate-400 tabular-nums">{hit.subtitle}</div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <p className="px-1 text-[11px] text-slate-400">
            {lang === 'de'
              ? 'Tippe zum Filtern nach Fach, Lehrkraft, Raum, Vertretung, Hausaufgabe oder Kind.'
              : 'Type to filter by subject, teacher, room, substitution, homework or student.'}
          </p>
        )}
      </div>,
      document.body
    );

  // Portal-Ansichts-Dropdown (Woche Mo–Fr / Schüler / Profile / Tag)
  const viewDropdownPortal =
    viewMenuOpen &&
    createPortal(
      <div
        ref={viewPanelRef}
        role="menu"
        data-testid="timetable-view-dropdown-menu"
        style={
          viewMenuPos
            ? { position: 'fixed', left: `${viewMenuPos.left}px`, top: `${viewMenuPos.top}px`, zIndex: 70 }
            : { position: 'fixed', left: '-9999px', top: '0px', zIndex: 70 }
        }
        className="np-card min-w-[190px] space-y-0.5 rounded-2xl p-1.5 shadow-xl"
      >
        {TIMETABLE_VIEW_MODES.map(({ id, icon: Icon }) => {
          const active = layout === id && subTab === 'timetable';
          return (
            <button
              key={id}
              type="button"
              role="menuitemradio"
              aria-checked={active}
              data-testid={`timetable-mode-${id}`}
              onClick={() => {
                setLayout(id);
                setSubTab('timetable');
                setShowLiveFrame(false);
                setViewMenuOpen(false);
              }}
              className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-3 text-left text-xs font-semibold transition ${
                active ? 'bg-amber-500/15 text-amber-300' : 'text-slate-200 hover:bg-slate-800/60'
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
    );

  // Portal-Dropdown zur Stundenplan-Auswahl (Alle / einzelne / mehrere Kinder)
  const sourceDropdownPortal =
    sourceMenuOpen &&
    createPortal(
      <div
        ref={sourcePanelRef}
        role="menu"
        aria-label={lang === 'de' ? 'Stundenpläne auswählen' : 'Select timetables'}
        data-testid="timetable-source-dropdown-menu"
        style={
          sourceMenuPos
            ? { position: 'fixed', left: `${sourceMenuPos.left}px`, top: `${sourceMenuPos.top}px`, zIndex: 70 }
            : { position: 'fixed', left: '-9999px', top: '0px', zIndex: 70 }
        }
        className="np-card w-[min(280px,calc(100vw-24px))] space-y-1.5 rounded-2xl p-2 shadow-xl"
      >
        <div className="px-1.5 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
          {lang === 'de' ? 'Stundenpläne einblenden' : 'Visible timetables'}
        </div>
        {untisSources.length === 0 ? (
          <p className="px-2 py-3 text-xs text-slate-400">
            {lang === 'de' ? 'Keine WebUntis-Pläne freigeschaltet.' : 'No WebUntis timetables enabled.'}
          </p>
        ) : (
          renderSourceSelectorList(true)
        )}
      </div>,
      document.body
    );

  // Portal für Fehlzeiten- & Ranking-Popover
  const absencesPopoverPortal =
    showAbsences &&
    createPortal(
      <div
        ref={absencesPanelRef}
        data-testid="absences-popover"
        style={
          absencesPos
            ? { position: 'fixed', left: `${absencesPos.left}px`, top: `${absencesPos.top}px`, zIndex: 70 }
            : { position: 'fixed', left: '-9999px', top: '0px', zIndex: 70 }
        }
        className="w-[min(780px,calc(100vw-24px))] max-h-[calc(100dvh-24px)] overflow-y-auto shadow-2xl shadow-black/40"
      >
        <SchoolRankingCard
          sources={sources}
          webUntisData={webUntisData}
          weekStartKey={weekStartKey}
          weekEndKey={weekEndKey}
          kwNumber={kwNumber}
          todayKey={todayKey}
          selectedSourceId={selectedSourceIdForRanking}
          onSelectSource={(id) => {
            if (id === 'ALL') selectAllSources();
            else setSelectedSourceIds([id]);
          }}
          onOpenClassbook={(id) => {
            setSelectedSourceIds([id]);
            setScopeFilter('all');
            setSubTab('classbook');
            setShowAbsences(false);
          }}
          onClose={() => setShowAbsences(false)}
        />
      </div>,
      document.body
    );

  const pillRadius = isCardTabs ? 'rounded-full' : 'rounded-lg';

  return (
    <div className={isCardBoardFullHeight ? 'oh-fill-view' : 'space-y-4'}>
      {searchPopoverPortal}
      {viewDropdownPortal}
      {sourceDropdownPortal}
      {absencesPopoverPortal}

      {/* Rechts-Drawer im Card-Board-Modus: synchronisierter Filter-State, Suche, Sync & WebUntis-Aktionen */}
      {isCardTabs && (
        <ToolbarDrawerPortal
          title={lang === 'de' ? 'Stundenplan & Filter' : 'Timetable & Filters'}
          badgeCount={activeFilterCount}
        >
          <div className="oh-toolbar-drawer-section">
            <div className="oh-toolbar-drawer-label">{lang === 'de' ? 'Suche' : 'Search'}</div>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={lang === 'de' ? 'Fach, Lehrkraft, Raum…' : 'Subject, teacher, room…'}
                data-testid="drawer-timetable-search"
                className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-slate-950 py-1.5 pr-8 pl-8 text-xs text-slate-100 placeholder-slate-500 focus:border-amber-500/50 focus:outline-none"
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
              <button
                type="button"
                onClick={() => void handleSync()}
                disabled={syncing}
                data-testid="drawer-timetable-sync"
                className="oh-shell-touch inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-3.5 text-xs font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-60"
              >
                <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
                <span>
                  {syncing
                    ? lang === 'de'
                      ? 'Synchronisiere…'
                      : 'Syncing…'
                    : lang === 'de'
                      ? 'WebUntis synchronisieren'
                      : 'Sync WebUntis'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowLiveFrame((v) => !v);
                  toolbarDrawer?.close();
                }}
                className={`oh-shell-touch inline-flex w-full items-center justify-center gap-2 rounded-xl border px-3.5 text-xs font-semibold transition ${
                  showLiveFrame
                    ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                    : 'border-slate-800 bg-slate-950 text-slate-200 hover:border-slate-600'
                }`}
              >
                <Globe className="h-4 w-4" />
                <span>{showLiveFrame ? (lang === 'de' ? 'Zurück zum Hub' : 'Back to Hub') : 'Untis Web'}</span>
              </button>

              {untisSources.length > 0 && (
                <div className="grid grid-cols-2 gap-2">
                  <a
                    href={icsRelativeUrl}
                    download
                    className="oh-shell-touch inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950 px-3 text-xs font-medium text-slate-200 hover:border-slate-600"
                  >
                    <Download className="h-3.5 w-3.5 text-amber-400" />
                    <span>.ICS</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleCopyIcsUrl()}
                    className="oh-shell-touch inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950 px-3 text-xs font-medium text-slate-200 hover:border-slate-600"
                  >
                    {copiedIcs ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedIcs ? 'OK' : 'Abo-URL'}</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {untisSources.length > 0 && (
            <div className="oh-toolbar-drawer-section">
              <div className="oh-toolbar-drawer-label">{lang === 'de' ? 'Stundenpläne' : 'Timetables'}</div>
              {renderSourceSelectorList(false)}
            </div>
          )}
        </ToolbarDrawerPortal>
      )}

      {/* ═══ STEUERZEILE IM KALENDER-STIL ═══ */}
      <div
        className="flex shrink-0 flex-wrap items-center justify-between gap-2"
        data-testid="timetable-command-bar"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {/* < Heute > */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              data-testid="week-prev"
              onClick={() => stepPeriod(-1)}
              aria-label={lang === 'de' ? 'Vorheriger Zeitraum' : 'Previous period'}
              className={`inline-flex h-[44px] w-[44px] items-center justify-center ${pillRadius} border border-slate-800/60 bg-slate-900/70 text-slate-300 transition hover:border-amber-500/40`}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={jumpToday}
              title={lang === 'de' ? 'Heute' : 'Today'}
              className={`inline-flex min-h-[44px] items-center gap-1.5 ${pillRadius} border border-slate-800/60 bg-slate-900/70 px-3 text-xs font-semibold text-slate-200 transition hover:border-amber-500/40`}
            >
              <CalendarDays className="h-4 w-4 text-slate-400" />
              <span>{lang === 'de' ? 'Heute' : 'Today'}</span>
            </button>
            <button
              type="button"
              data-testid="week-next"
              onClick={() => stepPeriod(1)}
              aria-label={lang === 'de' ? 'Nächster Zeitraum' : 'Next period'}
              className={`inline-flex h-[44px] w-[44px] items-center justify-center ${pillRadius} border border-slate-800/60 bg-slate-900/70 text-slate-300 transition hover:border-amber-500/40`}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          {/* KW-Pills (Woche Mo–Fr) oder Tages-Pills (Schüler / Profile & Tag) */}
          {layout === 'week_matrix' &&
            kwPills.map((pill) => (
              <button
                key={pill.date.toISOString()}
                type="button"
                onClick={() => setAnchorDate(pill.date)}
                data-testid={pill.active ? 'timetable-kw-active' : undefined}
                className={`min-h-[44px] ${pillRadius} px-3 text-xs font-semibold tabular-nums transition ${
                  pill.active
                    ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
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
                className={`min-h-[44px] ${pillRadius} px-3 text-xs font-semibold transition ${
                  pill.active
                    ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                    : 'text-slate-400 hover:bg-slate-800/40 hover:text-slate-100'
                }`}
              >
                {pill.label}
              </button>
            ))}

          {/* Portal-Ansichts-Dropdown (Woche Mo–Fr / Schüler / Profile / Tag) */}
          <button
            ref={viewTriggerRef}
            type="button"
            onClick={() => {
              setSearchOpen(false);
              setSourceMenuOpen(false);
              setViewMenuOpen((v) => !v);
            }}
            aria-haspopup="menu"
            aria-expanded={viewMenuOpen}
            data-testid="timetable-view-dropdown-trigger"
            className={`inline-flex min-h-[44px] items-center gap-1.5 ${pillRadius} border border-slate-800/60 bg-slate-900/70 px-3.5 text-xs font-semibold text-slate-100 transition hover:border-amber-500/40`}
          >
            <span>{modeLabel(layout)}</span>
            <ChevronDown className={`h-3.5 w-3.5 text-slate-400 transition ${viewMenuOpen ? 'rotate-180' : ''}`} />
          </button>

          {/* Portal-Dropdown zur Stundenplan-Auswahl direkt neben dem Ansichts-Umschalter */}
          {untisSources.length > 0 && (
            <button
              ref={sourceTriggerRef}
              type="button"
              onClick={() => {
                setViewMenuOpen(false);
                setSearchOpen(false);
                setSourceMenuOpen((v) => !v);
              }}
              aria-haspopup="menu"
              aria-expanded={sourceMenuOpen}
              data-testid="timetable-source-dropdown-trigger"
              className={`inline-flex min-h-[44px] min-w-[44px] max-w-[210px] items-center gap-1.5 ${pillRadius} border px-3 text-xs font-semibold transition ${
                !isAllSourcesSelected || sourceMenuOpen
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                  : 'border-slate-800/60 bg-slate-900/70 text-slate-100 hover:border-amber-500/40'
              }`}
            >
              <GraduationCap className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span className="truncate">{sourceSelectorTriggerLabel}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition ${sourceMenuOpen ? 'rotate-180' : ''}`}
              />
            </button>
          )}

          {/* Lupen-Suchfunktion (>= 44×44 px) direkt daneben */}
          <div className="inline-flex items-center gap-1">
            <button
              ref={searchTriggerRef}
              type="button"
              onClick={() => {
                setViewMenuOpen(false);
                setSourceMenuOpen(false);
                setSearchOpen((v) => !v);
              }}
              aria-haspopup="dialog"
              aria-expanded={searchOpen}
              aria-label={lang === 'de' ? 'Stundenplan suchen' : 'Search timetable'}
              title={lang === 'de' ? 'Stundenplan suchen' : 'Search timetable'}
              data-testid="timetable-search-trigger"
              className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 ${pillRadius} border px-2.5 text-xs font-semibold transition ${
                hasActiveSearch || searchOpen
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                  : 'border-slate-800/60 bg-slate-900/70 text-slate-300 hover:border-amber-500/40 hover:text-slate-100'
              }`}
            >
              <Search className="h-4 w-4 shrink-0" />
              {hasActiveSearch && (
                <span className="max-w-[110px] truncate text-[11px]" data-testid="timetable-search-active-label">
                  {searchQuery.trim()} ({searchHits.length})
                </span>
              )}
            </button>
            {hasActiveSearch && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label={lang === 'de' ? 'Suche zurücksetzen' : 'Clear search'}
                data-testid="timetable-search-reset-chip"
                className={`inline-flex h-[44px] w-[44px] items-center justify-center ${pillRadius} border border-slate-800/60 bg-slate-900/70 text-slate-400 transition hover:border-rose-500/40 hover:text-rose-300`}
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Rechts: Zeitraumtitel + Ferien-Badge (+ Sync außerhalb Card Board) */}
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {nextHoliday && (
            <SwissBadge tone={nextHoliday.isActiveNow ? 'emerald' : 'neon'}>
              <Palmtree className="h-3 w-3" />
              {nextHoliday.isActiveNow
                ? nextHoliday.holiday.name
                : `${nextHoliday.holiday.name} · ${nextHoliday.daysUntil}T`}
            </SwissBadge>
          )}
          {activeClassName && <SwissBadge tone="neutral">{activeClassName}</SwissBadge>}
          <h2
            data-testid="timetable-period-title"
            className="truncate text-sm font-semibold tracking-tight text-slate-200 sm:text-base"
          >
            {periodTitle}
          </h2>
          {!isCardTabs && (
            <>
              <button
                type="button"
                onClick={() => setShowLiveFrame((v) => !v)}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors ${
                  showLiveFrame
                    ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                    : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-600 hover:text-slate-100'
                }`}
              >
                <Globe className="h-3.5 w-3.5" />
                <span>{showLiveFrame ? 'Hub' : 'Untis Web'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleSync()}
                disabled={syncing}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>Sync</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* ═══ SEKUNDÄRLEISTE: SUB-TABS + FEHLZEITEN-LINK ═══ */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        {!showLiveFrame ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                {
                  id: 'timetable',
                  label: lang === 'de' ? 'Wochenplan' : 'Timetable',
                  icon: CalendarIcon,
                  badge: 0,
                },
                {
                  id: 'exams_hw',
                  label: lang === 'de' ? 'Prüfungen & HA' : 'Exams & HW',
                  icon: Award,
                  badge:
                    scopeFilter === 'week'
                      ? weekExams.length + weekHomeworks.length
                      : allExams.length + allHomeworks.length,
                },
                {
                  id: 'messages',
                  label: lang === 'de' ? 'Mitteilungen' : 'Messages',
                  icon: Mail,
                  badge: scopeFilter === 'week' ? weekMessages.length : allMessages.length,
                },
                {
                  id: 'classbook',
                  label: lang === 'de' ? 'Klassenbuch' : 'Classbook',
                  icon: UserCheck,
                  badge:
                    scopeFilter === 'week'
                      ? weekAbsences.length + weekClassbook.length
                      : allAbsences.length + allClassbook.length,
                },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = subTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSubTab(item.id)}
                  className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition ${
                    active
                      ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                      : 'border-slate-800/70 bg-slate-900/50 text-slate-400 hover:border-slate-700 hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{item.label}</span>
                  {item.badge > 0 && (
                    <span className="rounded-md bg-slate-950/70 px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}

            {subTab !== 'timetable' && (
              <div className="inline-flex rounded-xl border border-slate-800 bg-slate-900 font-mono text-[10px] font-medium">
                <button
                  type="button"
                  onClick={() => setScopeFilter('week')}
                  className={`min-h-[44px] rounded-l-xl px-2.5 tracking-wider uppercase transition-colors ${
                    scopeFilter === 'week'
                      ? 'bg-amber-500 font-semibold text-slate-950'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {lang === 'de' ? `KW ${kwNumber}` : `W${kwNumber}`}
                </button>
                <button
                  type="button"
                  onClick={() => setScopeFilter('all')}
                  className={`min-h-[44px] rounded-r-xl border-l border-slate-800 px-2.5 tracking-wider uppercase transition-colors ${
                    scopeFilter === 'all'
                      ? 'bg-amber-500 font-semibold text-slate-950'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {lang === 'de' ? 'Schuljahr' : 'School year'}
                </button>
              </div>
            )}
          </div>
        ) : (
          <div />
        )}

        {untisSources.length > 0 && (
          <button
            ref={absencesTriggerRef}
            type="button"
            data-testid="absences-link"
            aria-expanded={showAbsences}
            onClick={() => setShowAbsences((v) => !v)}
            title={
              lang === 'de'
                ? 'Fehlzeiten, Verspätungen & Ranking'
                : 'Absences, tardiness & ranking'
            }
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors ${
              showAbsences
                ? 'border-amber-400 bg-amber-500/15 text-amber-300'
                : 'border-transparent text-slate-400 hover:border-slate-700 hover:text-slate-100'
            }`}
          >
            <UserCheck className="h-3.5 w-3.5" />
            <span className="underline decoration-dotted underline-offset-4">
              {lang === 'de' ? 'Fehlzeiten' : 'Absences'}
            </span>
            <span className="rounded-md border border-slate-800 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums">
              {absenceLateCount}× {lang === 'de' ? 'spät' : 'late'}
            </span>
          </button>
        )}
      </div>

      {/* ═══ HAUPTBEREICH ═══ */}
      {showLiveFrame ? (
        <div className="flex-[1_0_auto] overflow-hidden rounded-2xl border border-slate-800 bg-slate-950">
          <iframe title="Untis Timetable" src={liveFrameUrl} className="h-full min-h-[65vh] w-full border-0" />
        </div>
      ) : subTab === 'timetable' ? (
        <div className="flex flex-[1_0_auto] flex-col gap-2">
          {/* Kompakte Schul-Mitteilung des Tages */}
          {layout !== 'day' && (systemMessage || newsOfDay.length > 0) && (
            <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3.5 py-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold tracking-wider text-amber-300 uppercase">
                <Megaphone className="h-3.5 w-3.5 shrink-0" />
                {lang === 'de' ? 'Schwarzes Brett' : 'School News'}
              </span>
              {systemMessage && <span className="truncate text-slate-200">{systemMessage}</span>}
              {newsOfDay.slice(0, 2).map((n) => (
                <span key={n.id} className="truncate text-slate-300">
                  <strong className="text-slate-100">{n.subject}:</strong> {n.text}
                </span>
              ))}
            </div>
          )}

          {layout === 'week_matrix' && (
            <TimetableWeekMatrixGrid
              schoolDays={schoolDays}
              kwNumber={kwNumber}
              events={untisEvents}
              activeSources={activeSources}
              profiles={profiles}
              homeworks={allHomeworks}
              exams={allExams}
              absences={allAbsences}
              classbook={allClassbook}
              duties={allClassServices}
              holidays={allHolidays}
              nowMs={nowMs}
              lang={lang === 'de' ? 'de' : 'en'}
              isFullHeight={isCardBoardFullHeight}
              onSelectEvent={setInspectedEvent}
              onOpenExamsHw={() => setSubTab('exams_hw')}
              onOpenClassbook={() => setSubTab('classbook')}
            />
          )}

          {layout === 'profiles' && (
            <TimetableProfileColumnsView
              day={anchorDate}
              events={untisEvents}
              sources={activeSources}
              webUntisData={filteredExtras}
              profiles={profiles}
              homeworks={allHomeworks}
              nowMs={nowMs}
              lang={lang === 'de' ? 'de' : 'en'}
              onSelectEvent={setInspectedEvent}
              onOpenExamsHw={() => setSubTab('exams_hw')}
            />
          )}

          {layout === 'day' && (
            <TimetableDayView
              day={anchorDate}
              events={untisEvents}
              profiles={profiles}
              homeworks={allHomeworks}
              exams={allExams}
              messages={allMessages}
              absences={allAbsences}
              holidays={allHolidays}
              newsOfDay={newsOfDay}
              systemMessage={systemMessage}
              showSourceBadge={showSourceBadgeOnCell}
              nowMs={nowMs}
              lang={lang === 'de' ? 'de' : 'en'}
              onSelectEvent={setInspectedEvent}
              onOpenExamsHw={() => setSubTab('exams_hw')}
              onOpenMessages={() => setSubTab('messages')}
              onOpenClassbook={() => setSubTab('classbook')}
            />
          )}
        </div>
      ) : (
        <div>
          {/* ═══ TAB 2: PRÜFUNGEN & HAUSAUFGABEN ═══ */}
          {subTab === 'exams_hw' && (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
              <SwissSection
                title={`${lang === 'de' ? 'Prüfungen & Klassenarbeiten' : 'Exams & Tests'} (${visibleExams.length})`}
                icon={<Award className="h-4 w-4 text-fuchsia-400" />}
                noPadding
              >
                {capabilities.exams === 'forbidden' && (
                  <div className="flex items-start gap-2 border-b border-slate-800 bg-slate-950 p-4 text-xs text-amber-400">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      {lang === 'de'
                        ? 'Die Schule hat den Prüfungs-Endpunkt für dieses Konto nicht freigegeben.'
                        : 'Exams endpoint restricted by school.'}
                    </span>
                  </div>
                )}

                {visibleExams.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    <div>
                      {lang === 'de'
                        ? scopeFilter === 'week'
                          ? `Keine Prüfungen in KW ${kwNumber}.`
                          : 'Keine Prüfungen vorhanden.'
                        : 'No exams in the selected range.'}
                    </div>
                    {scopeFilter === 'week' && allExams.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setScopeFilter('all')}
                        className="mt-3 min-h-[44px] rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-1.5 font-mono text-[11px] font-medium text-amber-400 hover:bg-amber-500/20"
                      >
                        {lang === 'de'
                          ? `Alle ${allExams.length} im Schuljahr anzeigen`
                          : `Show all ${allExams.length}`}
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800">
                    {visibleExams.map((ex) => {
                      const examDone = isExamDone(ex, todayKey);
                      return (
                        <div
                          key={ex.id}
                          data-testid="exam-row"
                          data-done={examDone ? 'true' : 'false'}
                          className={`border-l-2 p-4 ${
                            examDone ? 'border-l-slate-700 opacity-60' : 'border-l-fuchsia-400'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              {examDone && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />}
                              <SwissBadge tone={examDone ? 'neutral' : 'exam'}>{ex.examType || 'Prüfung'}</SwissBadge>
                              <span
                                className={`text-sm font-semibold ${
                                  examDone ? 'text-slate-500 line-through' : 'text-slate-100'
                                }`}
                              >
                                {ex.subject}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              {ex.grade && <SwissBadge tone="emerald">Note {ex.grade}</SwissBadge>}
                              <span className="font-mono text-xs text-slate-400 tabular-nums">
                                {formatFullDeDate(ex.examDate, locale)}
                              </span>
                            </div>
                          </div>
                          {(ex.name || ex.text) && (
                            <p className="mt-2 text-xs text-slate-300">
                              {ex.name}
                              {ex.name && ex.text ? ' — ' : ''}
                              {ex.text}
                            </p>
                          )}
                          <div className="mt-2 flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-500 tabular-nums">
                            {ex.startTime && (
                              <span className="inline-flex items-center gap-1">
                                <Clock className="h-3 w-3" /> {ex.startTime}
                                {ex.endTime ? `–${ex.endTime}` : ''}
                              </span>
                            )}
                            {ex.rooms.length > 0 && <span>R {ex.rooms.join(', ')}</span>}
                            {ex.teachers.length > 0 && <span>{ex.teachers.join(', ')}</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </SwissSection>

              <SwissSection
                title={`${lang === 'de' ? 'Hausaufgaben' : 'Homeworks'} (${visibleHomeworks.length})`}
                icon={<ClipboardList className="h-4 w-4 text-emerald-400" />}
                noPadding
                action={
                  <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950 font-mono text-[10px]">
                    <button
                      type="button"
                      onClick={() => setHwStatusFilter('all')}
                      className={`min-h-[36px] rounded-l-lg px-2.5 uppercase ${
                        hwStatusFilter === 'all' ? 'bg-amber-500 font-semibold text-slate-950' : 'text-slate-400'
                      }`}
                    >
                      {lang === 'de' ? 'Alle' : 'All'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setHwStatusFilter('open')}
                      className={`min-h-[36px] rounded-r-lg border-l border-slate-800 px-2.5 uppercase ${
                        hwStatusFilter === 'open' ? 'bg-amber-500 font-semibold text-slate-950' : 'text-slate-400'
                      }`}
                    >
                      {lang === 'de' ? 'Offen' : 'Open'}
                    </button>
                  </div>
                }
              >
                {visibleHomeworks.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    <div>
                      {lang === 'de'
                        ? scopeFilter === 'week'
                          ? `Keine Hausaufgaben in KW ${kwNumber}.`
                          : 'Keine Hausaufgaben im gewählten Filter.'
                        : 'No homeworks matching the filter.'}
                    </div>
                    {scopeFilter === 'week' && allHomeworks.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setScopeFilter('all')}
                        className="mt-3 min-h-[44px] rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-1.5 font-mono text-[11px] font-medium text-amber-400 hover:bg-amber-500/20"
                      >
                        {lang === 'de'
                          ? `Alle ${allHomeworks.length} im Schuljahr anzeigen`
                          : `Show all ${allHomeworks.length}`}
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800">
                    {visibleHomeworks.map((hw) => {
                      const isOverdue = !hw.completed && hw.dueDate < todayKey;
                      const isDueToday = hw.dueDate === todayKey;
                      return (
                        <div
                          key={hw.id}
                          data-testid="homework-row"
                          data-done={hw.completed ? 'true' : 'false'}
                          className={`border-l-2 p-4 ${
                            hw.completed
                              ? 'border-l-slate-700 opacity-60'
                              : isOverdue
                                ? 'border-l-rose-500'
                                : isDueToday
                                  ? 'border-l-amber-400'
                                  : 'border-l-emerald-400'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              {hw.completed && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />}
                              <span
                                className={`text-sm font-semibold ${
                                  hw.completed ? 'text-slate-500 line-through' : 'text-slate-100'
                                }`}
                              >
                                {hw.subject}
                              </span>
                            </div>
                            <SwissBadge
                              tone={hw.completed ? 'neutral' : isOverdue ? 'danger' : isDueToday ? 'gold' : 'emerald'}
                            >
                              {formatFullDeDate(hw.dueDate, locale)}
                            </SwissBadge>
                          </div>
                          <p
                            className={`mt-2 whitespace-pre-wrap text-xs ${
                              hw.completed ? 'text-slate-500 line-through' : 'text-slate-300'
                            }`}
                          >
                            {hw.text}
                          </p>
                          {hw.remark && <p className="mt-1 text-[11px] text-amber-400">Hinweis: {hw.remark}</p>}
                          <div className="mt-2 flex flex-wrap items-center gap-3 font-mono text-[10px] text-slate-500">
                            {hw.teachers.length > 0 && <span>{hw.teachers.join(', ')}</span>}
                            {hw.date && <span>AUFGEGEBEN {formatShortDeDate(hw.date, locale)}</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </SwissSection>
            </div>
          )}

          {/* ═══ TAB 3: MITTEILUNGEN ═══ */}
          {subTab === 'messages' && (
            <SwissSection
              title={`${
                msgBox === 'sent'
                  ? lang === 'de'
                    ? 'Gesendete Mitteilungen'
                    : 'Sent Messages'
                  : lang === 'de'
                    ? 'Mitteilungen der Klassenlehrer & Schule'
                    : 'Teacher & School Messages'
              } (${visibleMessages.length})`}
              icon={
                msgBox === 'sent' ? <Send className="h-4 w-4 text-amber-400" /> : <Mail className="h-4 w-4 text-cyan-400" />
              }
              noPadding
              action={
                <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950 font-mono text-[10px]">
                  <button
                    type="button"
                    onClick={() => setMsgBox('incoming')}
                    className={`min-h-[36px] rounded-l-lg px-2.5 uppercase transition-colors ${
                      msgBox === 'incoming'
                        ? 'bg-amber-500 font-semibold text-slate-950'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {lang === 'de' ? 'Posteingang' : 'Inbox'}
                    {(scopeFilter === 'week' ? weekMessages.length : allMessages.length) > 0
                      ? ` (${scopeFilter === 'week' ? weekMessages.length : allMessages.length})`
                      : ''}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMsgBox('sent')}
                    className={`min-h-[36px] rounded-r-lg border-l border-slate-800 px-2.5 uppercase transition-colors ${
                      msgBox === 'sent'
                        ? 'bg-amber-500 font-semibold text-slate-950'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {lang === 'de' ? 'Gesendet' : 'Sent'}
                    {(scopeFilter === 'week' ? weekSentMessages.length : allSentMessages.length) > 0
                      ? ` (${scopeFilter === 'week' ? weekSentMessages.length : allSentMessages.length})`
                      : ''}
                  </button>
                </div>
              }
            >
              {visibleMessages.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  <div>
                    {lang === 'de'
                      ? scopeFilter === 'week'
                        ? `Keine Mitteilungen in KW ${kwNumber}.`
                        : 'Keine Mitteilungen vorhanden.'
                      : 'No messages in this period.'}
                  </div>
                  {scopeFilter === 'week' && (msgBox === 'sent' ? allSentMessages.length : allMessages.length) > 0 && (
                    <button
                      type="button"
                      onClick={() => setScopeFilter('all')}
                      className="mt-3 min-h-[44px] rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-1.5 font-mono text-[11px] font-medium text-amber-400 hover:bg-amber-500/20"
                    >
                      {lang === 'de'
                        ? `Alle ${msgBox === 'sent' ? allSentMessages.length : allMessages.length} im Schuljahr anzeigen`
                        : `Show all ${msgBox === 'sent' ? allSentMessages.length : allMessages.length}`}
                    </button>
                  )}
                </div>
              ) : (
                <div className="divide-y divide-slate-800">
                  {visibleMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`p-5 ${
                        msg.isReadConfirmation
                          ? 'border-l-2 border-l-amber-400 bg-slate-950/60'
                          : msg.unread
                            ? 'border-l-2 border-l-cyan-400 bg-slate-950/60'
                            : ''
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          {msg.isReadConfirmation && <SwissBadge tone="gold">LESEBESTÄTIGUNG</SwissBadge>}
                          {msg.unread && <SwissBadge tone="neon">NEU</SwissBadge>}
                          {msg.direction === 'sent' && <SwissBadge tone="neutral">GESENDET</SwissBadge>}
                          <h4 className="text-sm font-semibold text-slate-100">{msg.subject}</h4>
                        </div>
                        <span className="font-mono text-xs text-slate-400 tabular-nums">
                          {formatFullDeDate(msg.date, locale)}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-400">
                        {msg.sender && msg.direction !== 'sent' && <span>VON: {msg.sender}</span>}
                        {msg.recipients && msg.recipients.length > 0 && (
                          <span>AN: {msg.recipients.join(', ')}</span>
                        )}
                        {msg.targetDates.map((td) => (
                          <SwissBadge key={td} tone="gold">
                            BEZUG {formatShortDeDate(td, locale)}
                          </SwissBadge>
                        ))}
                      </div>
                      {msg.body && (
                        <div className="mt-3 whitespace-pre-wrap border-l border-slate-800 pl-3 text-xs leading-relaxed text-slate-300">
                          {msg.body}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </SwissSection>
          )}

          {/* ═══ TAB 4: KLASSENBUCH & FEHLZEITEN ═══ */}
          {subTab === 'classbook' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-slate-800 bg-slate-800 sm:grid-cols-4">
                <SwissMetricCell
                  label={lang === 'de' ? 'Fehlzeiten' : 'Absences'}
                  value={visibleAbsences.filter((a) => !a.isLate).length}
                  accent="danger"
                />
                <SwissMetricCell label={lang === 'de' ? 'Verspätungen' : 'Tardiness'} value={lateCount} accent="gold" />
                <SwissMetricCell
                  label={lang === 'de' ? 'Unentschuldigt' : 'Unexcused'}
                  value={unexcusedCount}
                  accent={unexcusedCount > 0 ? 'danger' : 'emerald'}
                />
                <SwissMetricCell
                  label={lang === 'de' ? 'Klassenbucheinträge' : 'Classbook'}
                  value={visibleClassbook.length}
                  accent="neon"
                />
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <SwissSection
                  title={`${lang === 'de' ? 'Fehlzeiten & Verspätungen' : 'Absences & Tardiness'} (${visibleAbsences.length})`}
                  icon={<Clock className="h-4 w-4 text-amber-400" />}
                  noPadding
                >
                  {(capabilities.absences === 'forbidden' || capabilities.absences === 'unavailable') &&
                    visibleAbsences.length === 0 && (
                      <div className="flex items-start gap-2 border-b border-slate-800 bg-slate-950 p-4 text-xs text-slate-400">
                        <Info className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
                        <span>
                          {lang === 'de'
                            ? 'Fehlzeiten/Verspätungen stehen je nach Schulfreigabe nur für Schüler-/Eltern-Einzelkonten bereit.'
                            : 'Absences API availability depends on school permissions.'}
                        </span>
                      </div>
                    )}

                  {visibleAbsences.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      <div>
                        {lang === 'de'
                          ? scopeFilter === 'week'
                            ? `Keine Fehlzeiten oder Verspätungen in KW ${kwNumber}.`
                            : 'Keine Fehlzeiten oder Verspätungen erfasst.'
                          : 'No absences or tardiness recorded.'}
                      </div>
                      {scopeFilter === 'week' && allAbsences.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setScopeFilter('all')}
                          className="mt-3 min-h-[44px] rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-1.5 font-mono text-[11px] font-medium text-amber-400 hover:bg-amber-500/20"
                        >
                          {lang === 'de'
                            ? `Alle ${allAbsences.length} im Schuljahr anzeigen`
                            : `Show all ${allAbsences.length}`}
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-800">
                      {visibleAbsences.map((ab) => (
                        <div
                          key={ab.id}
                          className={`border-l-2 p-4 ${ab.isLate ? 'border-l-amber-400' : 'border-l-rose-500'}`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <SwissBadge tone={ab.isLate ? 'gold' : 'danger'}>
                                {ab.isLate ? 'Verspätung' : 'Fehlzeit'}
                              </SwissBadge>
                              {ab.isExcused !== undefined && (
                                <SwissBadge tone={ab.isExcused ? 'emerald' : 'neutral'}>
                                  {ab.excuseStatus || (ab.isExcused ? 'Entschuldigt' : 'Unentschuldigt')}
                                </SwissBadge>
                              )}
                            </div>
                            <span className="font-mono text-xs text-slate-400 tabular-nums">
                              {formatFullDeDate(ab.startDate, locale)}
                              {ab.endDate !== ab.startDate ? ` – ${formatShortDeDate(ab.endDate, locale)}` : ''}
                            </span>
                          </div>
                          {(ab.startTime || ab.reason) && (
                            <div className="mt-2 font-mono text-xs text-slate-200 tabular-nums">
                              {ab.startTime ? `${ab.startTime}${ab.endTime ? `–${ab.endTime}` : ''}` : ''}
                              {ab.startTime && ab.reason ? ' · ' : ''}
                              <span className="font-sans font-medium">{ab.reason}</span>
                            </div>
                          )}
                          {ab.text && <p className="mt-1 text-xs text-slate-400">{ab.text}</p>}
                          {ab.excuseText && (
                            <p className="mt-1 text-[11px] text-emerald-400">Entschuldigung: {ab.excuseText}</p>
                          )}
                          {ab.createdBy && (
                            <div className="mt-1.5 font-mono text-[10px] text-slate-500">
                              ERFASST: {ab.createdBy}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </SwissSection>

                <SwissSection
                  title={`${lang === 'de' ? 'Klassenbucheinträge' : 'Classbook Entries'} (${visibleClassbook.length})`}
                  icon={<UserCheck className="h-4 w-4 text-cyan-400" />}
                  noPadding
                >
                  {visibleClassbook.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">
                      <div>
                        {lang === 'de'
                          ? scopeFilter === 'week'
                            ? `Keine Klassenbucheinträge in KW ${kwNumber}.`
                            : 'Keine Klassenbucheinträge vorhanden.'
                          : 'No classbook entries found.'}
                      </div>
                      {scopeFilter === 'week' && allClassbook.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setScopeFilter('all')}
                          className="mt-3 min-h-[44px] rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-1.5 font-mono text-[11px] font-medium text-amber-400 hover:bg-amber-500/20"
                        >
                          {lang === 'de'
                            ? `Alle ${allClassbook.length} im Schuljahr anzeigen`
                            : `Show all ${allClassbook.length}`}
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-800">
                      {visibleClassbook.map((cb) => (
                        <div key={cb.id} className="border-l-2 border-l-cyan-400/70 p-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                              <SwissBadge tone="neon">{cb.category || cb.reason || 'Klassenbuch'}</SwissBadge>
                              {cb.subject && <SwissBadge tone="neutral">{cb.subject}</SwissBadge>}
                            </div>
                            <span className="font-mono text-xs text-slate-400 tabular-nums">
                              {formatFullDeDate(cb.date, locale)}
                              {cb.time ? ` · ${cb.time}` : ''}
                            </span>
                          </div>
                          <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-slate-200">{cb.text}</p>
                          <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-[10px] text-slate-500">
                            {cb.teacher && <span>LEHRKRAFT: {cb.teacher}</span>}
                            {cb.studentName && showSourceBadgeOnCell && <span>/ {cb.studentName}</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </SwissSection>
              </div>

              {(visibleClassServices.length > 0 || visibleExemptions.length > 0) && (
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                  {visibleClassServices.length > 0 && (
                    <SwissSection
                      title={`${lang === 'de' ? 'Klassendienste / Ordnungsdienst' : 'Class Duties'} (${visibleClassServices.length})`}
                      icon={<ClipboardList className="h-4 w-4 text-amber-400" />}
                      noPadding
                    >
                      <div className="divide-y divide-slate-800">
                        {visibleClassServices.slice(0, 20).map((svc) => (
                          <div
                            key={svc.id}
                            className={`flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs ${
                              svc.isOwnStudent ? 'border-l-2 border-l-amber-400 bg-slate-950/70' : ''
                            }`}
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <SwissBadge tone={svc.isOwnStudent ? 'gold' : 'neutral'}>{svc.duty}</SwissBadge>
                              <span className={svc.isOwnStudent ? 'font-semibold text-amber-300' : 'text-slate-200'}>
                                {svc.studentName}
                              </span>
                              {svc.className && (
                                <span className="font-mono text-[10px] text-slate-500">{svc.className}</span>
                              )}
                            </div>
                            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                              {formatShortDeDate(svc.startDate, locale)} – {formatShortDeDate(svc.endDate, locale)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </SwissSection>
                  )}

                  {visibleExemptions.length > 0 && (
                    <SwissSection
                      title={`${lang === 'de' ? 'Befreiungen' : 'Exemptions'} (${visibleExemptions.length})`}
                      icon={<ShieldAlert className="h-4 w-4 text-emerald-400" />}
                      noPadding
                    >
                      <div className="divide-y divide-slate-800">
                        {visibleExemptions.map((exm) => (
                          <div key={exm.id} className="border-l-2 border-l-emerald-400 px-4 py-3 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-slate-100">
                                {exm.subject || exm.reason || 'Befreiung'}
                              </span>
                              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                {formatFullDeDate(exm.startDate, locale)}
                                {exm.endDate !== exm.startDate ? ` – ${formatShortDeDate(exm.endDate, locale)}` : ''}
                              </span>
                            </div>
                            {exm.text && <p className="mt-1 text-slate-400">{exm.text}</p>}
                          </div>
                        ))}
                      </div>
                    </SwissSection>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {inspectedEvent && (
        <EventDetailModal
          event={inspectedEvent}
          source={sources.find((s) => s.id === inspectedEvent.sourceId)}
          onClose={() => setInspectedEvent(null)}
        />
      )}

      {composeMsgOpen && (
        <Dialog
          open={true}
          onClose={() => setComposeMsgOpen(false)}
          ariaLabel={lang === 'de' ? 'Nachricht an Lehrer' : 'Message teacher'}
          panelClassName="np-card max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-2xl p-5 space-y-4"
        >
          <div data-testid="webuntis-compose-dialog" className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Send className="h-4 w-4 text-cyan-400" aria-hidden="true" />
                <h3 className="text-base font-bold text-white">
                  {lang === 'de' ? 'Nachricht an Lehrer' : 'Message teacher'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setComposeMsgOpen(false)}
                aria-label={lang === 'de' ? 'Schließen' : 'Close'}
                className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-300">
                  {lang === 'de' ? 'Lehrkraft / Empfänger' : 'Teacher / Recipient'}
                </label>
                <input
                  type="text"
                  autoFocus
                  value={composeRecipient}
                  onChange={(e) => setComposeRecipient(e.target.value)}
                  placeholder={lang === 'de' ? 'z. B. Frau Müller' : 'e.g. Ms. Smith'}
                  className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-xs text-white focus:border-cyan-500/60 focus:outline-none"
                />
                {knownTeachers.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {knownTeachers.slice(0, 8).map((teacher) => (
                      <button
                        key={teacher}
                        type="button"
                        onClick={() => setComposeRecipient(teacher)}
                        className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-300 hover:border-cyan-500/50 hover:text-white"
                      >
                        {teacher}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-300">
                  {lang === 'de' ? 'Betreff' : 'Subject'}
                </label>
                <input
                  type="text"
                  value={composeSubject}
                  onChange={(e) => setComposeSubject(e.target.value)}
                  placeholder={lang === 'de' ? 'Kurzer Betreff…' : 'Short subject…'}
                  className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-xs text-white focus:border-cyan-500/60 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-300">
                  {lang === 'de' ? 'Nachricht' : 'Message'}
                </label>
                <textarea
                  rows={4}
                  value={composeBody}
                  onChange={(e) => setComposeBody(e.target.value)}
                  placeholder={lang === 'de' ? 'Nachrichtentext verfassen…' : 'Write your message…'}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs text-white focus:border-cyan-500/60 focus:outline-none"
                />
              </div>
            </div>

            <p className="text-[11px] text-slate-400">
              {lang === 'de'
                ? 'WebUntis bietet keine direkte Drittanbieter-Sende-API. Kopiere deinen Entwurf und sende ihn direkt im eingebetteten WebUntis-Portal.'
                : 'WebUntis does not expose a direct third-party send API. Copy your draft and send it directly in the embedded WebUntis portal.'}
            </p>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={!composeSubject.trim() && !composeBody.trim()}
                onClick={async () => {
                  const text = [
                    composeRecipient.trim() ? `An: ${composeRecipient.trim()}` : '',
                    composeSubject.trim() ? `Betreff: ${composeSubject.trim()}` : '',
                    composeBody.trim(),
                  ]
                    .filter(Boolean)
                    .join('\n\n');
                  try {
                    await navigator.clipboard.writeText(text);
                    setComposeCopied(true);
                  } catch {
                    setComposeCopied(false);
                  }
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-700 px-3.5 text-xs font-semibold text-slate-200 hover:text-white disabled:opacity-40"
              >
                {composeCopied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                <span>
                  {composeCopied
                    ? lang === 'de'
                      ? 'Kopiert'
                      : 'Copied'
                    : lang === 'de'
                      ? 'Entwurf kopieren'
                      : 'Copy draft'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setComposeMsgOpen(false);
                  if (onOpenInApp) {
                    onOpenInApp(liveFrameUrl, 'WebUntis');
                  } else {
                    window.open(liveFrameUrl, '_blank', 'noopener,noreferrer');
                  }
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-cyan-500 px-4 text-xs font-bold text-slate-950 hover:bg-cyan-400"
              >
                <Globe className="h-4 w-4" />
                <span>{lang === 'de' ? 'In WebUntis öffnen' : 'Open in WebUntis'}</span>
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
