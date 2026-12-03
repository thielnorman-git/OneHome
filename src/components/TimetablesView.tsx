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
  Copy,
  Download,
  Globe,
  GraduationCap,
  History,
  Info,
  Mail,
  RefreshCw,
  ShieldAlert,
  Sparkles,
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
  const [scopeFilter, setScopeFilter] = useState<'week' | 'all'>('week');
  const [hwStatusFilter, setHwStatusFilter] = useState<'all' | 'open'>('all');

  const untisSources = useMemo(() => sources.filter((s) => s.type === 'webuntis'), [sources]);
  const assignedIds = useMemo(
    () => (activeProfile?.assignedTimetableIds ?? []).filter((id) => untisSources.some((s) => s.id === id)),
    [activeProfile, untisSources]
  );

  useEffect(() => {
    if (assignedIds.length === 1) {
      setSelectedSourceId(assignedIds[0]);
    } else if (assignedIds.length > 1) {
      setSelectedSourceId('PROFILE');
    } else if (untisSources.length === 1) {
      setSelectedSourceId(untisSources[0].id);
    } else {
      setSelectedSourceId('ALL');
    }
  }, [activeProfile?.id, assignedIds.join(','), untisSources.length]);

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

  // Build dynamic period time rows + all-day row from events in the current week
  const { timeSlots, eventsByDaySlot, allDayByDay, weekStats } = useMemo(() => {
    const dayKeys = new Set(schoolDays.map((d) => toLocalDateKey(d)));
    const weekEvs = untisEvents.filter((ev) => dayKeys.has(toLocalDateKey(new Date(ev.start))));

    const timedEvs: CalendarEvent[] = [];
    const allDayMap = new Map<string, CalendarEvent[]>();

    let regularCount = 0;
    let cancelledCount = 0;
    let substCount = 0;
    let examEventsCount = 0;

    for (const ev of weekEvs) {
      if (ev.meta?.code === 'cancelled') cancelledCount += 1;
      else if (ev.meta?.entryType === 'exam') examEventsCount += 1;
      else if (ev.meta?.code === 'irregular') substCount += 1;
      else regularCount += 1;

      if (ev.allDay) {
        const dk = toLocalDateKey(new Date(ev.start));
        const arr = allDayMap.get(dk) ?? [];
        arr.push(ev);
        allDayMap.set(dk, arr);
      } else {
        timedEvs.push(ev);
      }
    }

    const slotSet = new Map<string, { key: string; startLabel: string; endLabel: string; sortMin: number }>();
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
          sortMin: s.getHours() * 60 + s.getMinutes(),
        });
      }
    }

    const slots =
      slotSet.size > 0
        ? Array.from(slotSet.values()).sort((a, b) => a.sortMin - b.sortMin)
        : [
            { key: '08:00-08:45', startLabel: '08:00', endLabel: '08:45', sortMin: 480 },
            { key: '08:50-09:35', startLabel: '08:50', endLabel: '09:35', sortMin: 530 },
            { key: '09:55-10:40', startLabel: '09:55', endLabel: '10:40', sortMin: 595 },
            { key: '10:45-11:30', startLabel: '10:45', endLabel: '11:30', sortMin: 645 },
            { key: '11:50-12:35', startLabel: '11:50', endLabel: '12:35', sortMin: 710 },
            { key: '12:40-13:25', startLabel: '12:40', endLabel: '13:25', sortMin: 760 },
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
      weekStats: {
        total: weekEvs.length,
        regular: regularCount,
        cancelled: cancelledCount,
        subst: substCount,
        exams: Math.max(examEventsCount, weekExams.length),
      },
    };
  }, [schoolDays, untisEvents, weekExams.length]);

  const hasBannerRow = useMemo(() => {
    for (const day of schoolDays) {
      const dk = toLocalDateKey(day);
      if ((allDayByDay.get(dk)?.length ?? 0) > 0) return true;
      if (weekHomeworks.some((h) => h.dueDate === dk)) return true;
      if (weekAbsences.some((a) => a.startDate <= dk && a.endDate >= dk)) return true;
      if (weekClassbook.some((c) => c.date === dk)) return true;
    }
    return false;
  }, [schoolDays, allDayByDay, weekHomeworks, weekAbsences, weekClassbook]);

  // Capability summaries for transparent notices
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
      const base = /^https?:\/\//i.test(single.url) ? single.url.replace(/\/+$/, '') : `https://${single.url.replace(/\/+$/, '')}`;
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
      // Fallback: open link
      window.open(fullUrl, '_blank');
    }
  };

  const unreadMessagesCount = allMessages.filter((m) => m.unread).length;
  const openWeekHwCount = weekHomeworks.filter((h) => !h.completed).length;
  const lateCount = (scopeFilter === 'week' ? weekAbsences : allAbsences).filter((a) => a.isLate).length;
  const unexcusedCount = (scopeFilter === 'week' ? weekAbsences : allAbsences).filter((a) => a.isExcused === false).length;

  const visibleExams = scopeFilter === 'week' ? weekExams : allExams;
  const visibleHomeworks = (scopeFilter === 'week' ? weekHomeworks : allHomeworks).filter((h) =>
    hwStatusFilter === 'open' ? !h.completed : true
  );
  const visibleMessages = scopeFilter === 'week' ? weekMessages : allMessages;
  const visibleAbsences = scopeFilter === 'week' ? weekAbsences : allAbsences;
  const visibleClassbook = scopeFilter === 'week' ? weekClassbook : allClassbook;

  const showSourceBadgeOnCell = activeSourceIds.size > 1;

  return (
    <div className="space-y-4">
      {/* Top School-Hub Header Bar */}
      <div className="np-card flex flex-wrap items-center justify-between gap-3 rounded-3xl p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400">
            <GraduationCap className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-white">
                {lang === 'de' ? 'WebUntis Schul-Hub' : 'WebUntis School Hub'}
              </h2>
              <span className="rounded-lg bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
                KW {kwNumber}
              </span>
              {historyRangeLabel && (
                <span
                  title={lang === 'de' ? 'Vergangene Tage werden lokal gespeichert und nicht gelöscht' : 'Past days are persisted locally'}
                  className="hidden items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300 sm:inline-flex"
                >
                  <History className="h-3 w-3" />
                  {lang === 'de' ? 'Verlauf aktiv' : 'History active'} ({historyRangeLabel})
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400">
              {schoolDays[0].toLocaleDateString(locale, { day: '2-digit', month: '2-digit' })} –{' '}
              {schoolDays[4].toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' })}
            </p>
          </div>
        </div>

        {/* Week Navigation, ICS Export & Actions */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-xl border border-slate-800 bg-slate-950 p-0.5">
            <button
              type="button"
              onClick={() => setAnchorDate((d) => addDays(d, -7))}
              className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800"
              title={lang === 'de' ? 'Vorherige Woche' : 'Previous week'}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setAnchorDate(atLocalNoon(new Date()))}
              className="rounded-lg px-3 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-800"
            >
              {lang === 'de' ? 'Heute' : 'Today'}
            </button>
            <button
              type="button"
              onClick={() => setAnchorDate((d) => addDays(d, 7))}
              className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800"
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
                title={lang === 'de' ? 'Stundenplan, Prüfungen, HA & Mitteilungen als .ics herunterladen' : 'Download combined .ics calendar'}
              >
                <Download className="h-3.5 w-3.5 text-cyan-400" />
                <span>.ics</span>
              </a>
              <button
                type="button"
                onClick={() => void handleCopyIcsUrl()}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-400 hover:bg-slate-800 hover:text-white"
                title={lang === 'de' ? 'Kalender-Abo-URL kopieren (z. B. für Apple/Google Kalender)' : 'Copy .ics subscription URL'}
              >
                {copiedIcs ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedIcs && <span className="text-[11px] text-emerald-300">{lang === 'de' ? 'Kopiert' : 'Copied'}</span>}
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
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>Sync</span>
          </button>
        </div>
      </div>

      {/* Multi-Student / Class Filter Pills */}
      {untisSources.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {activeProfile && assignedIds.length > 1 && (
            <button
              type="button"
              onClick={() => setSelectedSourceId('PROFILE')}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                selectedSourceId === 'PROFILE'
                  ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                  : 'border-slate-800 bg-slate-950 text-slate-300 hover:text-white'
              }`}
            >
              <span>{activeProfile.avatar || activeProfile.initials || (activeProfile.displayName || activeProfile.name).slice(0, 2).toUpperCase()}</span>
              <span>{activeProfile.displayName || activeProfile.name}</span>
            </button>
          )}
          {untisSources.length > 1 && (
            <button
              type="button"
              onClick={() => setSelectedSourceId('ALL')}
              className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                selectedSourceId === 'ALL'
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                  : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
              }`}
            >
              {lang === 'de' ? 'Alle Kinder / Klassen' : 'All Timetables'}
            </button>
          )}
          {untisSources.map((src) => (
            <button
              key={src.id}
              type="button"
              onClick={() => setSelectedSourceId(src.id)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                selectedSourceId === src.id
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                  : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700'
              }`}
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: src.color }} />
              <span>{src.name}</span>
              {src.error && (
                <span className="ml-1 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] text-rose-300" title={src.error}>
                  !
                </span>
              )}
            </button>
          ))}
        </div>
      )}

      {/* Embedded Live Untis Frame OR Full School-Hub */}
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
          {/* Weekly KPI Summary Strip */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
            <button
              type="button"
              onClick={() => setSubTab('timetable')}
              className="np-card flex items-center justify-between rounded-2xl px-3.5 py-2.5 text-left transition hover:border-cyan-500/40"
            >
              <div>
                <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  {lang === 'de' ? 'Stunden' : 'Lessons'}
                </div>
                <div className="mt-0.5 text-lg font-bold text-white tabular-nums">{weekStats.total}</div>
              </div>
              <BookOpen className="h-4 w-4 text-cyan-400" />
            </button>

            <button
              type="button"
              onClick={() => setSubTab('timetable')}
              className="np-card flex items-center justify-between rounded-2xl px-3.5 py-2.5 text-left transition hover:border-rose-500/40"
            >
              <div>
                <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  {lang === 'de' ? 'Entfall' : 'Cancelled'}
                </div>
                <div className={`mt-0.5 text-lg font-bold tabular-nums ${weekStats.cancelled > 0 ? 'text-rose-400' : 'text-slate-300'}`}>
                  {weekStats.cancelled}
                </div>
              </div>
              <XCircle className="h-4 w-4 text-rose-400" />
            </button>

            <button
              type="button"
              onClick={() => setSubTab('timetable')}
              className="np-card flex items-center justify-between rounded-2xl px-3.5 py-2.5 text-left transition hover:border-amber-500/40"
            >
              <div>
                <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  {lang === 'de' ? 'Vertretung' : 'Subst.'}
                </div>
                <div className={`mt-0.5 text-lg font-bold tabular-nums ${weekStats.subst > 0 ? 'text-amber-300' : 'text-slate-300'}`}>
                  {weekStats.subst}
                </div>
              </div>
              <AlertTriangle className="h-4 w-4 text-amber-400" />
            </button>

            <button
              type="button"
              onClick={() => setSubTab('exams_hw')}
              className="np-card flex items-center justify-between rounded-2xl px-3.5 py-2.5 text-left transition hover:border-fuchsia-500/40"
            >
              <div>
                <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  {lang === 'de' ? 'Prüfungen' : 'Exams'}
                </div>
                <div className={`mt-0.5 text-lg font-bold tabular-nums ${weekStats.exams > 0 ? 'text-fuchsia-300' : 'text-slate-300'}`}>
                  {weekStats.exams}
                </div>
              </div>
              <Award className="h-4 w-4 text-fuchsia-400" />
            </button>

            <button
              type="button"
              onClick={() => setSubTab('exams_hw')}
              className="np-card flex items-center justify-between rounded-2xl px-3.5 py-2.5 text-left transition hover:border-emerald-500/40"
            >
              <div>
                <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  {lang === 'de' ? 'Hausaufgaben' : 'Homework'}
                </div>
                <div className="mt-0.5 flex items-baseline gap-1">
                  <span className={`text-lg font-bold tabular-nums ${openWeekHwCount > 0 ? 'text-emerald-300' : 'text-slate-300'}`}>
                    {openWeekHwCount}
                  </span>
                  <span className="text-[10px] text-slate-500">/ {weekHomeworks.length}</span>
                </div>
              </div>
              <ClipboardList className="h-4 w-4 text-emerald-400" />
            </button>

            <button
              type="button"
              onClick={() => setSubTab('messages')}
              className="np-card flex items-center justify-between rounded-2xl px-3.5 py-2.5 text-left transition hover:border-sky-500/40"
            >
              <div>
                <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  {lang === 'de' ? 'Mitteilungen' : 'Messages'}
                </div>
                <div className="mt-0.5 flex items-center gap-1.5">
                  <span className="text-lg font-bold text-white tabular-nums">{weekMessages.length}</span>
                  {unreadMessagesCount > 0 && (
                    <span className="rounded-full bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">
                      {unreadMessagesCount} {lang === 'de' ? 'neu' : 'new'}
                    </span>
                  )}
                </div>
              </div>
              <Mail className="h-4 w-4 text-sky-400" />
            </button>

            <button
              type="button"
              onClick={() => setSubTab('classbook')}
              className="np-card flex items-center justify-between rounded-2xl px-3.5 py-2.5 text-left transition hover:border-orange-500/40"
            >
              <div>
                <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  {lang === 'de' ? 'Klassenbuch' : 'Classbook'}
                </div>
                <div className="mt-0.5 text-lg font-bold text-slate-200 tabular-nums">
                  {weekAbsences.length + weekClassbook.length}
                </div>
              </div>
              <UserCheck className="h-4 w-4 text-orange-400" />
            </button>
          </div>

          {/* Sub-Navigation Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap items-center gap-1 rounded-2xl border border-slate-800 bg-slate-950/90 p-1">
              {(
                [
                  { id: 'timetable', label: lang === 'de' ? 'Wochenplan' : 'Timetable', icon: CalendarIcon, badge: weekStats.total },
                  { id: 'exams_hw', label: lang === 'de' ? 'Prüfungen & HA' : 'Exams & HW', icon: Award, badge: allExams.length + allHomeworks.length },
                  { id: 'messages', label: lang === 'de' ? 'Mitteilungen' : 'Messages', icon: Mail, badge: allMessages.length },
                  { id: 'classbook', label: lang === 'de' ? 'Klassenbuch & Fehlzeiten' : 'Classbook & Absences', icon: UserCheck, badge: allAbsences.length + allClassbook.length },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = subTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSubTab(item.id)}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                      active
                        ? 'bg-amber-500/20 text-amber-200 shadow-sm'
                        : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{item.label}</span>
                    {item.badge > 0 && (
                      <span
                        className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] ${
                          active ? 'bg-amber-500/25 text-amber-100' : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {subTab !== 'timetable' && (
              <div className="inline-flex items-center rounded-xl border border-slate-800 bg-slate-950 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setScopeFilter('week')}
                  className={`rounded-lg px-2.5 py-1 font-medium transition ${
                    scopeFilter === 'week' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {lang === 'de' ? `KW ${kwNumber}` : `W${kwNumber}`}
                </button>
                <button
                  type="button"
                  onClick={() => setScopeFilter('all')}
                  className={`rounded-lg px-2.5 py-1 font-medium transition ${
                    scopeFilter === 'all' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {lang === 'de' ? 'Alle gespeicherten' : 'All saved'}
                </button>
              </div>
            )}
          </div>

          {/* ═══ TAB 1: WOCHENPLAN ═══ */}
          {subTab === 'timetable' && (
            <div className="space-y-4">
              <div className="np-card overflow-x-auto rounded-3xl p-4">
                <table className="w-full min-w-[780px] border-separate border-spacing-1.5">
                  <thead>
                    <tr>
                      <th className="w-24 rounded-xl bg-slate-900/90 px-2 py-2.5 text-left text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                        {lang === 'de' ? 'Zeit' : 'Time'}
                      </th>
                      {schoolDays.map((day) => {
                        const key = toLocalDateKey(day);
                        const isToday = key === todayKey;
                        const isPast = key < todayKey;
                        return (
                          <th
                            key={key}
                            className={`rounded-xl px-3 py-2.5 text-left ${
                              isToday
                                ? 'border border-amber-500/40 bg-amber-500/15 text-amber-200'
                                : isPast
                                  ? 'bg-slate-900/60 text-slate-300'
                                  : 'bg-slate-900/90 text-slate-200'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-xs font-bold uppercase">
                                {day.toLocaleDateString(locale, { weekday: 'long' })}
                              </span>
                              {isToday && (
                                <span className="rounded bg-amber-500/25 px-1.5 py-0.5 text-[9px] font-bold text-amber-200 uppercase">
                                  {lang === 'de' ? 'Heute' : 'Today'}
                                </span>
                              )}
                            </div>
                            <div className="font-mono text-[11px] font-normal text-slate-400">
                              {day.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' })}
                            </div>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {/* Optional All-Day / Due Homework / Absence Banner Row */}
                    {hasBannerRow && (
                      <tr>
                        <td className="rounded-xl border border-slate-800/80 bg-slate-950/70 px-2.5 py-2 align-top">
                          <div className="text-[10px] font-bold text-fuchsia-300 uppercase">
                            {lang === 'de' ? 'Tagesinfos' : 'All-Day'}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {lang === 'de' ? 'Prüf. / HA' : 'Exams / HW'}
                          </div>
                        </td>
                        {schoolDays.map((day) => {
                          const dk = toLocalDateKey(day);
                          const dayAllDay = allDayByDay.get(dk) ?? [];
                          const dayHw = weekHomeworks.filter((h) => h.dueDate === dk);
                          const dayAbs = weekAbsences.filter((a) => a.startDate <= dk && a.endDate >= dk);
                          const dayCb = weekClassbook.filter((c) => c.date === dk);
                          return (
                            <td
                              key={`allday-${dk}`}
                              className="rounded-xl border border-slate-800/60 bg-slate-950/50 p-1.5 align-top"
                            >
                              <div className="space-y-1">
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
                                        ? 'border-slate-700 bg-slate-900/60 text-slate-400 line-through'
                                        : 'border-emerald-500/40 bg-emerald-500/12 text-emerald-200'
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
                                    {ab.isLate ? 'Verspätung' : 'Fehlzeit'}
                                    {ab.startTime ? ` (${ab.startTime})` : ''}
                                  </button>
                                ))}
                                {dayCb.map((cb) => (
                                  <button
                                    key={cb.id}
                                    type="button"
                                    onClick={() => setSubTab('classbook')}
                                    className="w-full rounded-lg border border-indigo-500/45 bg-indigo-500/15 px-2 py-1 text-left text-[10px] text-indigo-200 transition hover:brightness-110"
                                    title={cb.text}
                                  >
                                    <span className="font-bold">
                                      KB{cb.subject ? ` ${cb.subject}` : ''}:
                                    </span>{' '}
                                    <span className="line-clamp-1">{cb.text}</span>
                                  </button>
                                ))}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    )}

                    {/* Timed Period Slots */}
                    {timeSlots.map((slot, rowIdx) => (
                      <tr key={slot.key}>
                        <td className="rounded-xl border border-slate-800/80 bg-slate-950/70 px-2.5 py-2 align-top">
                          <div className="text-[10px] font-bold text-slate-500">{rowIdx + 1}. Std</div>
                          <div className="font-mono text-xs font-semibold text-slate-200">{slot.startLabel}</div>
                          <div className="font-mono text-[10px] text-slate-500">{slot.endLabel}</div>
                        </td>
                        {schoolDays.map((day) => {
                          const cellKey = `${toLocalDateKey(day)}__${slot.key}`;
                          const cellEvents = eventsByDaySlot.get(cellKey) ?? [];
                          return (
                            <td
                              key={cellKey}
                              className="rounded-xl border border-slate-800/60 bg-slate-950/40 p-1.5 align-top"
                            >
                              <div className="space-y-1.5">
                                {cellEvents.map((ev) => {
                                  const isCancelled = ev.meta?.code === 'cancelled';
                                  const isExam = !isCancelled && ev.meta?.entryType === 'exam';
                                  const isIrregular = !isCancelled && !isExam && ev.meta?.code === 'irregular';
                                  return (
                                    <button
                                      key={ev.id}
                                      type="button"
                                      onClick={() => setInspectedEvent(ev)}
                                      className={`w-full rounded-xl border p-2 text-left transition hover:brightness-110 ${
                                        isCancelled
                                          ? 'border-rose-500/55 bg-rose-500/12'
                                          : isExam
                                            ? 'border-fuchsia-500/60 bg-fuchsia-500/18 shadow-sm shadow-fuchsia-950/30'
                                            : isIrregular
                                              ? 'border-amber-500/55 bg-amber-500/15'
                                              : 'border-cyan-500/30 bg-cyan-500/10'
                                      }`}
                                    >
                                      {/* Subject + Room row */}
                                      <div className="flex items-start justify-between gap-1">
                                        <span
                                          className={`truncate text-xs font-bold ${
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
                                            className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] ${
                                              ev.meta.originalRoom
                                                ? 'bg-amber-500/25 font-bold text-amber-200'
                                                : isExam
                                                  ? 'bg-fuchsia-950/80 text-fuchsia-200'
                                                  : 'bg-slate-900/80 text-cyan-300'
                                            }`}
                                          >
                                            {ev.meta.room}
                                          </span>
                                        )}
                                      </div>

                                      {/* Teacher + Status badge row */}
                                      <div className="mt-1 flex items-center justify-between gap-1 text-[10px]">
                                        <span className={`truncate ${isCancelled ? 'text-rose-200/70 line-through' : 'text-slate-300'}`}>
                                          {ev.meta?.teacher || ev.meta?.className || ev.sourceName}
                                          {ev.meta?.originalTeacher && (
                                            <span className="ml-1 text-amber-300/80 line-through">
                                              {ev.meta.originalTeacher}
                                            </span>
                                          )}
                                        </span>

                                        {isCancelled && (
                                          <span className="shrink-0 rounded bg-rose-500/25 px-1 py-0.5 text-[9px] font-bold text-rose-300 uppercase">
                                            {lang === 'de' ? 'Entfall' : 'Cancelled'}
                                          </span>
                                        )}
                                        {isExam && (
                                          <span className="shrink-0 rounded bg-fuchsia-500/30 px-1.5 py-0.5 text-[9px] font-bold text-fuchsia-200 uppercase">
                                            {ev.meta?.examType || (lang === 'de' ? 'Prüfung' : 'Exam')}
                                            {ev.meta?.grade ? ` · ${ev.meta.grade}` : ''}
                                          </span>
                                        )}
                                        {isIrregular && (
                                          <span className="shrink-0 rounded bg-amber-500/25 px-1 py-0.5 text-[9px] font-bold text-amber-200 uppercase">
                                            {lang === 'de' ? 'Vertretung' : 'Sub'}
                                          </span>
                                        )}
                                      </div>

                                      {/* Inline Substitution / Exam Topic / Info note */}
                                      {(ev.meta?.substText || ev.meta?.info) && (
                                        <div
                                          className={`mt-1 line-clamp-2 text-[10px] leading-tight ${
                                            isExam
                                              ? 'text-fuchsia-200/90'
                                              : isCancelled
                                                ? 'text-rose-200/80'
                                                : 'text-amber-200/90'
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
                                          <span className="truncate">{ev.sourceName}</span>
                                        </div>
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>

                {/* Color Legend */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3 text-[11px] text-slate-400">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded border border-cyan-500/50 bg-cyan-500/25" />
                      {lang === 'de' ? 'Regulär' : 'Regular'}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded border border-amber-500/60 bg-amber-500/30" />
                      {lang === 'de' ? 'Vertretung / Raumänderung' : 'Substitution'}
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-rose-300">
                      <span className="h-2.5 w-2.5 rounded border border-rose-500/60 bg-rose-500/30" />
                      <span className="line-through">{lang === 'de' ? 'Ausfall / Entfall' : 'Cancelled'}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-fuchsia-300">
                      <span className="h-2.5 w-2.5 rounded border border-fuchsia-500/60 bg-fuchsia-500/35" />
                      {lang === 'de' ? 'Prüfung / Klassenarbeit' : 'Exam'}
                    </span>
                  </div>
                  <span className="text-[10px] text-slate-500">
                    {lang === 'de'
                      ? 'Klicke auf eine Stunde für vollständige Details'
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
                        {lang === 'de' ? `Prüfungen & Hausaufgaben (KW ${kwNumber})` : `Exams & Homework (W${kwNumber})`}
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
                            <span className={`font-bold ${hw.completed ? 'text-slate-400 line-through' : 'text-emerald-200'}`}>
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
                        {lang === 'de' ? `Mitteilungen & Klassenbuch (KW ${kwNumber})` : `Messages & Classbook (W${kwNumber})`}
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
                    {lang === 'de' ? 'Keine Prüfungen im gewählten Zeitraum.' : 'No exams in the selected range.'}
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
                      className={`rounded-lg px-2 py-1 font-medium ${hwStatusFilter === 'all' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
                    >
                      {lang === 'de' ? 'Alle' : 'All'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setHwStatusFilter('open')}
                      className={`rounded-lg px-2 py-1 font-medium ${hwStatusFilter === 'open' ? 'bg-slate-800 text-white' : 'text-slate-400'}`}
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
                    {lang === 'de' ? 'Keine Hausaufgaben im gewählten Filter.' : 'No homeworks matching the filter.'}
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
                              <span className={`text-sm font-bold ${hw.completed ? 'text-slate-400 line-through' : 'text-white'}`}>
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
                    <Mail className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-white">
                      {lang === 'de' ? 'Mitteilungen der Klassenlehrer & Schule' : 'Teacher & School Messages'}
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      {visibleMessages.length} {lang === 'de' ? 'Nachrichten' : 'messages'}
                      {scopeFilter === 'week' && (
                        <span> · {lang === 'de' ? 'inkl. Nachrichten mit Datumsbezug auf diese Woche' : 'incl. messages referencing this week'}</span>
                      )}
                    </p>
                  </div>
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
                  {lang === 'de'
                    ? 'Keine Mitteilungen im gewählten Zeitraum. Wechsle oben rechts auf „Alle gespeicherten“, um ältere Mitteilungen zu sehen.'
                    : 'No messages in this period. Switch to "All saved" to see older messages.'}
                </div>
              ) : (
                <div className="space-y-3">
                  {visibleMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`rounded-2xl border p-4 ${
                        msg.unread
                          ? 'border-sky-500/50 bg-sky-500/10'
                          : 'border-slate-800 bg-slate-950/50'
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
                        {msg.sender && <span>Von: <strong className="text-slate-200">{msg.sender}</strong></span>}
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
                  <div className="mt-1 text-xl font-bold text-indigo-300 tabular-nums">{visibleClassbook.length}</div>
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

                  {(capabilities.absences === 'forbidden' || capabilities.absences === 'unavailable') && visibleAbsences.length === 0 && (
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
                      {lang === 'de' ? 'Keine Fehlzeiten oder Verspätungen erfasst.' : 'No absences or tardiness recorded.'}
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
                          <span> ({allClassbook.length} {lang === 'de' ? 'gesamt' : 'total'})</span>
                        )}
                      </p>
                    </div>
                  </div>

                  {(capabilities.classbook === 'forbidden' || capabilities.classbook === 'unavailable') && visibleClassbook.length === 0 && (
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
                      {lang === 'de'
                        ? allClassbook.length > 0
                          ? `Keine Klassenbucheinträge in KW ${kwNumber} (${allClassbook.length} im gesamten Schuljahr — wechsle oben rechts auf „Alle gespeicherten“).`
                          : 'Keine Klassenbucheinträge vorhanden.'
                        : 'No classbook entries found.'}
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
                            {cb.teacher && <span>Lehrkraft: <strong className="text-slate-300">{cb.teacher}</strong></span>}
                            {cb.studentName && showSourceBadgeOnCell && <span>· {cb.studentName}</span>}
                            {showSourceBadgeOnCell && <span>· {cb.sourceName}</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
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
