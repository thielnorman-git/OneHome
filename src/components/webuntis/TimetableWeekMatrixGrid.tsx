import { useFitsWidth } from '../../hooks/useFitsWidth';
import { useMemo } from 'react';
import { Coffee, MapPin, Radio, User } from 'lucide-react';
import type {
  CalendarEvent,
  CalendarSource,
  FamilyProfile,
  WebUntisAbsenceItem,
  WebUntisClassServiceItem,
  WebUntisClassbookEntry,
  WebUntisExamItem,
  WebUntisHolidayItem,
  WebUntisHomeworkItem,
} from '@shared/types';
import { formatTimeShort, toLocalDateKey } from '../calendar/calendarUtils';
import { formatClock, placeTimeline } from '../../timetableTimeline';
import { findHolidayForDay, findProfileForUntisSource, getSubjectRailColor } from './webUntisHelpers';

interface TimetableWeekMatrixGridProps {
  schoolDays: Date[];
  kwNumber: number;
  events: CalendarEvent[];
  activeSources: CalendarSource[];
  profiles: FamilyProfile[];
  homeworks: WebUntisHomeworkItem[];
  exams: WebUntisExamItem[];
  absences: WebUntisAbsenceItem[];
  classbook: WebUntisClassbookEntry[];
  duties: WebUntisClassServiceItem[];
  holidays: WebUntisHolidayItem[];
  nowMs: number;
  lang: 'de' | 'en';
  isFullHeight: boolean;
  onSelectEvent: (ev: CalendarEvent) => void;
  onOpenExamsHw: () => void;
  onOpenClassbook: () => void;
}

interface SubColumn {
  sourceId: string;
  label: string;
  shortLabel: string;
  color: string;
  profile: FamilyProfile | null;
}

const DEFAULT_SLOTS = [
  { key: '08:00-08:45', startLabel: '08:00', endLabel: '08:45', startMin: 480, endMin: 525 },
  { key: '08:50-09:35', startLabel: '08:50', endLabel: '09:35', startMin: 530, endMin: 575 },
  { key: '09:55-10:40', startLabel: '09:55', endLabel: '10:40', startMin: 595, endMin: 640 },
  { key: '10:45-11:30', startLabel: '10:45', endLabel: '11:30', startMin: 645, endMin: 690 },
  { key: '11:50-12:35', startLabel: '11:50', endLabel: '12:35', startMin: 710, endMin: 755 },
  { key: '12:40-13:25', startLabel: '12:40', endLabel: '13:25', startMin: 760, endMin: 805 },
];

/**
 * Tabellarisches 5-Tage-Schulwochenraster (Mo–Fr) mit linker ZEIT-Spalte, Tagesköpfen (HEUTE +
 * Status-Pills), kompakter TAGESINFO-Zeile, Pausen-Trennern und dynamischer Teilung jeder
 * Tagesspalte anhand der Anzahl aktiver Stundenpläne (1 = voll, 2 = halbiert, 3 = gedrittelt).
 */
export function TimetableWeekMatrixGrid({
  schoolDays,
  kwNumber,
  events,
  activeSources,
  profiles,
  homeworks,
  exams,
  absences,
  classbook,
  duties,
  holidays,
  nowMs,
  lang,
  isFullHeight,
  onSelectEvent,
  onOpenExamsHw,
  onOpenClassbook,
}: TimetableWeekMatrixGridProps) {
  const locale = lang === 'de' ? 'de-DE' : 'en-GB';
  const nowDate = new Date(nowMs);
  const todayKey = toLocalDateKey(nowDate);
  const nowMinOfDay = nowDate.getHours() * 60 + nowDate.getMinutes();

  const subColumns = useMemo<SubColumn[]>(() => {
    return activeSources.map((src) => {
      const profile = findProfileForUntisSource(src.id, profiles);
      const rawName = profile?.displayName || profile?.name || src.name.replace(/^webuntis\s+/i, '').replace(/^stundenplan\s+/i, '').trim() || src.name;
      const shortLabel = rawName.split(/\s+/)[0] || rawName;
      return {
        sourceId: src.id,
        label: rawName,
        shortLabel,
        color: profile?.color || src.color || '#f59e0b',
        profile,
      };
    });
  }, [activeSources, profiles]);

  const isMultiColumn = subColumns.length > 1;
  const subGridStyle = useMemo(
    () => ({ gridTemplateColumns: `repeat(${Math.max(1, subColumns.length)}, minmax(0, 1fr))` }),
    [subColumns.length]
  );

  const { timeSlots, eventsByDaySlotSource, allDayByDaySource, daySummaryByKey } = useMemo(() => {
    const dayKeys = new Set(schoolDays.map((d) => toLocalDateKey(d)));
    const weekEvs = events.filter((ev) => dayKeys.has(toLocalDateKey(new Date(ev.start))));

    const timedEvs: CalendarEvent[] = [];
    const allDayMap = new Map<string, CalendarEvent[]>();
    const daySummary = new Map<string, { cancelled: number; subst: number; exams: number }>();

    for (const ev of weekEvs) {
      const dk = toLocalDateKey(new Date(ev.start));
      const ds = daySummary.get(dk) ?? { cancelled: 0, subst: 0, exams: 0 };

      if (ev.meta?.code === 'cancelled') {
        ds.cancelled += 1;
      } else if (ev.meta?.entryType === 'exam') {
        ds.exams += 1;
      } else if (ev.meta?.code === 'irregular' || ev.meta?.originalRoom || ev.meta?.originalTeacher) {
        ds.subst += 1;
      }
      daySummary.set(dk, ds);

      if (ev.allDay) {
        const key = `${dk}__${ev.sourceId}`;
        const arr = allDayMap.get(key) ?? [];
        arr.push(ev);
        allDayMap.set(key, arr);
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
        : DEFAULT_SLOTS;

    const grid = new Map<string, CalendarEvent[]>();
    for (const ev of timedEvs) {
      const dk = toLocalDateKey(new Date(ev.start));
      const sk = `${formatTimeShort(new Date(ev.start))}-${formatTimeShort(new Date(ev.end))}`;
      const cellKey = `${dk}__${sk}__${ev.sourceId}`;
      const arr = grid.get(cellKey) ?? [];
      arr.push(ev);
      grid.set(cellKey, arr);
    }

    return {
      timeSlots: slots,
      eventsByDaySlotSource: grid,
      allDayByDaySource: allDayMap,
      daySummaryByKey: daySummary,
    };
  }, [schoolDays, events]);

  const weekKeys = useMemo(() => new Set(schoolDays.map((d) => toLocalDateKey(d))), [schoolDays]);
  const weekHomeworks = useMemo(() => homeworks.filter((h) => weekKeys.has(h.dueDate)), [homeworks, weekKeys]);
  const weekExams = useMemo(() => exams.filter((e) => weekKeys.has(e.examDate)), [exams, weekKeys]);
  const weekAbsences = useMemo(
    () =>
      absences.filter((a) =>
        schoolDays.some((d) => {
          const dk = toLocalDateKey(d);
          return a.startDate <= dk && a.endDate >= dk;
        })
      ),
    [absences, schoolDays]
  );
  const weekClassbook = useMemo(() => classbook.filter((c) => weekKeys.has(c.date)), [classbook, weekKeys]);
  const weekOwnDuties = useMemo(
    () =>
      duties.filter(
        (svc) =>
          svc.isOwnStudent &&
          schoolDays.some((d) => {
            const dk = toLocalDateKey(d);
            return svc.startDate <= dk && svc.endDate >= dk;
          })
      ),
    [duties, schoolDays]
  );

  const hasBannerRow = useMemo(() => {
    for (const day of schoolDays) {
      const dk = toLocalDateKey(day);
      if (subColumns.some((c) => (allDayByDaySource.get(`${dk}__${c.sourceId}`)?.length ?? 0) > 0)) return true;
      if (weekHomeworks.some((h) => h.dueDate === dk)) return true;
      if (weekAbsences.some((a) => a.startDate <= dk && a.endDate >= dk)) return true;
      if (weekClassbook.some((c) => c.date === dk)) return true;
      if (weekOwnDuties.some((d) => d.startDate <= dk && d.endDate >= dk)) return true;
    }
    return false;
  }, [schoolDays, subColumns, allDayByDaySource, weekHomeworks, weekAbsences, weekClassbook, weekOwnDuties]);

  const todayColumnIdx = schoolDays.findIndex((d) => toLocalDateKey(d) === todayKey);
  const timeline = todayColumnIdx >= 0 ? placeTimeline(timeSlots, nowMinOfDay) : null;

  const renderTimeline = (slotIndex: number, area: 'slot' | 'break') => {
    if (!timeline || timeline.slotIndex !== slotIndex || timeline.area !== area) return null;
    return (
      <div
        data-testid="time-ticker"
        data-time={formatClock(nowMinOfDay)}
        className="pointer-events-none absolute inset-x-0 z-20"
        style={{ top: `${timeline.pct}%` }}
        aria-hidden="true"
      >
        <span className="absolute top-0 left-0 flex w-[72px] -translate-y-1/2 justify-center">
          <span className="rounded-md bg-rose-500 px-1.5 py-0.5 font-mono text-[10px] leading-none font-semibold text-white tabular-nums">
            {formatClock(nowMinOfDay)}
          </span>
        </span>
        <span
          className="absolute top-0 h-0.5 -translate-y-1/2 bg-rose-500"
          style={{
            left: `calc(72px + ${todayColumnIdx} * (100% - 72px) / 5)`,
            width: 'calc((100% - 72px) / 5)',
          }}
        />
      </div>
    );
  };

  const minGridWidth = subColumns.length >= 3 ? 1040 : subColumns.length === 2 ? 920 : 760;
  const [widthRef, fitsWidth] = useFitsWidth(minGridWidth);

  const renderLessonCard = (ev: CalendarEvent, compact: boolean) => {
    const isCancelled = ev.meta?.code === 'cancelled';
    const isExam = !isCancelled && ev.meta?.entryType === 'exam';
    const roomChanged = !isCancelled && Boolean(ev.meta?.originalRoom);
    const teacherChanged = !isCancelled && Boolean(ev.meta?.originalTeacher);
    const isSubst = !isCancelled && !isExam && (ev.meta?.code === 'irregular' || teacherChanged);
    const startTs = new Date(ev.start).getTime();
    const endTs = new Date(ev.end).getTime();
    const isLive = !isCancelled && nowMs >= startTs && nowMs <= endTs;
    const progressPct = isLive
      ? Math.min(100, Math.max(4, Math.round(((nowMs - startTs) / Math.max(1, endTs - startTs)) * 100)))
      : 0;

    const railColor = isCancelled
      ? '#f43f5e'
      : isExam
        ? '#d946ef'
        : isSubst || roomChanged
          ? '#f59e0b'
          : getSubjectRailColor(ev.meta?.subject || ev.title);

    const cellSurface = isCancelled
      ? 'border-rose-500/40 bg-rose-500/12'
      : isExam
        ? 'border-fuchsia-400/50 bg-fuchsia-500/12'
        : isSubst || roomChanged
          ? 'border-amber-500/45 bg-amber-500/12'
          : 'border-slate-800/80 bg-slate-950/70 hover:border-slate-600';

    const subjectText = ev.meta?.subject || ev.title;
    const tooltipParts = [
      subjectText,
      ev.meta?.room ? `R ${ev.meta.room}${ev.meta.originalRoom ? ` (statt ${ev.meta.originalRoom})` : ''}` : '',
      ev.meta?.teacher
        ? `${ev.meta.teacher}${ev.meta.originalTeacher ? ` (statt ${ev.meta.originalTeacher})` : ''}`
        : '',
      ev.meta?.substText || ev.meta?.info || '',
    ].filter(Boolean);

    if (compact) {
      return (
        <button
          key={ev.id}
          type="button"
          data-testid="timetable-lesson-card"
          onClick={() => onSelectEvent(ev)}
          title={tooltipParts.join(' · ')}
          style={{ borderLeftColor: railColor }}
          className={`relative flex min-h-[44px] w-full flex-col justify-center overflow-hidden rounded-md border border-l-3 px-1.5 py-1 text-left transition-colors ${cellSurface} ${
            isLive ? 'ring-1 ring-emerald-400' : ''
          }`}
        >
          <div className="flex items-center justify-between gap-1">
            <span
              className={`min-w-0 truncate text-[11px] font-semibold leading-tight ${
                isCancelled ? 'text-rose-300 line-through' : isExam ? 'text-fuchsia-200' : 'text-slate-100'
              }`}
            >
              {subjectText}
            </span>
            {isLive && <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-emerald-400" />}
          </div>
          <div className="mt-0.5 flex items-center justify-between gap-1 font-mono text-[9.5px] leading-none tabular-nums">
            <span
              className={`truncate ${
                roomChanged ? 'font-semibold text-amber-300' : isCancelled ? 'text-rose-300/80 line-through' : 'text-slate-400'
              }`}
            >
              {ev.meta?.room || ev.meta?.teacher || ''}
            </span>
            {isCancelled && <span className="shrink-0 font-bold text-rose-300 uppercase">{lang === 'de' ? 'ENTF' : 'CAN'}</span>}
            {!isCancelled && isExam && <span className="shrink-0 font-bold text-fuchsia-300 uppercase">{lang === 'de' ? 'PRÜF' : 'EX'}</span>}
            {!isCancelled && !isExam && (isSubst || roomChanged) && (
              <span className="shrink-0 font-bold text-amber-300 uppercase">
                {roomChanged && !isSubst ? (lang === 'de' ? 'RAUM' : 'RM') : lang === 'de' ? 'VERT' : 'SUB'}
              </span>
            )}
          </div>
          {isLive && (
            <div className="absolute right-0 bottom-0 left-0 h-[2px] bg-slate-800">
              <div className="h-full bg-emerald-400" style={{ width: `${progressPct}%` }} />
            </div>
          )}
        </button>
      );
    }

    return (
      <button
        key={ev.id}
        type="button"
        data-testid="timetable-lesson-card"
        onClick={() => onSelectEvent(ev)}
        style={{ borderLeftColor: railColor }}
        className={`relative min-h-[44px] w-full overflow-hidden rounded-md border border-l-3 px-2.5 py-1.5 text-left transition-colors ${cellSurface} ${
          isLive ? 'ring-1 ring-emerald-400' : ''
        }`}
      >
        <div className="flex items-start justify-between gap-1.5">
          <span
            className={`min-w-0 truncate text-xs font-semibold leading-snug ${
              isCancelled ? 'text-rose-300 line-through' : isExam ? 'text-fuchsia-200' : 'text-slate-100'
            }`}
          >
            {subjectText}
          </span>
          {ev.meta?.room && (
            <span
              className={`inline-flex shrink-0 items-center gap-0.5 rounded-md border px-1 py-0.5 font-mono text-[10px] leading-none tabular-nums ${
                roomChanged
                  ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                  : isCancelled
                    ? 'border-rose-500/30 text-rose-300 line-through'
                    : 'border-slate-800 bg-slate-900 text-slate-300'
              }`}
            >
              <MapPin className="h-2.5 w-2.5 opacity-60" />
              {ev.meta.room}
              {ev.meta.originalRoom && <span className="ml-0.5 opacity-70 line-through">{ev.meta.originalRoom}</span>}
            </span>
          )}
        </div>

        <div className="mt-0.5 flex items-center justify-between gap-1 text-[10px]">
          <span
            className={`inline-flex min-w-0 items-center gap-1 truncate ${
              isCancelled ? 'text-rose-300/75 line-through' : 'text-slate-400'
            }`}
          >
            <User className="h-2.5 w-2.5 shrink-0 opacity-60" />
            <span className="truncate">{ev.meta?.teacher || ev.meta?.className || ev.sourceName}</span>
            {ev.meta?.originalTeacher && (
              <span className="font-mono text-amber-300/85 line-through">{ev.meta.originalTeacher}</span>
            )}
          </span>

          {isLive && (
            <span className="inline-flex shrink-0 items-center gap-0.5 font-mono text-[9px] font-semibold text-emerald-300 uppercase">
              <Radio className="h-2.5 w-2.5 animate-pulse" /> LIVE
            </span>
          )}
          {!isLive && isCancelled && (
            <span className="shrink-0 font-mono text-[9px] font-semibold text-rose-300 uppercase">
              {lang === 'de' ? 'ENTFALL' : 'CANCEL'}
            </span>
          )}
          {!isLive && isExam && (
            <span className="shrink-0 font-mono text-[9px] font-semibold text-fuchsia-300 uppercase">
              {ev.meta?.examType || (lang === 'de' ? 'PRÜF' : 'EXAM')}
              {ev.meta?.grade ? ` · ${ev.meta.grade}` : ''}
            </span>
          )}
          {!isLive && !isExam && (isSubst || roomChanged) && (
            <span className="shrink-0 font-mono text-[9px] font-semibold text-amber-300 uppercase">
              {roomChanged && !isSubst ? (lang === 'de' ? 'RAUM' : 'ROOM') : lang === 'de' ? 'VERTR' : 'SUB'}
            </span>
          )}
        </div>

        {(ev.meta?.substText || ev.meta?.info) && (
          <div
            className={`mt-1 line-clamp-2 border-t pt-0.5 text-[10px] leading-snug ${
              isExam
                ? 'border-fuchsia-500/25 text-fuchsia-200/90'
                : isCancelled
                  ? 'border-rose-500/25 text-rose-300/85'
                  : 'border-amber-500/25 text-amber-300/90'
            }`}
          >
            {ev.meta.substText || ev.meta.info}
          </div>
        )}

        {isLive && (
          <div className="absolute right-0 bottom-0 left-0 h-[2px] bg-slate-800">
            <div className="h-full bg-emerald-400" style={{ width: `${progressPct}%` }} />
          </div>
        )}
      </button>
    );
  };

  return (
    <div
      data-testid="timetable-week-matrix"
      data-split-count={subColumns.length}
      className={`np-card flex min-w-0 flex-col overflow-clip rounded-2xl border border-slate-800 ${
        isFullHeight ? 'flex-[1_0_auto]' : ''
      }`}
    >
      {/* Genau EIN Scroll-Container für das 5-Tage-Raster (Mo–Fr) */}
      <div ref={widthRef} className={fitsWidth ? '' : 'overflow-x-auto'}>
        <div style={{ minWidth: minGridWidth }}>
          {/* Sticky Spaltenköpfe: ZEIT + Mo–Fr */}
          <div className="oh-sticky-head grid grid-cols-[72px_repeat(5,minmax(0,1fr))] gap-px border-b border-slate-800 bg-slate-800">
            <div className="flex flex-col items-center justify-center bg-slate-950 px-2 py-2 text-center font-mono">
              <span className="text-[10px] font-semibold tracking-wider text-amber-400 uppercase">
                {lang === 'de' ? `KW ${kwNumber}` : `W${kwNumber}`}
              </span>
              <span className="mt-0.5 text-[9px] text-slate-400 uppercase">
                {lang === 'de' ? 'Zeit' : 'Time'}
              </span>
            </div>

            {schoolDays.map((day) => {
              const dk = toLocalDateKey(day);
              const isToday = dk === todayKey;
              const isPast = dk < todayKey;
              const summary = daySummaryByKey.get(dk) ?? { cancelled: 0, subst: 0, exams: 0 };
              const dayHwCount = weekHomeworks.filter((h) => h.dueDate === dk && !h.completed).length;
              const dayExamCount = Math.max(
                summary.exams,
                weekExams.filter((e) => e.examDate === dk).length
              );
              const dayCbCount = weekClassbook.filter((c) => c.date === dk).length;
              const dayHoliday = findHolidayForDay(holidays, dk);

              return (
                <div
                  key={dk}
                  data-testid={`timetable-day-col-${dk}`}
                  data-today={isToday ? 'true' : 'false'}
                  className={`flex flex-col justify-between px-2.5 py-2 ${
                    isToday
                      ? 'border-t-2 border-t-amber-400 bg-slate-950'
                      : dayHoliday
                        ? 'border-t-2 border-t-emerald-400/70 bg-emerald-950/15'
                        : 'bg-slate-900'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-baseline gap-1.5">
                      <span
                        className={`font-mono text-base font-bold leading-none tabular-nums ${
                          isToday ? 'text-amber-400' : isPast ? 'text-slate-500' : 'text-slate-100'
                        }`}
                      >
                        {String(day.getDate()).padStart(2, '0')}
                      </span>
                      <span
                        className={`text-xs font-semibold tracking-wide uppercase ${
                          isToday ? 'text-slate-100' : isPast ? 'text-slate-500' : 'text-slate-300'
                        }`}
                      >
                        {day.toLocaleDateString(locale, { weekday: 'short' }).replace(/\.$/, '')}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                        {day.toLocaleDateString(locale, { month: '2-digit' })}
                      </span>
                    </div>
                    {isToday && (
                      <span
                        className="rounded-md px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase"
                        style={{
                          backgroundColor: 'var(--accent-today, #c75320)',
                          color: 'var(--accent-today-fg, #ffffff)',
                        }}
                      >
                        {lang === 'de' ? 'Heute' : 'Today'}
                      </span>
                    )}
                    {!isToday && dayHoliday && (
                      <span className="truncate rounded-md border border-emerald-500/40 bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-emerald-300">
                        {dayHoliday.name}
                      </span>
                    )}
                  </div>

                  {(dayExamCount > 0 ||
                    summary.cancelled > 0 ||
                    summary.subst > 0 ||
                    dayHwCount > 0 ||
                    dayCbCount > 0) && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1 font-mono text-[9px] font-semibold uppercase">
                      {dayExamCount > 0 && (
                        <span className="rounded-md border border-fuchsia-400/50 bg-fuchsia-500/15 px-1 py-0.5 text-fuchsia-300">
                          {dayExamCount} {lang === 'de' ? 'PRÜF' : 'EX'}
                        </span>
                      )}
                      {summary.cancelled > 0 && (
                        <span className="rounded-md border border-rose-500/50 bg-rose-500/15 px-1 py-0.5 text-rose-300">
                          {summary.cancelled} {lang === 'de' ? 'ENTF' : 'CAN'}
                        </span>
                      )}
                      {summary.subst > 0 && (
                        <span className="rounded-md border border-amber-500/50 bg-amber-500/15 px-1 py-0.5 text-amber-300">
                          {summary.subst} {lang === 'de' ? 'VERT' : 'SUB'}
                        </span>
                      )}
                      {dayHwCount > 0 && (
                        <span className="rounded-md border border-emerald-400/45 bg-emerald-500/15 px-1 py-0.5 text-emerald-300">
                          {dayHwCount} HA
                        </span>
                      )}
                      {dayCbCount > 0 && (
                        <span className="rounded-md border border-cyan-400/45 bg-cyan-500/15 px-1 py-0.5 text-cyan-300">
                          {dayCbCount} KB
                        </span>
                      )}
                    </div>
                  )}

                  {/* Dynamische Kind-/Plan-Unterköpfe bei 2–3 aktiven Plänen */}
                  {isMultiColumn && (
                    <div
                      data-testid={`timetable-subheaders-${dk}`}
                      className="mt-1.5 grid gap-1 border-t border-slate-800/70 pt-1.5"
                      style={subGridStyle}
                    >
                      {subColumns.map((col) => (
                        <div
                          key={col.sourceId}
                          data-testid={`timetable-subcol-head-${col.sourceId}`}
                          style={{ backgroundColor: `${col.color}22`, borderColor: `${col.color}55` }}
                          className="flex min-w-0 items-center gap-1 rounded-md border px-1.5 py-0.5"
                          title={col.label}
                        >
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: col.color }}
                          />
                          <span className="truncate text-[10px] font-bold text-slate-100">
                            {col.shortLabel}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* TAGESINFO-Zeile (Prüfungen, Hausaufgaben, Fehlzeiten, Dienste, Klassenbuch) */}
          {hasBannerRow && (
            <div
              data-testid="timetable-dayinfo-row"
              className="grid grid-cols-[72px_repeat(5,minmax(0,1fr))] gap-px border-b border-slate-800 bg-slate-800"
            >
              <div className="flex items-center justify-center bg-slate-950 px-1.5 py-1.5 text-center font-mono text-[9px] font-semibold tracking-wider text-slate-400 uppercase">
                {lang === 'de' ? 'Tagesinfo' : 'Day Info'}
              </div>
              {schoolDays.map((day) => {
                const dk = toLocalDateKey(day);
                const dayAllDay = subColumns.flatMap((c) => allDayByDaySource.get(`${dk}__${c.sourceId}`) ?? []);
                const dayHw = weekHomeworks.filter((h) => h.dueDate === dk);
                const dayAbs = weekAbsences.filter((a) => a.startDate <= dk && a.endDate >= dk);
                const dayCb = weekClassbook.filter((c) => c.date === dk);
                const dayDuties = weekOwnDuties.filter((d) => d.startDate <= dk && d.endDate >= dk);

                return (
                  <div key={`banner-${dk}`} className="space-y-1 bg-slate-950/75 p-1">
                    {dayDuties.map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={onOpenClassbook}
                        className="w-full rounded-md border-l-2 border-l-amber-400 bg-slate-900 px-2 py-1 text-left font-mono text-[10px] font-semibold text-amber-300 transition-colors hover:bg-slate-800"
                      >
                        {lang === 'de' ? 'DIENST' : 'DUTY'}: {d.duty}
                      </button>
                    ))}
                    {dayAllDay.map((ev) => {
                      const isExam = ev.meta?.entryType === 'exam';
                      const isCancelled = ev.meta?.code === 'cancelled';
                      return (
                        <button
                          key={ev.id}
                          type="button"
                          onClick={() => onSelectEvent(ev)}
                          className={`w-full rounded-md border px-2 py-1 text-left text-[10.5px] font-medium transition-colors hover:bg-slate-900 ${
                            isCancelled
                              ? 'border-rose-500/40 text-rose-300 line-through'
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
                        onClick={onOpenExamsHw}
                        className={`w-full rounded-md border-l-2 bg-slate-900 px-2 py-1 text-left text-[10px] transition-colors hover:bg-slate-800 ${
                          hw.completed
                            ? 'border-l-slate-600 text-slate-500 line-through'
                            : 'border-l-emerald-400 text-slate-200'
                        }`}
                      >
                        <span className="font-mono font-semibold text-emerald-300">HA {hw.subject}:</span>{' '}
                        <span className="line-clamp-1">{hw.text}</span>
                      </button>
                    ))}
                    {dayAbs.map((ab) => (
                      <button
                        key={ab.id}
                        type="button"
                        onClick={onOpenClassbook}
                        className={`w-full rounded-md border-l-2 bg-slate-900 px-2 py-1 text-left font-mono text-[10px] font-semibold transition-colors hover:bg-slate-800 ${
                          ab.isLate
                            ? 'border-l-amber-400 text-amber-300'
                            : 'border-l-rose-500 text-rose-300'
                        }`}
                      >
                        {ab.isLate ? (lang === 'de' ? 'VERSPÄTUNG' : 'LATE') : lang === 'de' ? 'FEHLZEIT' : 'ABSENCE'}
                        {ab.startTime ? ` ${ab.startTime}` : ''}
                      </button>
                    ))}
                    {dayCb.map((cb) => (
                      <button
                        key={cb.id}
                        type="button"
                        onClick={onOpenClassbook}
                        className="w-full rounded-md border-l-2 border-l-cyan-400 bg-slate-900 px-2 py-1 text-left text-[10px] text-slate-300 transition-colors hover:bg-slate-800"
                        title={cb.text}
                      >
                        <span className="font-mono font-semibold text-cyan-300">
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

          {/* Stunden-Zeilen + Pausen-Trenner */}
          <div className="divide-y divide-slate-800">
            {timeSlots.map((slot, rowIdx) => {
              const prevSlot = rowIdx > 0 ? timeSlots[rowIdx - 1] : null;
              const gapMinutes = prevSlot ? slot.startMin - prevSlot.endMin : 0;
              const showBreak = gapMinutes >= 15;

              return (
                <div key={slot.key}>
                  {showBreak && (
                    <div
                      data-testid="timetable-break-row"
                      className="relative flex items-center justify-center gap-2 border-b border-slate-800 bg-slate-950 py-1 font-mono text-[10px] font-medium tracking-wider text-slate-400 uppercase"
                    >
                      <Coffee className="h-3 w-3 text-amber-400/80" />
                      {gapMinutes >= 35
                        ? lang === 'de'
                          ? `Mittagspause · ${gapMinutes} Min`
                          : `Lunch · ${gapMinutes}m`
                        : lang === 'de'
                          ? `Pause · ${gapMinutes} Min`
                          : `Break · ${gapMinutes}m`}
                      {renderTimeline(rowIdx, 'break')}
                    </div>
                  )}

                  <div className="relative grid grid-cols-[72px_repeat(5,minmax(0,1fr))] gap-px bg-slate-800">
                    {renderTimeline(rowIdx, 'slot')}

                    {/* Linke Zeit-Spalte */}
                    <div className="flex flex-col items-center justify-center bg-slate-950 px-1.5 py-2 text-center font-mono tabular-nums">
                      <span className="text-[10px] font-semibold text-slate-500">
                        {String(rowIdx + 1).padStart(2, '0')}
                      </span>
                      <span className="mt-0.5 text-xs font-semibold text-slate-200">{slot.startLabel}</span>
                      <span className="text-[10px] text-slate-500">{slot.endLabel}</span>
                    </div>

                    {/* 5 Tagesspalten (Mo–Fr), dynamisch geteilt nach Anzahl aktiver Pläne */}
                    {schoolDays.map((day) => {
                      const dk = toLocalDateKey(day);
                      const isToday = dk === todayKey;
                      const colsToRender = subColumns.length > 0 ? subColumns : [{ sourceId: '__none__', label: '', shortLabel: '', color: '#64748b', profile: null }];

                      return (
                        <div
                          key={`${dk}__${slot.key}`}
                          className={`grid min-h-[58px] gap-1 p-1 ${
                            isToday ? 'bg-slate-950/75' : 'bg-slate-900'
                          }`}
                          style={subGridStyle}
                        >
                          {colsToRender.map((col, colIdx) => {
                            const cellEvents =
                              col.sourceId === '__none__'
                                ? []
                                : eventsByDaySlotSource.get(`${dk}__${slot.key}__${col.sourceId}`) ?? [];

                            return (
                              <div
                                key={`${dk}__${slot.key}__${col.sourceId}`}
                                className={`min-w-0 space-y-1 ${
                                  isMultiColumn && colIdx > 0 ? 'border-l border-slate-800/60 pl-1' : ''
                                }`}
                              >
                                {cellEvents.length === 0 ? (
                                  <div className="flex h-full min-h-[44px] items-center justify-center font-mono text-[10px] text-slate-700">
                                    ·
                                  </div>
                                ) : (
                                  cellEvents.map((ev) => renderLessonCard(ev, isMultiColumn))
                                )}
                              </div>
                            );
                          })}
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

      {/* Kompakte Legende am unteren Rand */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-950 px-4 py-2 font-mono text-[10px] tracking-wider text-slate-400 uppercase">
        <div className="flex flex-wrap items-center gap-3.5">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-0.5 bg-sky-400" />
            {lang === 'de' ? 'Fach' : 'Subject'}
          </span>
          <span className="inline-flex items-center gap-1.5 text-amber-300">
            <span className="h-2.5 w-0.5 bg-amber-400" />
            {lang === 'de' ? 'Vertretung / Raum' : 'Sub / Room'}
          </span>
          <span className="inline-flex items-center gap-1.5 text-rose-300">
            <span className="h-2.5 w-0.5 bg-rose-500" />
            <span className="line-through">{lang === 'de' ? 'Ausfall' : 'Cancelled'}</span>
          </span>
          <span className="inline-flex items-center gap-1.5 text-fuchsia-300">
            <span className="h-2.5 w-0.5 bg-fuchsia-400" />
            {lang === 'de' ? 'Prüfung' : 'Exam'}
          </span>
          <span className="inline-flex items-center gap-1.5 text-emerald-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            LIVE
          </span>
        </div>
        <span className="text-slate-500">{lang === 'de' ? 'Klick = Details' : 'Click = Details'}</span>
      </div>
    </div>
  );
}
