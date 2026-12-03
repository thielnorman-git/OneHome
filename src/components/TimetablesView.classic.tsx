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
  Sparkles,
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
import { SchoolRankingCardClassic as SchoolRankingCard } from './webuntis/SchoolRankingCard.classic';
import { extractHolidayInfo, extractSchoolExtras, findHolidayForDay } from './webuntis/webUntisHelpers';
import { useI18n } from '../i18n';

interface TimetablesViewProps {
  events: CalendarEvent[];
  sources: CalendarSource[];
  webUntisData?: WebUntisSourceExtras[];
  activeProfile?: FamilyProfile | null;
  onSyncCalendars: () => Promise<void>;
}

type SchoolSubTab = 'timetable' | 'exams_hw' | 'messages' | 'classbook';

const DEFAULT_UNTIS_WEB_URL = 'http://192.168.1.145/untis';

/** Consistent, subtle subject accent colors for regular lessons */
function getSubjectAccent(subject?: string): { bar: string; bg: string; border: string } {
  const s = (subject ?? '').toLowerCase();
  if (/^ma|mathe/.test(s)) return { bar: '#38bdf8', bg: 'bg-sky-500/8', border: 'border-sky-500/25' };
  if (/^de|deutsch/.test(s)) return { bar: '#818cf8', bg: 'bg-indigo-500/8', border: 'border-indigo-500/25' };
  if (/^en|engl/.test(s)) return { bar: '#60a5fa', bg: 'bg-blue-500/8', border: 'border-blue-500/25' };
  if (/^bio|^ch|^ph|^nawi|^natur|chemie|physik/.test(s))
    return { bar: '#34d399', bg: 'bg-emerald-500/8', border: 'border-emerald-500/25' };
  if (/^sp|sport|schwimm/.test(s)) return { bar: '#a3e635', bg: 'bg-lime-500/8', border: 'border-lime-500/25' };
  if (/^ku|^mu|kunst|musik|darst/.test(s))
    return { bar: '#f472b6', bg: 'bg-pink-500/8', border: 'border-pink-500/25' };
  if (/^ge|^ek|^geo|^pw|^pol|^eth|^rel|gesch|erdk|ethik/.test(s))
    return { bar: '#2dd4bf', bg: 'bg-teal-500/8', border: 'border-teal-500/25' };
  if (/^inf|^it|^wat|technik|werk/.test(s))
    return { bar: '#a78bfa', bg: 'bg-violet-500/8', border: 'border-violet-500/25' };
  if (/^fr|^es|^la|franz|span|latein/.test(s))
    return { bar: '#fb923c', bg: 'bg-orange-500/8', border: 'border-orange-500/25' };

  // Deterministic fallback palette
  const palette = [
    { bar: '#22d3ee', bg: 'bg-cyan-500/8', border: 'border-cyan-500/25' },
    { bar: '#38bdf8', bg: 'bg-sky-500/8', border: 'border-sky-500/25' },
    { bar: '#34d399', bg: 'bg-emerald-500/8', border: 'border-emerald-500/25' },
    { bar: '#818cf8', bg: 'bg-indigo-500/8', border: 'border-indigo-500/25' },
  ];
  let hash = 0;
  for (let i = 0; i < s.length; i += 1) hash = (hash * 31 + s.charCodeAt(i)) | 0;
  return palette[Math.abs(hash) % palette.length];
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

export function TimetablesViewClassic({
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

  // Refresh live "currently running lesson" indicator once a minute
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
        // Default to first active child so the weekly timetable grid isn't doubled-up by default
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

  // Monday – Friday columns (classic school timetable) + full Mon-Sun range for extras matching
  const weekStart = useMemo(() => startOfIsoWeek(anchorDate), [anchorDate]);
  const fullWeekDays = useMemo(() => getWeekDays(weekStart), [weekStart]);
  const schoolDays = useMemo(() => fullWeekDays.slice(0, 5), [fullWeekDays]);
  const weekStartKey = toLocalDateKey(fullWeekDays[0]);
  const weekEndKey = toLocalDateKey(fullWeekDays[6]);
  const kwNumber = getIsoWeekNumber(weekStart);
  const todayKey = toLocalDateKey(new Date());

  const isInActiveWeek = (dateStr: string) => dateStr >= weekStartKey && dateStr <= weekEndKey;

  // Aggregated structured school data for selected source(s)
  const allHomeworks = useMemo<WebUntisHomeworkItem[]>(
    () => filteredExtras.flatMap((x) => x.homeworks).sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    [filteredExtras]
  );
  const allExams = useMemo<WebUntisExamItem[]>(
    () => filteredExtras.flatMap((x) => x.exams).sort((a, b) => a.examDate.localeCompare(b.examDate)),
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

  // Week-filtered slices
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

  // Build dynamic period time rows + automatic break detection + per-day badge counts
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
    <div className="space-y-4">
      {/* ═══ TOP COMMAND BAR ═══ */}
      <div className="np-card rounded-3xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-amber-500/25 to-cyan-500/20 text-amber-300 shadow-inner">
              <GraduationCap className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold tracking-tight text-white">
                  {lang === 'de' ? 'WebUntis Schul-Hub' : 'WebUntis School Hub'}
                </h2>
                <span className="rounded-lg bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-300">
                  KW {kwNumber}
                </span>
                {activeClassName && (
                  <span className="rounded-lg bg-slate-800 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-200">
                    {activeClassName}
                  </span>
                )}
                {nextHoliday && (
                  <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    <Palmtree className="h-3 w-3" />
                    {nextHoliday.isActiveNow
                      ? nextHoliday.holiday.name
                      : `${nextHoliday.holiday.name} in ${nextHoliday.daysUntil}T`}
                  </span>
                )}
                {historyRangeLabel && (
                  <span
                    title={
                      lang === 'de'
                        ? 'Vergangene Tage werden lokal im Verlauf gespeichert und nicht gelöscht'
                        : 'Past days are persisted locally'
                    }
                    className="hidden items-center gap-1 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300 xl:inline-flex"
                  >
                    <History className="h-3 w-3" />
                    {historyRangeLabel}
                  </span>
                )}
              </div>
              <p className="flex flex-wrap items-center gap-x-2 text-xs text-slate-400">
                <span>
                  {schoolDays[0].toLocaleDateString(locale, { day: '2-digit', month: 'long' })} –{' '}
                  {schoolDays[4].toLocaleDateString(locale, { day: '2-digit', month: 'long', year: 'numeric' })}
                </span>
                {classTeachers.length > 0 && (
                  <span className="text-[11px] text-slate-400">· KL: {classTeachers.join(', ')}</span>
                )}
                {latestImportTime && (
                  <span className="font-mono text-[10px] text-slate-500">
                    · Plan-Stand{' '}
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

          {/* Navigation + Export + Sync */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-xl border border-slate-800 bg-slate-950 p-0.5">
              <button
                type="button"
                onClick={() => setAnchorDate((d) => addDays(d, -7))}
                className="rounded-lg p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white"
                title={lang === 'de' ? 'Vorherige Woche' : 'Previous week'}
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setAnchorDate(atLocalNoon(new Date()))}
                className="rounded-lg px-3 py-1 text-xs font-semibold text-slate-200 transition hover:bg-slate-800 hover:text-white"
              >
                {lang === 'de' ? 'Heute' : 'Today'}
              </button>
              <button
                type="button"
                onClick={() => setAnchorDate((d) => addDays(d, 7))}
                className="rounded-lg p-1.5 text-slate-300 transition hover:bg-slate-800 hover:text-white"
                title={lang === 'de' ? 'Nächste Woche' : 'Next week'}
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>

            {untisSources.length > 0 && (
              <div className="flex items-center rounded-xl border border-slate-800 bg-slate-950 p-0.5">
                <a
                  href={icsRelativeUrl}
                  download
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
                  title={
                    lang === 'de'
                      ? 'Stundenplan, Prüfungen, HA & Mitteilungen als .ics herunterladen'
                      : 'Download combined .ics calendar'
                  }
                >
                  <Download className="h-3.5 w-3.5 text-cyan-400" />
                  <span>.ics</span>
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopyIcsUrl()}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-400 hover:bg-slate-800 hover:text-white"
                  title={
                    lang === 'de'
                      ? 'Kalender-Abo-URL kopieren (z. B. für Apple/Google Kalender)'
                      : 'Copy .ics subscription URL'
                  }
                >
                  {copiedIcs ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedIcs && (
                    <span className="text-[11px] text-emerald-300">
                      {lang === 'de' ? 'Kopiert' : 'Copied'}
                    </span>
                  )}
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowLiveFrame((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                showLiveFrame
                  ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Globe className="h-3.5 w-3.5" />
              <span>{showLiveFrame ? (lang === 'de' ? 'Hub-Ansicht' : 'Hub View') : 'Untis Live'}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleSync()}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>Sync</span>
            </button>
          </div>
        </div>

        {/* Integrated Child Selector + Quick Week Pulse Strip */}
        {untisSources.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {activeProfile && assignedIds.length > 1 && (
                <button
                  type="button"
                  onClick={() => setSelectedSourceId('PROFILE')}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                    selectedSourceId === 'PROFILE'
                      ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-slate-950 text-slate-300 hover:text-white'
                  }`}
                >
                  <span>
                    {activeProfile.avatar ||
                      activeProfile.initials ||
                      (activeProfile.displayName || activeProfile.name).slice(0, 2).toUpperCase()}
                  </span>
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
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                      selectedSourceId === src.id
                        ? 'border-amber-400/55 bg-amber-500/15 text-amber-100 shadow-sm'
                        : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700 hover:text-white'
                    }`}
                  >
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: src.color }} />
                    <span>{label}</span>
                    {src.error && (
                      <span
                        className="ml-0.5 rounded bg-rose-500/25 px-1 text-[10px] text-rose-300"
                        title={src.error}
                      >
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
                  className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                    selectedSourceId === 'ALL'
                      ? 'border-amber-400/55 bg-amber-500/15 text-amber-100'
                      : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                  }`}
                >
                  {lang === 'de' ? 'Alle zusammen' : 'All combined'}
                </button>
              )}
            </div>

            {/* Compact Week KPI Pills */}
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="inline-flex items-center gap-1 rounded-lg bg-slate-950/80 px-2 py-1 text-slate-300">
                <BookOpen className="h-3 w-3 text-cyan-400" />
                <strong className="text-white tabular-nums">{weekStats.total}</strong> Std
              </span>
              {weekStats.cancelled > 0 && (
                <span className="inline-flex items-center gap-1 rounded-lg bg-rose-500/15 px-2 py-1 font-semibold text-rose-300">
                  <XCircle className="h-3 w-3" /> {weekStats.cancelled} Entfall
                </span>
              )}
              {weekStats.subst > 0 && (
                <span className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 px-2 py-1 font-semibold text-amber-200">
                  <AlertTriangle className="h-3 w-3" /> {weekStats.subst} Vertr.
                </span>
              )}
              {weekStats.exams > 0 && (
                <button
                  type="button"
                  onClick={() => setSubTab('exams_hw')}
                  className="inline-flex items-center gap-1 rounded-lg bg-fuchsia-500/20 px-2 py-1 font-semibold text-fuchsia-200 hover:brightness-110"
                >
                  <Award className="h-3 w-3" /> {weekStats.exams} Prüf.
                </button>
              )}
              {openWeekHwCount > 0 && (
                <button
                  type="button"
                  onClick={() => setSubTab('exams_hw')}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2 py-1 font-semibold text-emerald-300 hover:brightness-110"
                >
                  <ClipboardList className="h-3 w-3" /> {openWeekHwCount} HA
                </button>
              )}
              {unreadMessagesCount > 0 && (
                <button
                  type="button"
                  onClick={() => setSubTab('messages')}
                  className="inline-flex items-center gap-1 rounded-lg bg-sky-500/20 px-2 py-1 font-semibold text-sky-200 hover:brightness-110"
                >
                  <Mail className="h-3 w-3" /> {unreadMessagesCount} neu
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Embedded Live Untis Frame OR Redesigned School-Hub */}
      {showLiveFrame ? (
        <div className="np-card overflow-hidden rounded-3xl">
          <iframe
            title="Untis Timetable"
            src={liveFrameUrl}
            className="h-[75vh] w-full border-0 bg-slate-950"
          />
        </div>
      ) : (
        <>
          {/* ═══ SMILEY PUNCTUALITY & CLASSBOOK RANKING ═══ */}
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
            }}
          />

          {/* ═══ SUB-NAVIGATION BAR ═══ */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap items-center gap-1 rounded-2xl border border-slate-800 bg-slate-950/90 p-1">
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
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                      active
                        ? 'bg-gradient-to-r from-amber-500/25 to-amber-500/10 text-amber-100 ring-1 ring-amber-500/35'
                        : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{item.label}</span>
                    <span
                      className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] ${
                        active ? 'bg-amber-500/25 text-amber-100' : 'bg-slate-800 text-slate-400'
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
                <div className="inline-flex items-center rounded-xl border border-slate-800 bg-slate-950 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setScopeFilter('week')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium transition ${
                      scopeFilter === 'week' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span>{lang === 'de' ? `KW ${kwNumber}` : `W${kwNumber}`}</span>
                    <span className="rounded bg-slate-900/90 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                      {activeWeekCount}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setScopeFilter('all')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-medium transition ${
                      scopeFilter === 'all' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <span>{lang === 'de' ? 'Gesamtes Schuljahr' : 'Full school year'}</span>
                    <span className="rounded bg-slate-900/90 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                      {activeAllCount}
                    </span>
                  </button>
                </div>
              );
            })()}
          </div>

          {/* ═══════════════════════════════════════════════════════════════════ */}
          {/* TAB 1: REDESIGNED MODERN WOCHENPLAN                                */}
          {/* ═══════════════════════════════════════════════════════════════════ */}
          {subTab === 'timetable' && (
            <div className="space-y-4">
              {(systemMessage || newsOfDay.length > 0) && (
                <div className="np-card rounded-2xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs">
                  <div className="flex items-center gap-1.5 font-bold text-amber-300">
                    <Megaphone className="h-3.5 w-3.5" />
                    <span>{lang === 'de' ? 'Nachrichten zum Tag / Schwarzes Brett' : 'School Announcements'}</span>
                  </div>
                  {systemMessage && <p className="mt-1 text-slate-200">{systemMessage}</p>}
                  {newsOfDay.map((n) => (
                    <p key={n.id} className="mt-1 text-slate-200">
                      <strong className="text-white">{n.subject}:</strong> {n.text}
                    </p>
                  ))}
                </div>
              )}

              <div className="np-card overflow-hidden rounded-3xl border border-slate-800/90">
                <div className="overflow-x-auto p-3.5 sm:p-4">
                  <div className="min-w-[820px]">
                    {/* Day Column Header Row */}
                    <div className="grid grid-cols-[74px_repeat(5,minmax(0,1fr))] gap-2 pb-2.5">
                      <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-800/80 bg-slate-950/70 px-2 py-2 text-center">
                        <span className="font-mono text-[10px] font-bold tracking-wider text-slate-500 uppercase">
                          KW {kwNumber}
                        </span>
                        <span className="text-[10px] text-slate-500">
                          {lang === 'de' ? 'Stunde' : 'Period'}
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
                            className={`relative overflow-hidden rounded-2xl border px-3.5 py-2.5 transition ${
                              isToday
                                ? 'border-amber-400/50 bg-gradient-to-br from-amber-500/20 via-amber-500/10 to-slate-900 shadow-md shadow-amber-950/30'
                                : dayHoliday
                                  ? 'border-emerald-500/40 bg-emerald-500/10'
                                  : isPast
                                    ? 'border-slate-800/60 bg-slate-900/45'
                                    : 'border-slate-800/90 bg-slate-900/80'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div>
                                <div
                                  className={`text-[11px] font-bold tracking-wide uppercase ${
                                    isToday ? 'text-amber-300' : isPast ? 'text-slate-400' : 'text-slate-300'
                                  }`}
                                >
                                  {day.toLocaleDateString(locale, { weekday: 'long' })}
                                </div>
                                <div className="mt-0.5 flex items-baseline gap-1.5">
                                  <span
                                    className={`font-mono text-lg font-black leading-none ${
                                      isToday ? 'text-white' : isPast ? 'text-slate-400' : 'text-slate-100'
                                    }`}
                                  >
                                    {String(day.getDate()).padStart(2, '0')}
                                  </span>
                                  <span className="text-[11px] text-slate-500">
                                    {day.toLocaleDateString(locale, { month: 'short' })}
                                  </span>
                                </div>
                              </div>

                              {isToday && (
                                <span className="rounded-full bg-amber-400/25 px-2 py-0.5 text-[10px] font-extrabold tracking-wide text-amber-200 uppercase ring-1 ring-amber-400/40">
                                  {lang === 'de' ? 'Heute' : 'Today'}
                                </span>
                              )}
                              {!isToday && dayHoliday && (
                                <span className="rounded-md bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-200">
                                  {dayHoliday.name}
                                </span>
                              )}
                            </div>

                            {/* Day Micro-Indicators */}
                            {(summary.exams > 0 ||
                              summary.cancelled > 0 ||
                              summary.subst > 0 ||
                              dayHwCount > 0 ||
                              dayCbCount > 0) && (
                              <div className="mt-2 flex flex-wrap items-center gap-1">
                                {summary.exams > 0 && (
                                  <span className="rounded-md bg-fuchsia-500/25 px-1.5 py-0.5 text-[9px] font-bold text-fuchsia-200">
                                    {summary.exams} Prüf.
                                  </span>
                                )}
                                {summary.cancelled > 0 && (
                                  <span className="rounded-md bg-rose-500/20 px-1.5 py-0.5 text-[9px] font-bold text-rose-300">
                                    {summary.cancelled} Entf.
                                  </span>
                                )}
                                {summary.subst > 0 && (
                                  <span className="rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-200">
                                    {summary.subst} Vertr.
                                  </span>
                                )}
                                {dayHwCount > 0 && (
                                  <span className="rounded-md bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-bold text-emerald-300">
                                    {dayHwCount} HA
                                  </span>
                                )}
                                {dayCbCount > 0 && (
                                  <span className="rounded-md bg-indigo-500/25 px-1.5 py-0.5 text-[9px] font-bold text-indigo-200">
                                    {dayCbCount} KB
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* All-Day / Due Homework / Absence / Classbook Banner Strip */}
                    {hasBannerRow && (
                      <div className="mb-2 grid grid-cols-[74px_repeat(5,minmax(0,1fr))] gap-2">
                        <div className="flex flex-col items-center justify-center rounded-xl border border-fuchsia-500/25 bg-fuchsia-500/8 px-1.5 py-2 text-center">
                          <Sparkles className="h-3.5 w-3.5 text-fuchsia-300" />
                          <span className="mt-0.5 text-[9px] font-bold tracking-wide text-fuchsia-200 uppercase">
                            {lang === 'de' ? 'Tagesinfo' : 'All-Day'}
                          </span>
                        </div>
                        {schoolDays.map((day) => {
                          const dk = toLocalDateKey(day);
                          const dayAllDay = allDayByDay.get(dk) ?? [];
                          const dayHw = weekHomeworks.filter((h) => h.dueDate === dk);
                          const dayAbs = weekAbsences.filter((a) => a.startDate <= dk && a.endDate >= dk);
                          const dayCb = weekClassbook.filter((c) => c.date === dk);
                          return (
                            <div
                              key={`banner-${dk}`}
                              className="space-y-1 rounded-xl border border-slate-800/60 bg-slate-950/50 p-1.5"
                            >
                              {dayAllDay.map((ev) => {
                                const isExam = ev.meta?.entryType === 'exam';
                                const isCancelled = ev.meta?.code === 'cancelled';
                                return (
                                  <button
                                    key={ev.id}
                                    type="button"
                                    onClick={() => setInspectedEvent(ev)}
                                    className={`w-full rounded-lg border px-2 py-1 text-left text-[11px] font-semibold transition hover:brightness-110 ${
                                      isCancelled
                                        ? 'border-rose-500/45 bg-rose-500/15 text-rose-300 line-through'
                                        : isExam
                                          ? 'border-fuchsia-500/55 bg-fuchsia-500/20 text-fuchsia-200'
                                          : 'border-indigo-500/40 bg-indigo-500/15 text-indigo-200'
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
                                  className={`w-full rounded-lg border px-2 py-1 text-left text-[10px] transition hover:brightness-110 ${
                                    hw.completed
                                      ? 'border-slate-800 bg-slate-900/60 text-slate-400 line-through'
                                      : 'border-emerald-500/35 bg-emerald-500/12 text-emerald-200'
                                  }`}
                                >
                                  <span className="font-bold">HA {hw.subject}:</span>{' '}
                                  <span className="line-clamp-1">{hw.text}</span>
                                </button>
                              ))}
                              {dayAbs.map((ab) => (
                                <button
                                  key={ab.id}
                                  type="button"
                                  onClick={() => setSubTab('classbook')}
                                  className={`w-full rounded-lg border px-2 py-1 text-left text-[10px] font-semibold transition hover:brightness-110 ${
                                    ab.isLate
                                      ? 'border-orange-500/45 bg-orange-500/15 text-orange-200'
                                      : 'border-rose-500/45 bg-rose-500/15 text-rose-200'
                                  }`}
                                >
                                  {ab.isLate ? '⏰ Verspätung' : 'Fehlzeit'}
                                  {ab.startTime ? ` (${ab.startTime})` : ''}
                                </button>
                              ))}
                              {dayCb.map((cb) => (
                                <button
                                  key={cb.id}
                                  type="button"
                                  onClick={() => setSubTab('classbook')}
                                  className="w-full rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-2 py-1 text-left text-[10px] text-indigo-200 transition hover:brightness-110"
                                  title={cb.text}
                                >
                                  <span className="font-bold">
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

                    {/* Timed Period Rows with Automatic Break Dividers */}
                    <div className="space-y-2">
                      {timeSlots.map((slot, rowIdx) => {
                        const prevSlot = rowIdx > 0 ? timeSlots[rowIdx - 1] : null;
                        const gapMinutes = prevSlot ? slot.startMin - prevSlot.endMin : 0;
                        const showBreak = gapMinutes >= 15;

                        return (
                          <div key={slot.key} className="space-y-2">
                            {showBreak && (
                              <div className="flex items-center gap-2 px-1 py-0.5">
                                <div className="h-px flex-1 bg-gradient-to-r from-transparent via-slate-800 to-slate-800" />
                                <span className="inline-flex items-center gap-1 rounded-full border border-slate-800 bg-slate-950/90 px-2.5 py-0.5 font-mono text-[10px] text-slate-400">
                                  <Coffee className="h-2.5 w-2.5 text-amber-400/80" />
                                  {gapMinutes >= 35
                                    ? lang === 'de'
                                      ? `Mittagspause · ${gapMinutes} Min`
                                      : `Lunch break · ${gapMinutes}m`
                                    : lang === 'de'
                                      ? `Pause · ${gapMinutes} Min`
                                      : `Break · ${gapMinutes}m`}
                                </span>
                                <div className="h-px flex-1 bg-gradient-to-l from-transparent via-slate-800 to-slate-800" />
                              </div>
                            )}

                            <div className="grid grid-cols-[74px_repeat(5,minmax(0,1fr))] gap-2">
                              {/* Period Time Gutter */}
                              <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-800/70 bg-slate-950/75 px-1.5 py-2 text-center">
                                <span className="rounded-md bg-slate-800/80 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-300">
                                  {rowIdx + 1}.
                                </span>
                                <span className="mt-1 font-mono text-xs font-bold text-slate-100 tabular-nums">
                                  {slot.startLabel}
                                </span>
                                <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                                  {slot.endLabel}
                                </span>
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
                                    className={`min-h-[76px] rounded-2xl border p-1.5 transition ${
                                      isToday
                                        ? 'border-amber-500/25 bg-amber-500/[0.03]'
                                        : 'border-slate-800/50 bg-slate-950/35'
                                    }`}
                                  >
                                    {cellEvents.length === 0 ? (
                                      <div className="flex h-full min-h-[62px] items-center justify-center text-[10px] text-slate-800">
                                        —
                                      </div>
                                    ) : (
                                      <div className="space-y-1.5">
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

                                          const subjectAccent = getSubjectAccent(ev.meta?.subject || ev.title);
                                          const leftBarColor = isCancelled
                                            ? '#f43f5e'
                                            : isExam
                                              ? '#d946ef'
                                              : isIrregular
                                                ? '#f59e0b'
                                                : subjectAccent.bar;

                                          const cardClass = isCancelled
                                            ? 'border-rose-500/45 bg-rose-950/30 opacity-85'
                                            : isExam
                                              ? 'border-fuchsia-500/65 bg-gradient-to-br from-fuchsia-500/20 to-purple-950/35 shadow-sm shadow-fuchsia-950/40'
                                              : isIrregular
                                                ? 'border-amber-500/55 bg-gradient-to-br from-amber-500/16 to-amber-950/25'
                                                : `${subjectAccent.border} ${subjectAccent.bg}`;

                                          return (
                                            <button
                                              key={ev.id}
                                              type="button"
                                              onClick={() => setInspectedEvent(ev)}
                                              style={{ borderLeftColor: leftBarColor }}
                                              className={`group relative w-full overflow-hidden rounded-xl border border-l-[3px] px-2.5 py-2 text-left transition duration-150 hover:-translate-y-0.5 hover:shadow-md hover:brightness-110 ${cardClass} ${
                                                isLive ? 'ring-2 ring-emerald-400/70' : ''
                                              }`}
                                            >
                                              {/* Row 1: Subject + Room */}
                                              <div className="flex items-start justify-between gap-1.5">
                                                <span
                                                  className={`truncate text-xs font-bold leading-snug ${
                                                    isCancelled
                                                      ? 'text-rose-300 line-through'
                                                      : isExam
                                                        ? 'text-fuchsia-100'
                                                        : 'text-white'
                                                  }`}
                                                >
                                                  {ev.meta?.subject || ev.title}
                                                </span>
                                                {ev.meta?.room && (
                                                  <span
                                                    className={`inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                                      ev.meta.originalRoom
                                                        ? 'bg-amber-500/30 text-amber-100 ring-1 ring-amber-400/40'
                                                        : isExam
                                                          ? 'bg-fuchsia-950/90 text-fuchsia-200'
                                                          : isCancelled
                                                            ? 'bg-rose-950/80 text-rose-300 line-through'
                                                            : 'bg-slate-950/80 text-slate-200'
                                                    }`}
                                                  >
                                                    <MapPin className="h-2.5 w-2.5 opacity-60" />
                                                    {ev.meta.room}
                                                  </span>
                                                )}
                                              </div>

                                              {/* Row 2: Teacher + Status Pill */}
                                              <div className="mt-1 flex items-center justify-between gap-1 text-[10px]">
                                                <span
                                                  className={`inline-flex min-w-0 items-center gap-1 truncate ${
                                                    isCancelled
                                                      ? 'text-rose-200/70 line-through'
                                                      : 'text-slate-300'
                                                  }`}
                                                >
                                                  <User className="h-2.5 w-2.5 shrink-0 opacity-60" />
                                                  <span className="truncate">
                                                    {ev.meta?.teacher || ev.meta?.className || ev.sourceName}
                                                  </span>
                                                  {ev.meta?.originalTeacher && (
                                                    <span className="text-amber-300/80 line-through">
                                                      {ev.meta.originalTeacher}
                                                    </span>
                                                  )}
                                                </span>

                                                {isLive && (
                                                  <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-emerald-500/25 px-1.5 py-0.5 text-[9px] font-extrabold text-emerald-300 uppercase">
                                                    <Radio className="h-2.5 w-2.5 animate-pulse" />
                                                    {lang === 'de' ? 'Läuft' : 'Live'}
                                                  </span>
                                                )}
                                                {!isLive && isCancelled && (
                                                  <span className="shrink-0 rounded-md bg-rose-500/25 px-1.5 py-0.5 text-[9px] font-extrabold text-rose-200 uppercase">
                                                    {lang === 'de' ? 'Entfall' : 'Cancelled'}
                                                  </span>
                                                )}
                                                {!isLive && isExam && (
                                                  <span className="shrink-0 rounded-md bg-fuchsia-500/35 px-1.5 py-0.5 text-[9px] font-extrabold text-fuchsia-100 uppercase">
                                                    {ev.meta?.examType || (lang === 'de' ? 'Prüfung' : 'Exam')}
                                                    {ev.meta?.grade ? ` · ${ev.meta.grade}` : ''}
                                                  </span>
                                                )}
                                                {!isLive && isIrregular && (
                                                  <span className="shrink-0 rounded-md bg-amber-500/30 px-1.5 py-0.5 text-[9px] font-extrabold text-amber-100 uppercase">
                                                    {lang === 'de' ? 'Vertr.' : 'Sub'}
                                                  </span>
                                                )}
                                              </div>

                                              {/* Row 3: Substitution / Info note pill */}
                                              {(ev.meta?.substText || ev.meta?.info) && (
                                                <div
                                                  className={`mt-1.5 line-clamp-2 rounded-md px-1.5 py-0.5 text-[10px] leading-snug ${
                                                    isExam
                                                      ? 'bg-fuchsia-950/60 text-fuchsia-200'
                                                      : isCancelled
                                                        ? 'bg-rose-950/60 text-rose-200/85'
                                                        : 'bg-amber-950/50 text-amber-200'
                                                  }`}
                                                >
                                                  {ev.meta.substText || ev.meta.info}
                                                </div>
                                              )}

                                              {/* Multi-child badge when viewing ALL */}
                                              {showSourceBadgeOnCell && (
                                                <div className="mt-1 flex items-center gap-1 text-[9px] text-slate-400">
                                                  <span
                                                    className="h-1.5 w-1.5 rounded-full"
                                                    style={{ backgroundColor: ev.color }}
                                                  />
                                                  <span className="truncate">
                                                    {ev.sourceName.replace(/^webuntis\s+/i, '')}
                                                  </span>
                                                </div>
                                              )}

                                              {/* Live lesson progress bar */}
                                              {isLive && (
                                                <div className="absolute right-0 bottom-0 left-0 h-0.5 bg-slate-900">
                                                  <div
                                                    className="h-full bg-emerald-400 transition-all"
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

                {/* Sleek Legend Footer */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 bg-slate-950/50 px-4 py-2.5 text-[11px] text-slate-400">
                  <div className="flex flex-wrap items-center gap-3.5">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-1 rounded-full bg-sky-400" />
                      {lang === 'de' ? 'Fachfarben' : 'Subjects'}
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-amber-200">
                      <span className="h-2.5 w-2.5 rounded border border-amber-500/60 bg-amber-500/30" />
                      {lang === 'de' ? 'Vertretung / Raum' : 'Substitution'}
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-rose-300">
                      <span className="h-2.5 w-2.5 rounded border border-rose-500/60 bg-rose-500/30" />
                      <span className="line-through">{lang === 'de' ? 'Ausfall' : 'Cancelled'}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-fuchsia-300">
                      <span className="h-2.5 w-2.5 rounded border border-fuchsia-500/60 bg-fuchsia-500/35" />
                      {lang === 'de' ? 'Prüfung / Klassenarbeit' : 'Exam'}
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-emerald-300">
                      <span className="h-2 w-2 rounded-full bg-emerald-400" />
                      {lang === 'de' ? 'Läuft gerade' : 'Live now'}
                    </span>
                  </div>
                  <span className="text-[10px] text-slate-500">
                    {lang === 'de'
                      ? 'Tipp: Stunde anklicken für Raum, Lehrkraft & Details'
                      : 'Click any lesson for full details'}
                  </span>
                </div>
              </div>

              {/* Compact Weekly School Panels Below the Grid */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {/* Exams & Homeworks (this week) */}
                <div className="np-card rounded-3xl p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Award className="h-4 w-4 text-fuchsia-400" />
                      <h3 className="text-sm font-bold text-white">
                        {lang === 'de'
                          ? `Prüfungen & Hausaufgaben (KW ${kwNumber})`
                          : `Exams & Homework (W${kwNumber})`}
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSubTab('exams_hw')}
                      className="text-xs font-medium text-cyan-400 hover:underline"
                    >
                      {lang === 'de' ? 'Alle anzeigen' : 'View all'}
                    </button>
                  </div>

                  {weekExams.length === 0 && weekHomeworks.length === 0 ? (
                    <p className="rounded-xl border border-slate-800/80 bg-slate-950/40 px-3 py-4 text-center text-xs text-slate-500">
                      {lang === 'de'
                        ? 'Keine Prüfungen oder Hausaufgaben in dieser Woche.'
                        : 'No exams or homework scheduled for this week.'}
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {weekExams.map((ex) => (
                        <div
                          key={ex.id}
                          className="rounded-xl border border-fuchsia-500/40 bg-fuchsia-500/10 p-2.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-fuchsia-200">
                              {ex.examType || 'Prüfung'}: {ex.subject}
                            </span>
                            <span className="font-mono text-[11px] text-fuchsia-300">
                              {formatShortDeDate(ex.examDate, locale)}
                              {ex.startTime ? ` · ${ex.startTime}` : ''}
                            </span>
                          </div>
                          {(ex.name || ex.text) && (
                            <p className="mt-0.5 text-[11px] text-slate-300">{ex.name || ex.text}</p>
                          )}
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-slate-400">
                            {ex.rooms.length > 0 && <span>Raum {ex.rooms.join(', ')}</span>}
                            {ex.teachers.length > 0 && <span>{ex.teachers.join(', ')}</span>}
                            {ex.grade && (
                              <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-bold text-emerald-300">
                                Note: {ex.grade}
                              </span>
                            )}
                          </div>
                        </div>
                      ))}

                      {weekHomeworks.slice(0, 5).map((hw) => (
                        <div
                          key={hw.id}
                          className={`rounded-xl border p-2.5 text-xs ${
                            hw.completed
                              ? 'border-slate-800 bg-slate-950/40 opacity-65'
                              : 'border-emerald-500/30 bg-emerald-500/8'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`font-bold ${
                                hw.completed ? 'text-slate-400 line-through' : 'text-emerald-200'
                              }`}
                            >
                              HA · {hw.subject}
                            </span>
                            <span className="font-mono text-[10px] text-slate-400">
                              {lang === 'de' ? 'Fällig' : 'Due'} {formatShortDeDate(hw.dueDate, locale)}
                            </span>
                          </div>
                          <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-300">{hw.text}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Messages & Classbook (this week) */}
                <div className="np-card rounded-3xl p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Mail className="h-4 w-4 text-sky-400" />
                      <h3 className="text-sm font-bold text-white">
                        {lang === 'de'
                          ? `Mitteilungen & Klassenbuch (KW ${kwNumber})`
                          : `Messages & Classbook (W${kwNumber})`}
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSubTab('messages')}
                      className="text-xs font-medium text-cyan-400 hover:underline"
                    >
                      {lang === 'de' ? 'Alle anzeigen' : 'View all'}
                    </button>
                  </div>

                  {weekMessages.length === 0 && weekAbsences.length === 0 && weekClassbook.length === 0 ? (
                    <p className="rounded-xl border border-slate-800/80 bg-slate-950/40 px-3 py-4 text-center text-xs text-slate-500">
                      {lang === 'de'
                        ? 'Keine Mitteilungen, Fehlzeiten oder Klassenbucheinträge in dieser Woche.'
                        : 'No messages, absences, or classbook entries in this week.'}
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {weekMessages.slice(0, 4).map((m) => (
                        <div
                          key={m.id}
                          className="rounded-xl border border-sky-500/30 bg-sky-500/8 p-2.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 truncate font-bold text-sky-200">
                              {m.unread && <span className="h-2 w-2 shrink-0 rounded-full bg-sky-400" />}
                              <span className="truncate">{m.subject}</span>
                            </div>
                            <span className="shrink-0 font-mono text-[10px] text-slate-400">
                              {formatShortDeDate(m.date, locale)}
                            </span>
                          </div>
                          {m.sender && <div className="text-[10px] text-slate-400">{m.sender}</div>}
                          {m.body && <p className="mt-1 line-clamp-2 text-[11px] text-slate-300">{m.body}</p>}
                          {m.targetDates.length > 0 && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {m.targetDates.map((td) => (
                                <span
                                  key={td}
                                  className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] text-amber-200"
                                >
                                  Bezug: {formatShortDeDate(td, locale)}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}

                      {weekAbsences.slice(0, 3).map((ab) => (
                        <div
                          key={ab.id}
                          className={`rounded-xl border p-2.5 text-xs ${
                            ab.isLate
                              ? 'border-orange-500/40 bg-orange-500/10'
                              : 'border-rose-500/35 bg-rose-500/10'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className={`font-bold ${ab.isLate ? 'text-orange-200' : 'text-rose-200'}`}>
                              {ab.isLate ? 'Verspätung' : 'Fehlzeit'}
                              {ab.reason ? ` · ${ab.reason}` : ''}
                            </span>
                            <span className="font-mono text-[10px] text-slate-400">
                              {formatShortDeDate(ab.startDate, locale)}
                              {ab.startTime ? ` ${ab.startTime}` : ''}
                            </span>
                          </div>
                          {ab.text && <p className="mt-0.5 text-[11px] text-slate-300">{ab.text}</p>}
                        </div>
                      ))}

                      {weekClassbook.slice(0, 4).map((cb) => (
                        <div
                          key={cb.id}
                          className="rounded-xl border border-indigo-500/35 bg-indigo-500/10 p-2.5 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-indigo-200">
                              {cb.category || cb.reason || 'Klassenbuch'}
                              {cb.subject ? ` · ${cb.subject}` : ''}
                              {cb.teacher ? ` (${cb.teacher})` : ''}
                            </span>
                            <span className="font-mono text-[10px] text-slate-400">
                              {formatShortDeDate(cb.date, locale)}
                              {cb.time ? ` ${cb.time}` : ''}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-300">{cb.text}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ═══ TAB 2: PRÜFUNGEN & HAUSAUFGABEN ═══ */}
          {subTab === 'exams_hw' && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              {/* Exams Panel */}
              <div className="np-card rounded-3xl p-5">
                <div className="mb-4 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-fuchsia-500/15 text-fuchsia-300">
                      <Award className="h-4 w-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-white">
                        {lang === 'de' ? 'Prüfungen & Klassenarbeiten' : 'Exams & Tests'}
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        {visibleExams.length} {lang === 'de' ? 'Einträge' : 'entries'}
                      </p>
                    </div>
                  </div>
                </div>

                {capabilities.exams === 'forbidden' && (
                  <div className="mb-3 flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                    <span>
                      {lang === 'de'
                        ? 'Die Schule hat den WebUntis-Prüfungs-Endpunkt für dieses Konto nicht freigegeben.'
                        : 'The school restricted the WebUntis exams endpoint for this account.'}
                    </span>
                  </div>
                )}

                {visibleExams.length === 0 ? (
                  <div className="rounded-2xl border border-slate-800 bg-slate-950/40 p-8 text-center text-xs text-slate-500">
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
                        className="mt-2.5 rounded-lg bg-fuchsia-500/20 px-3 py-1.5 text-xs font-semibold text-fuchsia-200 hover:bg-fuchsia-500/30"
                      >
                        {lang === 'de'
                          ? `Alle ${allExams.length} im Schuljahr anzeigen`
                          : `Show all ${allExams.length} in school year`}
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {visibleExams.map((ex) => {
                      const isPast = ex.examDate < todayKey;
                      return (
                        <div
                          key={ex.id}
                          className={`rounded-2xl border p-3.5 transition ${
                            isPast
                              ? 'border-fuchsia-500/25 bg-fuchsia-950/15'
                              : 'border-fuchsia-500/50 bg-fuchsia-500/12'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="rounded-md bg-fuchsia-500/25 px-2 py-0.5 text-[10px] font-bold text-fuchsia-200 uppercase">
                                {ex.examType || 'Prüfung'}
                              </span>
                              <span className="text-sm font-bold text-white">{ex.subject}</span>
                            </div>
                            <div className="flex items-center gap-2">
                              {ex.grade && (
                                <span className="rounded-lg bg-emerald-500/25 px-2 py-0.5 text-xs font-bold text-emerald-300">
                                  Note: {ex.grade}
                                </span>
                              )}
                              <span className="font-mono text-xs text-fuchsia-200">
                                {formatFullDeDate(ex.examDate, locale)}
                              </span>
                            </div>
                          </div>

                          {(ex.name || ex.text) && (
                            <p className="mt-1.5 text-xs text-slate-200">
                              {ex.name}
                              {ex.name && ex.text ? ' — ' : ''}
                              {ex.text}
                            </p>
                          )}

                          <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                            {ex.startTime && (
                              <span className="inline-flex items-center gap-1 font-mono">
                                <Clock className="h-3 w-3 text-fuchsia-400" />
                                {ex.startTime}
                                {ex.endTime ? ` – ${ex.endTime}` : ''}
                              </span>
                            )}
                            {ex.rooms.length > 0 && <span>Raum {ex.rooms.join(', ')}</span>}
                            {ex.teachers.length > 0 && <span>Lehrkraft: {ex.teachers.join(', ')}</span>}
                            {showSourceBadgeOnCell && <span className="text-slate-500">· {ex.sourceName}</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Homeworks Panel */}
              <div className="np-card rounded-3xl p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300">
                      <ClipboardList className="h-4 w-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-white">
                        {lang === 'de' ? 'Hausaufgaben' : 'Homeworks'}
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        {visibleHomeworks.length} {lang === 'de' ? 'Aufgaben' : 'items'}
                      </p>
                    </div>
                  </div>
                  <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setHwStatusFilter('all')}
                      className={`rounded-lg px-2 py-1 font-medium ${
                        hwStatusFilter === 'all' ? 'bg-slate-800 text-white' : 'text-slate-400'
                      }`}
                    >
                      {lang === 'de' ? 'Alle' : 'All'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setHwStatusFilter('open')}
                      className={`rounded-lg px-2 py-1 font-medium ${
                        hwStatusFilter === 'open' ? 'bg-slate-800 text-white' : 'text-slate-400'
                      }`}
                    >
                      {lang === 'de' ? 'Offen' : 'Open'}
                    </button>
                  </div>
                </div>

                {capabilities.homeworks === 'forbidden' && (
                  <div className="mb-3 flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                    <span>
                      {lang === 'de'
                        ? 'Der Hausaufgaben-Endpunkt ist für dieses WebUntis-Konto von der Schule eingeschränkt.'
                        : 'The homework endpoint is restricted by the school for this account.'}
                    </span>
                  </div>
                )}

                {visibleHomeworks.length === 0 ? (
                  <div className="rounded-2xl border border-slate-800 bg-slate-950/40 p-8 text-center text-xs text-slate-500">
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
                        className="mt-2.5 rounded-lg bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/30"
                      >
                        {lang === 'de'
                          ? `Alle ${allHomeworks.length} im Schuljahr anzeigen`
                          : `Show all ${allHomeworks.length} in school year`}
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {visibleHomeworks.map((hw) => {
                      const isDueToday = hw.dueDate === todayKey;
                      const isOverdue = !hw.completed && hw.dueDate < todayKey;
                      return (
                        <div
                          key={hw.id}
                          className={`rounded-2xl border p-3.5 ${
                            hw.completed
                              ? 'border-slate-800 bg-slate-950/40 opacity-70'
                              : isOverdue
                                ? 'border-rose-500/40 bg-rose-500/8'
                                : isDueToday
                                  ? 'border-amber-500/45 bg-amber-500/10'
                                  : 'border-emerald-500/30 bg-emerald-500/8'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              {hw.completed ? (
                                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                              ) : (
                                <Sparkles className={`h-4 w-4 ${isOverdue ? 'text-rose-400' : 'text-emerald-300'}`} />
                              )}
                              <span
                                className={`text-sm font-bold ${
                                  hw.completed ? 'text-slate-400 line-through' : 'text-white'
                                }`}
                              >
                                {hw.subject}
                              </span>
                            </div>
                            <span
                              className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${
                                hw.completed
                                  ? 'bg-slate-800 text-slate-400'
                                  : isOverdue
                                    ? 'bg-rose-500/20 text-rose-300'
                                    : isDueToday
                                      ? 'bg-amber-500/25 text-amber-200'
                                      : 'bg-emerald-500/20 text-emerald-200'
                              }`}
                            >
                              {lang === 'de' ? 'Fällig:' : 'Due:'} {formatFullDeDate(hw.dueDate, locale)}
                            </span>
                          </div>

                          <p className="mt-1.5 whitespace-pre-wrap text-xs text-slate-200">{hw.text}</p>
                          {hw.remark && (
                            <p className="mt-1 text-[11px] text-amber-200/90">Hinweis: {hw.remark}</p>
                          )}

                          <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                            {hw.teachers.length > 0 && <span>Lehrkraft: {hw.teachers.join(', ')}</span>}
                            {hw.date && <span>Aufgegeben: {formatShortDeDate(hw.date, locale)}</span>}
                            {showSourceBadgeOnCell && <span>· {hw.sourceName}</span>}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ═══ TAB 3: MITTEILUNGEN DER KLASSENLEHRER ═══ */}
          {subTab === 'messages' && (
            <div className="np-card rounded-3xl p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/15 text-sky-300">
                    {msgBox === 'sent' ? <Send className="h-4 w-4 text-amber-300" /> : <Mail className="h-4 w-4" />}
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-white">
                      {msgBox === 'sent'
                        ? lang === 'de'
                          ? 'Gesendete Mitteilungen'
                          : 'Sent Messages'
                        : lang === 'de'
                          ? 'Mitteilungen der Klassenlehrer & Schule'
                          : 'Teacher & School Messages'}
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      {visibleMessages.length} {lang === 'de' ? 'Nachrichten' : 'messages'}
                    </p>
                  </div>
                </div>
                <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setMsgBox('incoming')}
                    className={`rounded-lg px-2.5 py-1 font-medium transition ${
                      msgBox === 'incoming' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {lang === 'de' ? 'Posteingang' : 'Inbox'} ({scopeFilter === 'week' ? weekMessages.length : allMessages.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setMsgBox('sent')}
                    className={`rounded-lg px-2.5 py-1 font-medium transition ${
                      msgBox === 'sent' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {lang === 'de' ? 'Gesendet' : 'Sent'} ({scopeFilter === 'week' ? weekSentMessages.length : allSentMessages.length})
                  </button>
                </div>
              </div>

              {capabilities.messages === 'forbidden' && (
                <div className="mb-3 flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-200">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <span>
                    {lang === 'de'
                      ? 'WebUntis-Mitteilungen wurden von der Schule für dieses Konto nicht freigegeben (HTTP 403).'
                      : 'WebUntis messages are not enabled for this account by the school (HTTP 403).'}
                  </span>
                </div>
              )}

              {visibleMessages.length === 0 ? (
                <div className="rounded-2xl border border-slate-800 bg-slate-950/40 p-8 text-center text-xs text-slate-500">
                  <div>
                    {lang === 'de'
                      ? scopeFilter === 'week'
                        ? `Keine Mitteilungen in KW ${kwNumber}.`
                        : 'Keine Mitteilungen vorhanden.'
                      : 'No messages in this period.'}
                  </div>
                  {scopeFilter === 'week' && allMessages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setScopeFilter('all')}
                      className="mt-2.5 rounded-lg bg-sky-500/20 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/30"
                    >
                      {lang === 'de'
                        ? `Alle ${allMessages.length} im Schuljahr anzeigen`
                        : `Show all ${allMessages.length} in school year`}
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {visibleMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`rounded-2xl border p-4 ${
                        msg.unread ? 'border-sky-500/50 bg-sky-500/10' : 'border-slate-800 bg-slate-950/50'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {msg.unread && (
                            <span className="rounded-md bg-sky-500/25 px-1.5 py-0.5 text-[10px] font-bold text-sky-200 uppercase">
                              Neu
                            </span>
                          )}
                          <h4 className="text-sm font-bold text-white">{msg.subject}</h4>
                        </div>
                        <span className="font-mono text-xs text-slate-400">
                          {formatFullDeDate(msg.date, locale)}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                        {msg.sender && (
                          <span>
                            Von: <strong className="text-slate-200">{msg.sender}</strong>
                          </span>
                        )}
                        {showSourceBadgeOnCell && <span>· {msg.sourceName}</span>}
                        {msg.targetDates.map((td) => (
                          <span
                            key={td}
                            className="rounded-md bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-200"
                          >
                            Terminbezug: {formatShortDeDate(td, locale)}
                          </span>
                        ))}
                      </div>

                      {msg.body && (
                        <div className="mt-2.5 whitespace-pre-wrap rounded-xl border border-slate-800/80 bg-slate-900/60 p-3 text-xs leading-relaxed text-slate-200">
                          {msg.body}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ═══ TAB 4: KLASSENBUCH, FEHLZEITEN & VERSPÄTUNGEN ═══ */}
          {subTab === 'classbook' && (
            <div className="space-y-4">
              {/* Mini KPI Row */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="np-card rounded-2xl p-3.5">
                  <div className="text-[10px] font-semibold text-slate-400 uppercase">Fehlzeiten</div>
                  <div className="mt-1 text-xl font-bold text-rose-300 tabular-nums">
                    {visibleAbsences.filter((a) => !a.isLate).length}
                  </div>
                </div>
                <div className="np-card rounded-2xl p-3.5">
                  <div className="text-[10px] font-semibold text-slate-400 uppercase">Verspätungen</div>
                  <div className="mt-1 text-xl font-bold text-orange-300 tabular-nums">{lateCount}</div>
                </div>
                <div className="np-card rounded-2xl p-3.5">
                  <div className="text-[10px] font-semibold text-slate-400 uppercase">Unentschuldigt</div>
                  <div className="mt-1 text-xl font-bold text-amber-300 tabular-nums">{unexcusedCount}</div>
                </div>
                <div className="np-card rounded-2xl p-3.5">
                  <div className="text-[10px] font-semibold text-slate-400 uppercase">Klassenbucheinträge</div>
                  <div className="mt-1 text-xl font-bold text-indigo-300 tabular-nums">
                    {visibleClassbook.length}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                {/* Absences & Tardiness */}
                <div className="np-card rounded-3xl p-5">
                  <div className="mb-3 flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-500/15 text-orange-300">
                      <Clock className="h-4 w-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-white">
                        {lang === 'de' ? 'Fehlzeiten & Verspätungen' : 'Absences & Tardiness'}
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        {visibleAbsences.length} {lang === 'de' ? 'Einträge' : 'entries'}
                      </p>
                    </div>
                  </div>

                  {(capabilities.absences === 'forbidden' || capabilities.absences === 'unavailable') &&
                    visibleAbsences.length === 0 && (
                      <div className="mb-3 flex items-start gap-2 rounded-xl border border-slate-700 bg-slate-900/70 p-3 text-xs text-slate-300">
                        <Info className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
                        <span>
                          {lang === 'de'
                            ? 'Hinweis: Manche Schulen geben Fehlzeiten/Verspätungen per API nur für Schüler-/Eltern-Einzelkonten frei (bei reiner Klassen-ID ggf. nicht abrufbar).'
                            : 'Note: Some schools restrict absences API access to direct student/parent accounts.'}
                        </span>
                      </div>
                    )}

                  {visibleAbsences.length === 0 ? (
                    <div className="rounded-2xl border border-slate-800 bg-slate-950/40 p-8 text-center text-xs text-slate-500">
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
                          className="mt-2.5 rounded-lg bg-orange-500/20 px-3 py-1.5 text-xs font-semibold text-orange-200 hover:bg-orange-500/30"
                        >
                          {lang === 'de'
                            ? `Alle ${allAbsences.length} im Schuljahr anzeigen`
                            : `Show all ${allAbsences.length} in school year`}
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {visibleAbsences.map((ab) => (
                        <div
                          key={ab.id}
                          className={`rounded-2xl border p-3.5 ${
                            ab.isLate
                              ? 'border-orange-500/45 bg-orange-500/10'
                              : 'border-rose-500/40 bg-rose-500/10'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span
                                className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                                  ab.isLate
                                    ? 'bg-orange-500/25 text-orange-200'
                                    : 'bg-rose-500/25 text-rose-200'
                                }`}
                              >
                                {ab.isLate ? 'Verspätung' : 'Fehlzeit'}
                              </span>
                              {ab.isExcused !== undefined && (
                                <span
                                  className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                                    ab.isExcused
                                      ? 'bg-emerald-500/20 text-emerald-300'
                                      : 'bg-amber-500/20 text-amber-200'
                                  }`}
                                >
                                  {ab.excuseStatus || (ab.isExcused ? 'Entschuldigt' : 'Offen / Unentschuldigt')}
                                </span>
                              )}
                            </div>
                            <span className="font-mono text-xs text-slate-300">
                              {formatFullDeDate(ab.startDate, locale)}
                              {ab.endDate !== ab.startDate ? ` – ${formatShortDeDate(ab.endDate, locale)}` : ''}
                            </span>
                          </div>
                          {(ab.startTime || ab.reason) && (
                            <div className="mt-1.5 text-xs font-medium text-white">
                              {ab.startTime ? `${ab.startTime}${ab.endTime ? ` – ${ab.endTime}` : ''}` : ''}
                              {ab.startTime && ab.reason ? ' · ' : ''}
                              {ab.reason}
                            </div>
                          )}
                          {ab.text && <p className="mt-1 text-xs text-slate-300">{ab.text}</p>}
                          {ab.excuseText && (
                            <p className="mt-1 text-[11px] text-emerald-300/90">Entschuldigung: {ab.excuseText}</p>
                          )}
                          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] text-slate-400">
                            {ab.createdBy && <span>Erfasst von: {ab.createdBy}</span>}
                            {showSourceBadgeOnCell && <span>· {ab.sourceName}</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Classbook Entries */}
                <div className="np-card rounded-3xl p-5">
                  <div className="mb-3 flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-300">
                      <UserCheck className="h-4 w-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-white">
                        {lang === 'de' ? 'Klassenbucheinträge' : 'Classbook Entries'}
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        {visibleClassbook.length} {lang === 'de' ? 'Einträge' : 'entries'}
                        {scopeFilter === 'week' && allClassbook.length > visibleClassbook.length && (
                          <span>
                            {' '}
                            ({allClassbook.length} {lang === 'de' ? 'gesamt' : 'total'})
                          </span>
                        )}
                      </p>
                    </div>
                  </div>

                  {(capabilities.classbook === 'forbidden' || capabilities.classbook === 'unavailable') &&
                    visibleClassbook.length === 0 && (
                      <div className="mb-3 flex items-start gap-2 rounded-xl border border-slate-700 bg-slate-900/70 p-3 text-xs text-slate-300">
                        <Info className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
                        <span>
                          {lang === 'de'
                            ? 'Hinweis: Klassenbucheinträge erscheinen automatisch, sobald die Schule den Klassenbuch-Endpunkt für das WebUntis-Konto freigeschaltet hat.'
                            : 'Note: Classbook entries appear automatically when enabled by your school.'}
                        </span>
                      </div>
                    )}

                  {visibleClassbook.length === 0 ? (
                    <div className="rounded-2xl border border-slate-800 bg-slate-950/40 p-8 text-center text-xs text-slate-500">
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
                          className="mt-2.5 rounded-lg bg-indigo-500/20 px-3 py-1.5 text-xs font-semibold text-indigo-200 hover:bg-indigo-500/30"
                        >
                          {lang === 'de'
                            ? `Alle ${allClassbook.length} im Schuljahr anzeigen`
                            : `Show all ${allClassbook.length} in school year`}
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {visibleClassbook.map((cb) => (
                        <div
                          key={cb.id}
                          className="rounded-2xl border border-indigo-500/35 bg-indigo-500/10 p-3.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="rounded-md bg-indigo-500/25 px-2 py-0.5 text-[10px] font-bold text-indigo-200 uppercase">
                                {cb.category || cb.reason || 'Klassenbuch'}
                              </span>
                              {cb.subject && (
                                <span className="rounded-md bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white">
                                  {cb.subject}
                                </span>
                              )}
                            </div>
                            <span className="font-mono text-xs text-slate-400">
                              {formatFullDeDate(cb.date, locale)}
                              {cb.time ? ` · ${cb.time}` : ''}
                            </span>
                          </div>
                          <p className="mt-1.5 whitespace-pre-wrap text-xs text-slate-200">{cb.text}</p>
                          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] text-slate-400">
                            {cb.teacher && (
                              <span>
                                Lehrkraft: <strong className="text-slate-300">{cb.teacher}</strong>
                              </span>
                            )}
                            {cb.studentName && showSourceBadgeOnCell && <span>· {cb.studentName}</span>}
                            {showSourceBadgeOnCell && <span>· {cb.sourceName}</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {(visibleClassServices.length > 0 || visibleExemptions.length > 0) && (
                <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                  {visibleClassServices.length > 0 && (
                    <div className="np-card rounded-3xl p-5">
                      <div className="mb-3 flex items-center gap-2.5">
                        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 text-amber-300">
                          <ClipboardList className="h-4 w-4" />
                        </div>
                        <div>
                          <h3 className="text-sm font-bold text-white">
                            {lang === 'de' ? 'Klassendienste / Ordnungsdienst' : 'Class Duties'}
                          </h3>
                          <p className="text-[11px] text-slate-400">{visibleClassServices.length} Einträge</p>
                        </div>
                      </div>
                      <div className="max-h-72 space-y-2 overflow-y-auto">
                        {visibleClassServices.slice(0, 20).map((svc) => (
                          <div
                            key={svc.id}
                            className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-xs ${
                              svc.isOwnStudent
                                ? 'border-amber-500/45 bg-amber-500/10'
                                : 'border-slate-800 bg-slate-950/50'
                            }`}
                          >
                            <div className="flex items-center gap-2">
                              <span
                                className={`rounded-md px-2 py-0.5 text-[10px] font-bold uppercase ${
                                  svc.isOwnStudent ? 'bg-amber-500/25 text-amber-200' : 'bg-slate-800 text-slate-300'
                                }`}
                              >
                                {svc.duty}
                              </span>
                              <span className={svc.isOwnStudent ? 'font-bold text-amber-200' : 'text-slate-200'}>
                                {svc.studentName}
                              </span>
                            </div>
                            <span className="font-mono text-[11px] text-slate-400">
                              {formatShortDeDate(svc.startDate, locale)} – {formatShortDeDate(svc.endDate, locale)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {visibleExemptions.length > 0 && (
                    <div className="np-card rounded-3xl p-5">
                      <div className="mb-3 flex items-center gap-2.5">
                        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300">
                          <ShieldAlert className="h-4 w-4" />
                        </div>
                        <h3 className="text-sm font-bold text-white">
                          {lang === 'de' ? 'Befreiungen' : 'Exemptions'} ({visibleExemptions.length})
                        </h3>
                      </div>
                      <div className="space-y-2">
                        {visibleExemptions.map((exm) => (
                          <div key={exm.id} className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-emerald-200">
                                {exm.subject || exm.reason || 'Befreiung'}
                              </span>
                              <span className="font-mono text-[11px] text-slate-300">
                                {formatFullDeDate(exm.startDate, locale)}
                              </span>
                            </div>
                            {exm.text && <p className="mt-1 text-slate-300">{exm.text}</p>}
                          </div>
                        ))}
                      </div>
                    </div>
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
