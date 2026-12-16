import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BookOpen,
  Calendar as CalendarIcon,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Coffee,
  Copy,
  Download,
  Globe,
  GraduationCap,
  History,
  Info,
  Mail,
  MapPin,
  Megaphone,
  Palmtree,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
  User,
  UserCheck,
  XCircle,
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
import {
  addDays,
  atLocalNoon,
  formatTimeShort,
  getIsoWeekNumber,
  getWeekDays,
  startOfIsoWeek,
  toLocalDateKey,
} from './calendar/calendarUtils';
import { EventDetailModal } from './calendar/EventDetailModal';
import { SchoolRankingCard } from './webuntis/SchoolRankingCard';
import { extractHolidayInfo, extractSchoolExtras, findHolidayForDay } from './webuntis/webUntisHelpers';
import { SwissBadge, SwissMetricCell, SwissSection } from './ui/SwissLayout';
import { useI18n } from '../i18n';
import { compareNewestFirst, isExamDone } from '../schoolEntries';
import { formatClock, placeTimeline } from '../timetableTimeline';

interface TimetablesViewProps {
  events: CalendarEvent[];
  sources: CalendarSource[];
  webUntisData?: WebUntisSourceExtras[];
  activeProfile?: FamilyProfile | null;
  onSyncCalendars: () => Promise<void>;
}

type SchoolSubTab = 'timetable' | 'exams_hw' | 'messages' | 'classbook';

const DEFAULT_UNTIS_WEB_URL = 'http://192.168.1.145/untis';

/** Subtle 2px left rail color for subject differentiation in Swiss Grid dark mode */
function getSubjectRailColor(subject?: string): string {
  const s = (subject ?? '').toLowerCase();
  if (/^ma|mathe/.test(s)) return '#38bdf8';
  if (/^de|deutsch/.test(s)) return '#818cf8';
  if (/^en|engl/.test(s)) return '#60a5fa';
  if (/^bio|^ch|^ph|^nawi|^natur|chemie|physik/.test(s)) return '#34d399';
  if (/^sp|sport|schwimm/.test(s)) return '#a3e635';
  if (/^ku|^mu|kunst|musik|darst/.test(s)) return '#f472b6';
  if (/^ge|^ek|^geo|^pw|^pol|^eth|^rel|gesch|erdk|ethik/.test(s)) return '#2dd4bf';
  if (/^inf|^it|^wat|technik|werk/.test(s)) return '#a78bfa';
  if (/^fr|^es|^la|franz|span|latein/.test(s)) return '#fb923c';
  return '#52525b';
}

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

function TimetablesViewSwiss({
  events,
  sources,
  webUntisData = [],
  activeProfile,
  onSyncCalendars,
}: TimetablesViewProps) {
  const { lang, locale } = useI18n();
  const [anchorDate, setAnchorDate] = useState<Date>(() => atLocalNoon(new Date()));
  const [selectedSourceId, setSelectedSourceId] = useState<string>('ALL');
  const [subTab, setSubTab] = useState<SchoolSubTab>('timetable');
  const [syncing, setSyncing] = useState(false);
  const [inspectedEvent, setInspectedEvent] = useState<CalendarEvent | null>(null);
  const [showLiveFrame, setShowLiveFrame] = useState(false);
  const [copiedIcs, setCopiedIcs] = useState(false);
  const [scopeFilter, setScopeFilter] = useState<'week' | 'all'>('all');
  const [hwStatusFilter, setHwStatusFilter] = useState<'all' | 'open'>('all');
  const [msgBox, setMsgBox] = useState<'incoming' | 'sent'>('incoming');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showAbsences, setShowAbsences] = useState(false);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 60000);
    return () => clearInterval(t);
  }, []);

  const untisSources = useMemo(
    () => sources.filter((s) => s.type === 'webuntis' && s.enabled),
    [sources]
  );
  const assignedIds = useMemo(
    () => (activeProfile?.assignedTimetableIds ?? []).filter((id) => untisSources.some((s) => s.id === id)),
    [activeProfile, untisSources]
  );

  const untisIdsKey = untisSources.map((s) => s.id).join(',');

  useEffect(() => {
    if (assignedIds.length === 1) {
      setSelectedSourceId(assignedIds[0]);
    } else if (assignedIds.length > 1) {
      setSelectedSourceId('PROFILE');
    } else if (untisSources.length === 1) {
      setSelectedSourceId(untisSources[0].id);
    } else if (untisSources.length > 1) {
      const stillValid =
        selectedSourceId !== 'ALL' &&
        selectedSourceId !== 'PROFILE' &&
        untisSources.some((s) => s.id === selectedSourceId);
      if (!stillValid) {
        setSelectedSourceId(untisSources[0].id);
      }
    } else {
      setSelectedSourceId('ALL');
    }
  }, [activeProfile?.id, assignedIds.join(','), untisIdsKey]);

  const activeSourceIds = useMemo(() => {
    if (selectedSourceId === 'ALL') return new Set(untisSources.map((s) => s.id));
    if (selectedSourceId === 'PROFILE') return new Set(assignedIds);
    return new Set([selectedSourceId]);
  }, [selectedSourceId, untisSources, assignedIds]);

  const untisEvents = useMemo(
    () => events.filter((ev) => ev.sourceType === 'webuntis' && activeSourceIds.has(ev.sourceId)),
    [events, activeSourceIds]
  );

  const filteredExtras = useMemo(
    () => webUntisData.filter((d) => activeSourceIds.has(d.sourceId)),
    [webUntisData, activeSourceIds]
  );

  const weekStart = useMemo(() => startOfIsoWeek(anchorDate), [anchorDate]);
  const fullWeekDays = useMemo(() => getWeekDays(weekStart), [weekStart]);
  const schoolDays = useMemo(() => fullWeekDays.slice(0, 5), [fullWeekDays]);
  const weekStartKey = toLocalDateKey(fullWeekDays[0]);
  const weekEndKey = toLocalDateKey(fullWeekDays[6]);
  const kwNumber = getIsoWeekNumber(weekStart);
  const todayKey = toLocalDateKey(new Date());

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

  const { timeSlots, eventsByDaySlot, allDayByDay, daySummaryByKey, weekStats } = useMemo(() => {
    const dayKeys = new Set(schoolDays.map((d) => toLocalDateKey(d)));
    const weekEvs = untisEvents.filter((ev) => dayKeys.has(toLocalDateKey(new Date(ev.start))));

    const timedEvs: CalendarEvent[] = [];
    const allDayMap = new Map<string, CalendarEvent[]>();
    const daySummary = new Map<string, { cancelled: number; subst: number; exams: number }>();

    let regularCount = 0;
    let cancelledCount = 0;
    let substCount = 0;
    let examEventsCount = 0;

    for (const ev of weekEvs) {
      const dk = toLocalDateKey(new Date(ev.start));
      const ds = daySummary.get(dk) ?? { cancelled: 0, subst: 0, exams: 0 };

      if (ev.meta?.code === 'cancelled') {
        cancelledCount += 1;
        ds.cancelled += 1;
      } else if (ev.meta?.entryType === 'exam') {
        examEventsCount += 1;
        ds.exams += 1;
      } else if (ev.meta?.code === 'irregular') {
        substCount += 1;
        ds.subst += 1;
      } else {
        regularCount += 1;
      }
      daySummary.set(dk, ds);

      if (ev.allDay) {
        const arr = allDayMap.get(dk) ?? [];
        arr.push(ev);
        allDayMap.set(dk, arr);
      } else {
        timedEvs.push(ev);
      }
    }

    const slotSet = new Map<
      string,
      { key: string; startLabel: string; endLabel: string; startMin: number; endMin: number }
    >();
    for (const ev of timedEvs) {
      const s = new Date(ev.start);
      const e = new Date(ev.end);
      const startLabel = formatTimeShort(s);
      const endLabel = formatTimeShort(e);
      const key = `${startLabel}-${endLabel}`;
      if (!slotSet.has(key)) {
        slotSet.set(key, {
          key,
          startLabel,
          endLabel,
          startMin: s.getHours() * 60 + s.getMinutes(),
          endMin: e.getHours() * 60 + e.getMinutes(),
        });
      }
    }

    const slots =
      slotSet.size > 0
        ? Array.from(slotSet.values()).sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin)
        : [
            { key: '08:00-08:45', startLabel: '08:00', endLabel: '08:45', startMin: 480, endMin: 525 },
            { key: '08:50-09:35', startLabel: '08:50', endLabel: '09:35', startMin: 530, endMin: 575 },
            { key: '09:55-10:40', startLabel: '09:55', endLabel: '10:40', startMin: 595, endMin: 640 },
            { key: '10:45-11:30', startLabel: '10:45', endLabel: '11:30', startMin: 645, endMin: 690 },
            { key: '11:50-12:35', startLabel: '11:50', endLabel: '12:35', startMin: 710, endMin: 755 },
            { key: '12:40-13:25', startLabel: '12:40', endLabel: '13:25', startMin: 760, endMin: 805 },
          ];

    const grid = new Map<string, CalendarEvent[]>();
    for (const ev of timedEvs) {
      const dKey = toLocalDateKey(new Date(ev.start));
      const sKey = `${formatTimeShort(new Date(ev.start))}-${formatTimeShort(new Date(ev.end))}`;
      const cellKey = `${dKey}__${sKey}`;
      const arr = grid.get(cellKey) ?? [];
      arr.push(ev);
      grid.set(cellKey, arr);
    }

    return {
      timeSlots: slots,
      eventsByDaySlot: grid,
      allDayByDay: allDayMap,
      daySummaryByKey: daySummary,
      weekStats: {
        total: weekEvs.length,
        regular: regularCount,
        cancelled: cancelledCount,
        subst: substCount,
        exams: Math.max(examEventsCount, weekExams.length),
      },
    };
  }, [schoolDays, untisEvents, weekExams.length]);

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
    classTeachers,
    latestImportTime,
  } = useMemo(() => extractSchoolExtras(filteredExtras), [filteredExtras]);

  const weekSentMessages = useMemo(
    () => allSentMessages.filter((m) => isInActiveWeek(m.date)),
    [allSentMessages, weekStartKey, weekEndKey]
  );

  const weekOwnDuties = useMemo(
    () =>
      allClassServices.filter(
        (s) => s.isOwnStudent && s.startDate <= weekEndKey && s.endDate >= weekStartKey
      ),
    [allClassServices, weekStartKey, weekEndKey]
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

  const hasBannerRow = useMemo(() => {
    for (const day of schoolDays) {
      const dk = toLocalDateKey(day);
      if ((allDayByDay.get(dk)?.length ?? 0) > 0) return true;
      if (weekHomeworks.some((h) => h.dueDate === dk)) return true;
      if (weekAbsences.some((a) => a.startDate <= dk && a.endDate >= dk)) return true;
      if (weekClassbook.some((c) => c.date === dk)) return true;
      if (weekOwnDuties.some((d) => d.startDate <= dk && d.endDate >= dk)) return true;
    }
    return false;
  }, [schoolDays, allDayByDay, weekHomeworks, weekAbsences, weekClassbook, weekOwnDuties]);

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

  const historyRangeLabel = useMemo(() => {
    if (filteredExtras.length === 0) return null;
    const starts = filteredExtras.map((x) => x.rangeStart).filter(Boolean).sort();
    const ends = filteredExtras.map((x) => x.rangeEnd).filter(Boolean).sort();
    if (starts.length === 0 || ends.length === 0) return null;
    return `${formatShortDeDate(starts[0], locale)} – ${formatShortDeDate(ends[ends.length - 1], locale)}`;
  }, [filteredExtras, locale]);

  const exportSourceId =
    selectedSourceId !== 'ALL' && selectedSourceId !== 'PROFILE' ? selectedSourceId : 'all';
  const icsRelativeUrl = `/api/webuntis/${encodeURIComponent(exportSourceId)}/export.ics`;

  const liveFrameUrl = useMemo(() => {
    const single = untisSources.find((s) => s.id === selectedSourceId) ?? untisSources[0];
    if (single?.url) {
      const base = /^https?:\/\//i.test(single.url)
        ? single.url.replace(/\/+$/, '')
        : `https://${single.url.replace(/\/+$/, '')}`;
      return single.school ? `${base}/WebUntis/?school=${encodeURIComponent(single.school)}` : base;
    }
    return DEFAULT_UNTIS_WEB_URL;
  }, [untisSources, selectedSourceId]);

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
      setTimeout(() => setCopiedIcs(false), 2200);
    } catch {
      window.open(fullUrl, '_blank');
    }
  };

  const unreadMessagesCount = allMessages.filter((m) => m.unread).length;
  const openWeekHwCount = weekHomeworks.filter((h) => !h.completed).length;
  const lateCount = (scopeFilter === 'week' ? weekAbsences : allAbsences).filter((a) => a.isLate).length;
  const unexcusedCount = (scopeFilter === 'week' ? weekAbsences : allAbsences).filter(
    (a) => a.isExcused === false
  ).length;

  const absenceLateCount = allAbsences.filter((a) => a.isLate).length;
  const nowDate = new Date(nowMs);
  const nowMinOfDay = nowDate.getHours() * 60 + nowDate.getMinutes();
  const todayColumnIdx = schoolDays.findIndex((d) => toLocalDateKey(d) === toLocalDateKey(nowDate));
  const timeline = todayColumnIdx >= 0 ? placeTimeline(timeSlots, nowMinOfDay) : null;
  const renderTimeline = (slotIndex: number, area: 'slot' | 'break') => {
    if (!timeline || timeline.slotIndex !== slotIndex || timeline.area !== area) return null;
    return (
      <div
        data-testid="time-ticker"
        data-time={formatClock(nowMinOfDay)}
        className="pointer-events-none absolute inset-x-0 z-10"
        style={{ top: `${timeline.pct}%` }}
        aria-hidden="true"
      >
        <span className="absolute top-0 left-0 flex w-[76px] -translate-y-1/2 justify-center">
          <span className="rounded-md bg-rose-500 px-1.5 py-0.5 font-mono text-[10px] leading-none font-semibold text-white tabular-nums">
            {formatClock(nowMinOfDay)}
          </span>
        </span>
        <span
          className="absolute top-0 h-0.5 -translate-y-1/2 bg-rose-500"
          style={{
            left: `calc(76px + ${todayColumnIdx} * (100% - 76px) / 5)`,
            width: 'calc((100% - 76px) / 5)',
          }}
        />
      </div>
    );
  };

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

  const showSourceBadgeOnCell = activeSourceIds.size > 1;

  return (
    <div className="space-y-6">
      {/* ═══ TOP COMMAND HEADER ═══ */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-amber-500/50 bg-slate-950 text-amber-400">
              <GraduationCap className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-xl font-semibold tracking-tight text-slate-100">
                  {lang === 'de' ? 'WebUntis Schul-Hub' : 'WebUntis School Hub'}
                </h1>
                <SwissBadge tone="gold">KW {kwNumber}</SwissBadge>
                {activeClassName && <SwissBadge tone="neutral">{activeClassName}</SwissBadge>}
                {nextHoliday && (
                  <SwissBadge tone={nextHoliday.isActiveNow ? 'emerald' : 'neon'}>
                    <Palmtree className="h-3 w-3" />
                    {nextHoliday.isActiveNow
                      ? nextHoliday.holiday.name
                      : `${nextHoliday.holiday.name} · ${nextHoliday.daysUntil}T`}
                  </SwissBadge>
                )}
                {historyRangeLabel && (
                  <span
                    title={
                      lang === 'de'
                        ? 'Vergangene Tage werden lokal im Verlauf gespeichert und nicht gelöscht'
                        : 'Past days are persisted locally'
                    }
                    className="hidden items-center gap-1 font-mono text-[10px] text-slate-500 xl:inline-flex"
                  >
                    <History className="h-3 w-3 text-emerald-400" />
                    {historyRangeLabel}
                  </span>
                )}
              </div>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                <span>
                  {schoolDays[0].toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' })}
                  {' — '}
                  {schoolDays[4].toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' })}
                </span>
                {classTeachers.length > 0 && (
                  <span className="text-slate-500">
                    / KL: <span className="text-slate-300">{classTeachers.join(', ')}</span>
                  </span>
                )}
                {latestImportTime && (
                  <span className="text-slate-500">
                    / PLAN{' '}
                    {new Date(latestImportTime).toLocaleString(locale, {
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                )}
              </p>
            </div>
          </div>

          {/* Week Nav + Export + Sync */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-lg border border-slate-800 bg-slate-950">
              <button
                type="button"
                onClick={() => setAnchorDate((d) => addDays(d, -7))}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-l-lg p-2 text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
                title={lang === 'de' ? 'Vorherige Woche' : 'Previous week'}
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setAnchorDate(atLocalNoon(new Date()))}
                className="min-h-[44px] border-x border-slate-800 px-3 py-1.5 font-mono text-[11px] font-medium tracking-wider text-slate-200 uppercase transition-colors hover:bg-slate-800 hover:text-amber-400"
              >
                {lang === 'de' ? 'Heute' : 'Today'}
              </button>
              <button
                type="button"
                onClick={() => setAnchorDate((d) => addDays(d, 7))}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-r-lg p-2 text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
                title={lang === 'de' ? 'Nächste Woche' : 'Next week'}
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            {untisSources.length > 0 && (
              <div className="flex items-center rounded-lg border border-slate-800 bg-slate-950 font-mono text-[11px]">
                <a
                  href={icsRelativeUrl}
                  download
                  className="inline-flex rounded-l-lg items-center gap-1.5 px-2.5 py-1.5 text-slate-300 transition-colors hover:bg-slate-800 hover:text-slate-100"
                  title={
                    lang === 'de'
                      ? 'Stundenplan, Prüfungen, HA & Mitteilungen als .ics herunterladen'
                      : 'Download combined .ics calendar'
                  }
                >
                  <Download className="h-3.5 w-3.5 text-amber-400" />
                  <span>.ICS</span>
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopyIcsUrl()}
                  className="inline-flex rounded-r-lg items-center gap-1 border-l border-slate-800 px-2 py-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100"
                  title={lang === 'de' ? 'Kalender-Abo-URL kopieren' : 'Copy .ics subscription URL'}
                >
                  {copiedIcs ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedIcs && <span className="text-[10px] text-emerald-400">OK</span>}
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowLiveFrame((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                showLiveFrame
                  ? 'border-amber-500 bg-amber-500/10 text-amber-400'
                  : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-600 hover:text-slate-100'
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              <span>{showLiveFrame ? (lang === 'de' ? 'Hub' : 'Hub') : 'Untis Web'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleSync()}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500 bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>Sync</span>
            </button>
          </div>
        </div>

        {/* Child Selector + Weekly Telemetry Strip */}
        {untisSources.length > 0 && (
          <div className="relative flex flex-wrap items-center justify-between gap-3 rounded-b-2xl border-t border-slate-800 bg-slate-950/60 px-5 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {activeProfile && assignedIds.length > 1 && (
                <button
                  type="button"
                  onClick={() => setSelectedSourceId('PROFILE')}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-medium transition-colors ${
                    selectedSourceId === 'PROFILE'
                      ? 'border-amber-400 bg-amber-500/10 text-amber-400'
                      : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-600 hover:text-slate-100'
                  }`}
                >
                  <span>{activeProfile.displayName || activeProfile.name}</span>
                </button>
              )}
              {untisSources.map((src) => {
                const label = src.name.replace(/^webuntis\s+/i, '').trim() || src.name;
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => setSelectedSourceId(src.id)}
                    className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1 text-xs font-medium transition-colors ${
                      selectedSourceId === src.id
                        ? 'border-amber-400 bg-amber-500/10 text-amber-400'
                        : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-600 hover:text-slate-100'
                    }`}
                  >
                    <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: src.color }} />
                    <span>{label}</span>
                    {src.error && (
                      <span className="font-mono text-[10px] text-rose-400" title={src.error}>
                        !
                      </span>
                    )}
                  </button>
                );
              })}
              {untisSources.length > 1 && (
                <button
                  type="button"
                  onClick={() => setSelectedSourceId('ALL')}
                  className={`rounded-lg border px-3 py-1 text-xs font-medium transition-colors ${
                    selectedSourceId === 'ALL'
                      ? 'border-amber-400 bg-amber-500/10 text-amber-400'
                      : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-600 hover:text-slate-100'
                  }`}
                >
                  {lang === 'de' ? 'Alle' : 'All'}
                </button>
              )}
              <button
                type="button"
                data-testid="absences-link"
                aria-expanded={showAbsences}
                onClick={() => setShowAbsences((v) => !v)}
                title={
                  lang === 'de'
                    ? 'Fehlzeiten, Verspätungen & Ranking'
                    : 'Absences, tardiness & ranking'
                }
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors ${
                  showAbsences
                    ? 'border-amber-400 bg-amber-500/10 text-amber-400'
                    : 'border-transparent text-slate-400 hover:border-slate-600 hover:text-slate-100'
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
            </div>

            {/* Monospace Week Telemetry */}
            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] tabular-nums">
              <span className="inline-flex items-center gap-1 text-slate-400">
                <BookOpen className="h-3 w-3 text-slate-500" />
                <strong className="text-slate-100">{weekStats.total}</strong> STD
              </span>
              {weekStats.cancelled > 0 && (
                <span className="inline-flex items-center gap-1 text-rose-400">
                  <XCircle className="h-3 w-3" /> {weekStats.cancelled} ENTF
                </span>
              )}
              {weekStats.subst > 0 && (
                <span className="inline-flex items-center gap-1 text-amber-400">
                  <AlertTriangle className="h-3 w-3" /> {weekStats.subst} VERTR
                </span>
              )}
              {weekStats.exams > 0 && (
                <button
                  type="button"
                  onClick={() => setSubTab('exams_hw')}
                  className="inline-flex items-center gap-1 text-fuchsia-300 hover:underline"
                >
                  <Award className="h-3 w-3" /> {weekStats.exams} PRÜF
                </button>
              )}
              {openWeekHwCount > 0 && (
                <button
                  type="button"
                  onClick={() => setSubTab('exams_hw')}
                  className="inline-flex items-center gap-1 text-emerald-400 hover:underline"
                >
                  <ClipboardList className="h-3 w-3" /> {openWeekHwCount} HA
                </button>
              )}
              {unreadMessagesCount > 0 && (
                <button
                  type="button"
                  onClick={() => setSubTab('messages')}
                  className="inline-flex items-center gap-1 text-cyan-400 hover:underline"
                >
                  <Mail className="h-3 w-3" /> {unreadMessagesCount} NEU
                </button>
              )}
            </div>

            {showAbsences && (
              <div
                data-testid="absences-popover"
                className="absolute inset-x-3 top-full z-30 mt-1 shadow-2xl shadow-black/40"
              >
                <SchoolRankingCard
                  sources={sources}
                  webUntisData={webUntisData}
                  weekStartKey={weekStartKey}
                  weekEndKey={weekEndKey}
                  kwNumber={kwNumber}
                  todayKey={todayKey}
                  selectedSourceId={selectedSourceId}
                  onSelectSource={(id) => setSelectedSourceId(id)}
                  onOpenClassbook={(id) => {
                    setSelectedSourceId(id);
                    setScopeFilter('all');
                    setSubTab('classbook');
                    setShowAbsences(false);
                  }}
                  onClose={() => setShowAbsences(false)}
                />
              </div>
            )}
          </div>
        )}
      </div>

      {showLiveFrame ? (
        <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-950">
          <iframe title="Untis Timetable" src={liveFrameUrl} className="h-[75vh] w-full border-0" />
        </div>
      ) : (
        <>
          {/* ═══ SWISS UNDERLINED SUB-NAVIGATION BAR ═══ */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800">
            <div className="flex flex-wrap items-center">
              {(
                [
                  {
                    id: 'timetable',
                    label: lang === 'de' ? 'Wochenplan' : 'Timetable',
                    icon: CalendarIcon,
                    badge: weekStats.total,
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
                    label: lang === 'de' ? 'Klassenbuch & Fehlzeiten' : 'Classbook & Absences',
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
                    className={`-mb-px inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-medium tracking-wider uppercase transition-colors ${
                      active
                        ? 'border-amber-400 text-amber-400'
                        : 'border-transparent text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{item.label}</span>
                    <span
                      className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums ${
                        active
                          ? 'border-amber-500/50 bg-amber-500/10 text-amber-400'
                          : 'border-slate-800 bg-slate-900 text-slate-500'
                      }`}
                    >
                      {item.badge}
                    </span>
                  </button>
                );
              })}
            </div>

            {subTab !== 'timetable' && (() => {
              const activeWeekCount =
                subTab === 'exams_hw'
                  ? weekExams.length + weekHomeworks.length
                  : subTab === 'messages'
                    ? weekMessages.length
                    : weekAbsences.length + weekClassbook.length;
              const activeAllCount =
                subTab === 'exams_hw'
                  ? allExams.length + allHomeworks.length
                  : subTab === 'messages'
                    ? allMessages.length
                    : allAbsences.length + allClassbook.length;
              return (
                <div className="mb-1.5 inline-flex rounded-lg border border-slate-800 bg-slate-900 font-mono text-[10px] font-medium">
                  <button
                    type="button"
                    onClick={() => setScopeFilter('week')}
                    className={`inline-flex rounded-l-lg items-center gap-1.5 px-2.5 py-1 tracking-wider uppercase transition-colors ${
                      scopeFilter === 'week'
                        ? 'bg-amber-500 font-semibold text-slate-950'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    <span>{lang === 'de' ? `KW ${kwNumber}` : `W${kwNumber}`}</span>
                    <span className="opacity-75">[{activeWeekCount}]</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setScopeFilter('all')}
                    className={`inline-flex rounded-r-lg items-center gap-1.5 border-l border-slate-800 px-2.5 py-1 tracking-wider uppercase transition-colors ${
                      scopeFilter === 'all'
                        ? 'bg-amber-500 font-semibold text-slate-950'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    <span>{lang === 'de' ? 'Schuljahr' : 'School year'}</span>
                    <span className="opacity-75">[{activeAllCount}]</span>
                  </button>
                </div>
              );
            })()}
          </div>

          {/* ═══════════════════════════════════════════════════════════════════ */}
          {/* TAB 1: SWISS GRID WOCHENPLAN MATRIX                                */}
          {/* ═══════════════════════════════════════════════════════════════════ */}
          {subTab === 'timetable' && (
            <div className="space-y-6">
              {/* School News of Day / System Message (only rendered if non-empty) */}
              {(systemMessage || newsOfDay.length > 0) && (
                <div className="rounded-2xl border border-slate-800 border-l-2 border-l-amber-400 bg-slate-900 px-4 py-3 text-xs">
                  <div className="flex items-center gap-2 font-mono text-[10px] font-medium tracking-wider text-amber-400 uppercase">
                    <Megaphone className="h-3.5 w-3.5" />
                    <span>{lang === 'de' ? 'Nachrichten zum Tag / Schwarzes Brett' : 'School Announcements'}</span>
                  </div>
                  {systemMessage && <p className="mt-1.5 text-slate-200">{systemMessage}</p>}
                  {newsOfDay.map((n) => (
                    <div key={n.id} className="mt-1.5 text-slate-300">
                      <strong className="text-slate-100">{n.subject}:</strong> {n.text}
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-stretch gap-1.5">
              {/* Week paging arrows directly beside the grid */}
              <button
                type="button"
                data-testid="week-prev"
                onClick={() => setAnchorDate((d) => addDays(d, -7))}
                aria-label={lang === 'de' ? 'Vorherige Woche' : 'Previous week'}
                title={lang === 'de' ? 'Vorherige Woche' : 'Previous week'}
                className="sticky top-1/2 my-auto inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center self-center rounded-lg border border-slate-800 bg-slate-900 text-slate-400 transition-colors hover:border-slate-600 hover:text-amber-400"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <div className="min-w-0 flex-1 overflow-hidden rounded-2xl border border-slate-800 bg-slate-900">
                <div className="overflow-x-auto">
                  <div className="min-w-[840px]">
                    {/* Column Header Row */}
                    <div className="grid grid-cols-[76px_repeat(5,minmax(0,1fr))] gap-px border-b border-slate-800 bg-slate-800">
                      <div className="flex flex-col items-center justify-center bg-slate-950 px-2 py-3 text-center font-mono">
                        <span className="text-[10px] font-semibold tracking-wider text-amber-400 uppercase">
                          KW {kwNumber}
                        </span>
                        <span className="mt-0.5 text-[9px] text-slate-500 uppercase">
                          {lang === 'de' ? 'Zeit' : 'Time'}
                        </span>
                      </div>

                      {schoolDays.map((day) => {
                        const dk = toLocalDateKey(day);
                        const isToday = dk === todayKey;
                        const isPast = dk < todayKey;
                        const summary = daySummaryByKey.get(dk) ?? { cancelled: 0, subst: 0, exams: 0 };
                        const dayHwCount = weekHomeworks.filter((h) => h.dueDate === dk && !h.completed).length;
                        const dayCbCount = weekClassbook.filter((c) => c.date === dk).length;
                        const dayHoliday = findHolidayForDay(allHolidays, dk);

                        return (
                          <div
                            key={dk}
                            className={`px-3.5 py-3 ${
                              isToday
                                ? 'border-t-2 border-t-amber-400 bg-slate-950'
                                : dayHoliday
                                  ? 'border-t-2 border-t-emerald-400/70 bg-emerald-950/15'
                                  : 'bg-slate-900'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-baseline gap-2">
                                <span
                                  className={`font-mono text-lg font-semibold leading-none tabular-nums ${
                                    isToday ? 'text-amber-400' : isPast ? 'text-slate-500' : 'text-slate-100'
                                  }`}
                                >
                                  {String(day.getDate()).padStart(2, '0')}
                                </span>
                                <span
                                  className={`text-xs font-medium tracking-wider uppercase ${
                                    isToday ? 'text-slate-100' : isPast ? 'text-slate-500' : 'text-slate-400'
                                  }`}
                                >
                                  {day.toLocaleDateString(locale, { weekday: 'short' })}
                                </span>
                                <span className="font-mono text-[10px] text-slate-600">
                                  {day.toLocaleDateString(locale, { month: '2-digit' })}
                                </span>
                              </div>
                              {isToday && <SwissBadge tone="gold">{lang === 'de' ? 'Heute' : 'Today'}</SwissBadge>}
                              {!isToday && dayHoliday && (
                                <SwissBadge tone="emerald">{dayHoliday.name}</SwissBadge>
                              )}
                            </div>

                            {(summary.exams > 0 ||
                              summary.cancelled > 0 ||
                              summary.subst > 0 ||
                              dayHwCount > 0 ||
                              dayCbCount > 0) && (
                              <div className="mt-2 flex flex-wrap items-center gap-1 font-mono text-[9px] font-medium uppercase">
                                {summary.exams > 0 && (
                                  <span className="rounded-md border border-fuchsia-400/50 bg-fuchsia-400/10 px-1 text-fuchsia-300">
                                    {summary.exams} PRÜF
                                  </span>
                                )}
                                {summary.cancelled > 0 && (
                                  <span className="rounded-md border border-rose-500/50 bg-rose-500/10 px-1 text-rose-400">
                                    {summary.cancelled} ENTF
                                  </span>
                                )}
                                {summary.subst > 0 && (
                                  <span className="rounded-md border border-amber-500/50 bg-amber-500/10 px-1 text-amber-400">
                                    {summary.subst} VERT
                                  </span>
                                )}
                                {dayHwCount > 0 && (
                                  <span className="rounded-md border border-emerald-400/40 bg-emerald-400/10 px-1 text-emerald-400">
                                    {dayHwCount} HA
                                  </span>
                                )}
                                {dayCbCount > 0 && (
                                  <span className="rounded-md border border-cyan-400/40 bg-cyan-400/10 px-1 text-cyan-400">
                                    {dayCbCount} KB
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* All-Day / Homework / Absence / Classbook Strip */}
                    {hasBannerRow && (
                      <div className="grid grid-cols-[76px_repeat(5,minmax(0,1fr))] gap-px border-b border-slate-800 bg-slate-800">
                        <div className="flex items-center justify-center bg-slate-950 px-2 py-2 text-center font-mono text-[9px] font-medium tracking-wider text-slate-400 uppercase">
                          {lang === 'de' ? 'Tagesinfo' : 'All-Day'}
                        </div>
                        {schoolDays.map((day) => {
                          const dk = toLocalDateKey(day);
                          const dayAllDay = allDayByDay.get(dk) ?? [];
                          const dayHw = weekHomeworks.filter((h) => h.dueDate === dk);
                          const dayAbs = weekAbsences.filter((a) => a.startDate <= dk && a.endDate >= dk);
                          const dayCb = weekClassbook.filter((c) => c.date === dk);
                          const dayDuties = weekOwnDuties.filter((d) => d.startDate <= dk && d.endDate >= dk);
                          return (
                            <div key={`banner-${dk}`} className="space-y-1 bg-slate-950/80 p-1.5">
                              {dayDuties.map((d) => (
                                <button
                                  key={d.id}
                                  type="button"
                                  onClick={() => setSubTab('classbook')}
                                  className="w-full rounded-md border-l-2 border-l-amber-400 bg-slate-900 px-2 py-1 text-left font-mono text-[10px] font-semibold text-amber-400 transition-colors hover:bg-slate-800"
                                >
                                  DIENST: {d.duty}
                                </button>
                              ))}
                              {dayAllDay.map((ev) => {
                                const isExam = ev.meta?.entryType === 'exam';
                                const isCancelled = ev.meta?.code === 'cancelled';
                                return (
                                  <button
                                    key={ev.id}
                                    type="button"
                                    onClick={() => setInspectedEvent(ev)}
                                    className={`w-full rounded-md border px-2 py-1 text-left text-[11px] font-medium transition-colors hover:bg-slate-900 ${
                                      isCancelled
                                        ? 'border-rose-500/40 text-rose-400 line-through'
                                        : isExam
                                          ? 'border-fuchsia-400/50 text-fuchsia-300'
                                          : 'border-slate-700 text-slate-200'
                                    }`}
                                  >
                                    <div className="truncate">{ev.title}</div>
                                  </button>
                                );
                              })}
                              {dayHw.map((hw) => (
                                <button
                                  key={hw.id}
                                  type="button"
                                  onClick={() => setSubTab('exams_hw')}
                                  className={`w-full rounded-md border-l-2 bg-slate-900 px-2 py-1 text-left text-[10px] transition-colors hover:bg-slate-800 ${
                                    hw.completed
                                      ? 'border-l-slate-600 text-slate-500 line-through'
                                      : 'border-l-emerald-400 text-slate-200'
                                  }`}
                                >
                                  <span className="font-mono font-semibold text-emerald-400">HA {hw.subject}:</span>{' '}
                                  <span className="line-clamp-1">{hw.text}</span>
                                </button>
                              ))}
                              {dayAbs.map((ab) => (
                                <button
                                  key={ab.id}
                                  type="button"
                                  onClick={() => setSubTab('classbook')}
                                  className={`w-full rounded-md border-l-2 bg-slate-900 px-2 py-1 text-left font-mono text-[10px] font-medium transition-colors hover:bg-slate-800 ${
                                    ab.isLate
                                      ? 'border-l-orange-400 text-orange-400'
                                      : 'border-l-rose-500 text-rose-400'
                                  }`}
                                >
                                  {ab.isLate ? 'VERSPÄTUNG' : 'FEHLZEIT'}
                                  {ab.startTime ? ` ${ab.startTime}` : ''}
                                </button>
                              ))}
                              {dayCb.map((cb) => (
                                <button
                                  key={cb.id}
                                  type="button"
                                  onClick={() => setSubTab('classbook')}
                                  className="w-full rounded-md border-l-2 border-l-cyan-400 bg-slate-900 px-2 py-1 text-left text-[10px] text-slate-300 transition-colors hover:bg-slate-800"
                                  title={cb.text}
                                >
                                  <span className="font-mono font-semibold text-cyan-400">
                                    KB{cb.subject ? ` ${cb.subject}` : ''}:
                                  </span>{' '}
                                  <span className="line-clamp-1">{cb.text}</span>
                                </button>
                              ))}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Period Rows + Break Strips */}
                    <div className="divide-y divide-slate-800">
                      {timeSlots.map((slot, rowIdx) => {
                        const prevSlot = rowIdx > 0 ? timeSlots[rowIdx - 1] : null;
                        const gapMinutes = prevSlot ? slot.startMin - prevSlot.endMin : 0;
                        const showBreak = gapMinutes >= 15;

                        return (
                          <div key={slot.key}>
                            {showBreak && (
                              <div className="relative flex items-center justify-center gap-2 border-b border-slate-800 bg-slate-950 py-1 font-mono text-[10px] tracking-wider text-slate-500 uppercase">
                                <Coffee className="h-3 w-3 text-amber-400/70" />
                                {gapMinutes >= 35
                                  ? lang === 'de'
                                    ? `Mittagspause · ${gapMinutes} Min`
                                    : `Lunch · ${gapMinutes}m`
                                  : lang === 'de'
                                    ? `Pause · ${gapMinutes} Min`
                                    : `Break · ${gapMinutes}m`}
                                {showBreak && renderTimeline(rowIdx, 'break')}
                              </div>
                            )}

                            <div className="relative grid grid-cols-[76px_repeat(5,minmax(0,1fr))] gap-px bg-slate-800">
                              {renderTimeline(rowIdx, 'slot')}
                              {/* Period Gutter */}
                              <div className="flex flex-col items-center justify-center bg-slate-950 px-2 py-2.5 text-center font-mono tabular-nums">
                                <span className="text-[10px] font-semibold text-slate-500">
                                  {String(rowIdx + 1).padStart(2, '0')}
                                </span>
                                <span className="mt-0.5 text-xs font-semibold text-slate-200">
                                  {slot.startLabel}
                                </span>
                                <span className="text-[10px] text-slate-600">{slot.endLabel}</span>
                              </div>

                              {/* 5 Day Cells */}
                              {schoolDays.map((day) => {
                                const dk = toLocalDateKey(day);
                                const isToday = dk === todayKey;
                                const cellKey = `${dk}__${slot.key}`;
                                const cellEvents = eventsByDaySlot.get(cellKey) ?? [];

                                return (
                                  <div
                                    key={cellKey}
                                    className={`min-h-[74px] p-1.5 ${
                                      isToday ? 'bg-slate-950/75' : 'bg-slate-900'
                                    }`}
                                  >
                                    {cellEvents.length === 0 ? (
                                      <div className="flex h-full min-h-[60px] items-center justify-center font-mono text-[10px] text-slate-800">
                                        ·
                                      </div>
                                    ) : (
                                      <div className="space-y-1">
                                        {cellEvents.map((ev) => {
                                          const isCancelled = ev.meta?.code === 'cancelled';
                                          const isExam = !isCancelled && ev.meta?.entryType === 'exam';
                                          const isIrregular =
                                            !isCancelled && !isExam && ev.meta?.code === 'irregular';
                                          const startTs = new Date(ev.start).getTime();
                                          const endTs = new Date(ev.end).getTime();
                                          const isLive =
                                            !isCancelled && nowMs >= startTs && nowMs <= endTs;
                                          const progressPct = isLive
                                            ? Math.min(
                                                100,
                                                Math.max(
                                                  4,
                                                  Math.round(((nowMs - startTs) / Math.max(1, endTs - startTs)) * 100)
                                                )
                                              )
                                            : 0;

                                          const railColor = isCancelled
                                            ? '#f43f5e'
                                            : isExam
                                              ? '#d946ef'
                                              : isIrregular
                                                ? '#f59e0b'
                                                : getSubjectRailColor(ev.meta?.subject || ev.title);

                                          const cellSurface = isCancelled
                                            ? 'border-rose-500/35 bg-rose-950/20'
                                            : isExam
                                              ? 'border-fuchsia-400/50 bg-fuchsia-950/25'
                                              : isIrregular
                                                ? 'border-amber-500/45 bg-amber-950/20'
                                                : 'border-slate-800 bg-slate-950/90 hover:border-slate-600';

                                          return (
                                            <button
                                              key={ev.id}
                                              type="button"
                                              onClick={() => setInspectedEvent(ev)}
                                              style={{ borderLeftColor: railColor }}
                                              className={`relative w-full overflow-hidden rounded-md border border-l-2 px-2.5 py-2 text-left transition-colors ${cellSurface} ${
                                                isLive ? 'ring-1 ring-emerald-400' : ''
                                              }`}
                                            >
                                              {/* Row 1: Subject + Room */}
                                              <div className="flex items-start justify-between gap-1.5">
                                                <span
                                                  className={`truncate text-xs font-semibold leading-snug ${
                                                    isCancelled
                                                      ? 'text-rose-400 line-through'
                                                      : isExam
                                                        ? 'text-fuchsia-200'
                                                        : 'text-slate-100'
                                                  }`}
                                                >
                                                  {ev.meta?.subject || ev.title}
                                                </span>
                                                {ev.meta?.room && (
                                                  <span
                                                    className={`inline-flex shrink-0 items-center gap-0.5 rounded-md border px-1 py-0.5 font-mono text-[10px] leading-none tabular-nums ${
                                                      ev.meta.originalRoom
                                                        ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                                                        : isCancelled
                                                          ? 'border-rose-500/30 text-rose-400 line-through'
                                                          : 'border-slate-800 bg-slate-900 text-slate-300'
                                                    }`}
                                                  >
                                                    <MapPin className="h-2.5 w-2.5 opacity-60" />
                                                    {ev.meta.room}
                                                  </span>
                                                )}
                                              </div>

                                              {/* Row 2: Teacher + Status Tag */}
                                              <div className="mt-1 flex items-center justify-between gap-1 text-[10px]">
                                                <span
                                                  className={`inline-flex min-w-0 items-center gap-1 truncate ${
                                                    isCancelled ? 'text-rose-400/70 line-through' : 'text-slate-400'
                                                  }`}
                                                >
                                                  <User className="h-2.5 w-2.5 shrink-0 text-slate-600" />
                                                  <span className="truncate">
                                                    {ev.meta?.teacher || ev.meta?.className || ev.sourceName}
                                                  </span>
                                                  {ev.meta?.originalTeacher && (
                                                    <span className="font-mono text-amber-400/80 line-through">
                                                      {ev.meta.originalTeacher}
                                                    </span>
                                                  )}
                                                </span>

                                                {isLive && (
                                                  <span className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[9px] font-semibold text-emerald-400 uppercase">
                                                    <Radio className="h-2.5 w-2.5 animate-pulse" /> LIVE
                                                  </span>
                                                )}
                                                {!isLive && isCancelled && (
                                                  <span className="shrink-0 font-mono text-[9px] font-semibold text-rose-400 uppercase">
                                                    {lang === 'de' ? 'ENTFALL' : 'CANCEL'}
                                                  </span>
                                                )}
                                                {!isLive && isExam && (
                                                  <span className="shrink-0 font-mono text-[9px] font-semibold text-fuchsia-300 uppercase">
                                                    {ev.meta?.examType || 'PRÜF'}
                                                    {ev.meta?.grade ? ` · ${ev.meta.grade}` : ''}
                                                  </span>
                                                )}
                                                {!isLive && isIrregular && (
                                                  <span className="shrink-0 font-mono text-[9px] font-semibold text-amber-400 uppercase">
                                                    {lang === 'de' ? 'VERTR' : 'SUB'}
                                                  </span>
                                                )}
                                              </div>

                                              {/* Row 3: Note */}
                                              {(ev.meta?.substText || ev.meta?.info) && (
                                                <div
                                                  className={`mt-1 line-clamp-2 border-t pt-1 text-[10px] leading-snug ${
                                                    isExam
                                                      ? 'border-fuchsia-500/25 text-fuchsia-200/90'
                                                      : isCancelled
                                                        ? 'border-rose-500/25 text-rose-300/80'
                                                        : 'border-amber-500/25 text-amber-300/90'
                                                  }`}
                                                >
                                                  {ev.meta.substText || ev.meta.info}
                                                </div>
                                              )}

                                              {showSourceBadgeOnCell && (
                                                <div className="mt-1 flex items-center gap-1 font-mono text-[9px] text-slate-500">
                                                  <span
                                                    className="h-1.5 w-1.5 rounded-full"
                                                    style={{ backgroundColor: ev.color }}
                                                  />
                                                  <span className="truncate">
                                                    {ev.sourceName.replace(/^webuntis\s+/i, '')}
                                                  </span>
                                                </div>
                                              )}

                                              {isLive && (
                                                <div className="absolute right-0 bottom-0 left-0 h-[2px] bg-slate-800">
                                                  <div
                                                    className="h-full bg-emerald-400"
                                                    style={{ width: `${progressPct}%` }}
                                                  />
                                                </div>
                                              )}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Legend Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-950 px-5 py-2.5 font-mono text-[10px] tracking-wider text-slate-400 uppercase">
                  <div className="flex flex-wrap items-center gap-4">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-0.5 bg-sky-400" />
                      {lang === 'de' ? 'Fach' : 'Subject'}
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-amber-400">
                      <span className="h-2.5 w-0.5 bg-amber-400" />
                      {lang === 'de' ? 'Vertretung' : 'Sub'}
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-rose-400">
                      <span className="h-2.5 w-0.5 bg-rose-500" />
                      <span className="line-through">{lang === 'de' ? 'Ausfall' : 'Cancelled'}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-fuchsia-300">
                      <span className="h-2.5 w-0.5 bg-fuchsia-400" />
                      {lang === 'de' ? 'Prüfung' : 'Exam'}
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-emerald-400">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      LIVE
                    </span>
                  </div>
                  <span className="text-slate-600">
                    {lang === 'de' ? 'Klick = Details' : 'Click = Details'}
                  </span>
                </div>
              </div>
              <button
                type="button"
                data-testid="week-next"
                onClick={() => setAnchorDate((d) => addDays(d, 7))}
                aria-label={lang === 'de' ? 'Nächste Woche' : 'Next week'}
                title={lang === 'de' ? 'Nächste Woche' : 'Next week'}
                className="sticky top-1/2 my-auto inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center self-center rounded-lg border border-slate-800 bg-slate-900 text-slate-400 transition-colors hover:border-slate-600 hover:text-amber-400"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              </div>

              {/* Compact Weekly Digest Below the Grid */}
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <SwissSection
                  title={
                    lang === 'de'
                      ? `Prüfungen & Hausaufgaben · KW ${kwNumber}`
                      : `Exams & Homework · W${kwNumber}`
                  }
                  icon={<Award className="h-4 w-4 text-fuchsia-400" />}
                  noPadding
                  action={
                    <button
                      type="button"
                      onClick={() => setSubTab('exams_hw')}
                      className="font-mono text-[11px] font-medium text-amber-400 hover:text-amber-300"
                    >
                      {lang === 'de' ? 'Alle →' : 'All →'}
                    </button>
                  }
                >
                  {weekExams.length === 0 && weekHomeworks.length === 0 ? (
                    <p className="p-6 text-center text-xs text-slate-500">
                      {lang === 'de'
                        ? 'Keine Prüfungen oder Hausaufgaben in dieser Woche.'
                        : 'No exams or homework scheduled for this week.'}
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-800">
                      {weekExams.map((ex) => (
                        <div key={ex.id} className="border-l-2 border-l-fuchsia-400 bg-slate-900 px-4 py-3 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-fuchsia-300">
                              {ex.examType || 'Prüfung'}: {ex.subject}
                            </span>
                            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                              {formatShortDeDate(ex.examDate, locale)}
                              {ex.startTime ? ` · ${ex.startTime}` : ''}
                            </span>
                          </div>
                          {(ex.name || ex.text) && (
                            <p className="mt-1 text-[11px] text-slate-300">{ex.name || ex.text}</p>
                          )}
                        </div>
                      ))}
                      {weekHomeworks.slice(0, 5).map((hw) => (
                        <div key={hw.id} className="border-l-2 border-l-emerald-400 px-4 py-3 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`font-semibold ${
                                hw.completed ? 'text-slate-500 line-through' : 'text-slate-100'
                              }`}
                            >
                              HA · {hw.subject}
                            </span>
                            <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                              {formatShortDeDate(hw.dueDate, locale)}
                            </span>
                          </div>
                          <p className="mt-1 line-clamp-2 text-[11px] text-slate-400">{hw.text}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </SwissSection>

                <SwissSection
                  title={
                    lang === 'de'
                      ? `Mitteilungen & Klassenbuch · KW ${kwNumber}`
                      : `Messages & Classbook · W${kwNumber}`
                  }
                  icon={<Mail className="h-4 w-4 text-cyan-400" />}
                  noPadding
                  action={
                    <button
                      type="button"
                      onClick={() => setSubTab('messages')}
                      className="font-mono text-[11px] font-medium text-amber-400 hover:text-amber-300"
                    >
                      {lang === 'de' ? 'Alle →' : 'All →'}
                    </button>
                  }
                >
                  {weekMessages.length === 0 && weekAbsences.length === 0 && weekClassbook.length === 0 ? (
                    <p className="p-6 text-center text-xs text-slate-500">
                      {lang === 'de'
                        ? 'Keine Mitteilungen, Fehlzeiten oder Klassenbucheinträge in dieser Woche.'
                        : 'No messages, absences, or classbook entries in this week.'}
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-800">
                      {weekMessages.slice(0, 4).map((m) => (
                        <div key={m.id} className="border-l-2 border-l-cyan-400 px-4 py-3 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 truncate font-semibold text-slate-100">
                              {m.unread && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-400" />}
                              <span className="truncate">{m.subject}</span>
                            </span>
                            <span className="shrink-0 font-mono text-[10px] text-slate-400 tabular-nums">
                              {formatShortDeDate(m.date, locale)}
                            </span>
                          </div>
                          {m.body && <p className="mt-1 line-clamp-2 text-[11px] text-slate-400">{m.body}</p>}
                        </div>
                      ))}
                      {weekAbsences.slice(0, 3).map((ab) => (
                        <div
                          key={ab.id}
                          className={`border-l-2 px-4 py-3 text-xs ${
                            ab.isLate ? 'border-l-orange-400' : 'border-l-rose-500'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className={`font-semibold ${ab.isLate ? 'text-orange-400' : 'text-rose-400'}`}>
                              {ab.isLate ? 'Verspätung' : 'Fehlzeit'}
                              {ab.reason ? ` · ${ab.reason}` : ''}
                            </span>
                            <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                              {formatShortDeDate(ab.startDate, locale)}
                              {ab.startTime ? ` ${ab.startTime}` : ''}
                            </span>
                          </div>
                        </div>
                      ))}
                      {weekClassbook.slice(0, 4).map((cb) => (
                        <div key={cb.id} className="border-l-2 border-l-amber-400 px-4 py-3 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-200">
                              KB{cb.subject ? ` · ${cb.subject}` : ''}
                              {cb.teacher ? ` (${cb.teacher})` : ''}
                            </span>
                            <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                              {formatShortDeDate(cb.date, locale)}
                              {cb.time ? ` ${cb.time}` : ''}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-slate-400">{cb.text}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </SwissSection>
              </div>
            </div>
          )}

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
                        className="mt-3 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-1.5 font-mono text-[11px] font-medium text-amber-400 hover:bg-amber-500/20"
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
                      className={`rounded-l-lg px-2 py-1 uppercase ${
                        hwStatusFilter === 'all' ? 'bg-amber-500 font-semibold text-slate-950' : 'text-slate-400'
                      }`}
                    >
                      {lang === 'de' ? 'Alle' : 'All'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setHwStatusFilter('open')}
                      className={`rounded-r-lg border-l border-slate-800 px-2 py-1 uppercase ${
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
                        className="mt-3 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-1.5 font-mono text-[11px] font-medium text-amber-400 hover:bg-amber-500/20"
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
              icon={msgBox === 'sent' ? <Send className="h-4 w-4 text-amber-400" /> : <Mail className="h-4 w-4 text-cyan-400" />}
              noPadding
              action={
                <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950 font-mono text-[10px]">
                  <button
                    type="button"
                    onClick={() => setMsgBox('incoming')}
                    className={`rounded-l-lg px-2.5 py-1 uppercase transition-colors ${
                      msgBox === 'incoming'
                        ? 'bg-amber-500 font-semibold text-slate-950'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {lang === 'de' ? 'Posteingang' : 'Inbox'} [{scopeFilter === 'week' ? weekMessages.length : allMessages.length}]
                  </button>
                  <button
                    type="button"
                    onClick={() => setMsgBox('sent')}
                    className={`rounded-r-lg border-l border-slate-800 px-2.5 py-1 uppercase transition-colors ${
                      msgBox === 'sent'
                        ? 'bg-amber-500 font-semibold text-slate-950'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {lang === 'de' ? 'Gesendet' : 'Sent'} [{scopeFilter === 'week' ? weekSentMessages.length : allSentMessages.length}]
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
                      className="mt-3 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-1.5 font-mono text-[11px] font-medium text-amber-400 hover:bg-amber-500/20"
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
              {/* Swiss Hairline 4-Cell Summary Strip */}
              <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-slate-800 bg-slate-800 sm:grid-cols-4">
                <SwissMetricCell
                  label="Fehlzeiten"
                  value={visibleAbsences.filter((a) => !a.isLate).length}
                  accent="danger"
                />
                <SwissMetricCell label="Verspätungen" value={lateCount} accent="gold" />
                <SwissMetricCell
                  label="Unentschuldigt"
                  value={unexcusedCount}
                  accent={unexcusedCount > 0 ? 'danger' : 'emerald'}
                />
                <SwissMetricCell label="Klassenbucheinträge" value={visibleClassbook.length} accent="neon" />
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
                          className="mt-3 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-1.5 font-mono text-[11px] font-medium text-amber-400 hover:bg-amber-500/20"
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
                          className="mt-3 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-1.5 font-mono text-[11px] font-medium text-amber-400 hover:bg-amber-500/20"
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

              {/* Klassendienste (Ordnungsdienst) & Befreiungen */}
              {(visibleClassServices.length > 0 || visibleExemptions.length > 0) && (
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                  {visibleClassServices.length > 0 && (
                    <SwissSection
                      title={`${lang === 'de' ? 'Klassendienste / Ordnungsdienst' : 'Class Duties'} (${visibleClassServices.length})`}
                      icon={<ClipboardList className="h-4 w-4 text-amber-400" />}
                      noPadding
                    >
                      <div className="max-h-72 divide-y divide-slate-800 overflow-y-auto">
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
        </>
      )}

      {inspectedEvent && (
        <EventDetailModal
          event={inspectedEvent}
          source={sources.find((s) => s.id === inspectedEvent.sourceId)}
          onClose={() => setInspectedEvent(null)}
        />
      )}
    </div>
  );
}

export function TimetablesView(props: TimetablesViewProps) {
  return <TimetablesViewSwiss {...props} />;
}
