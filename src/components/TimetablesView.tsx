import { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Globe,
  GraduationCap,
  Plus,
  RefreshCw,
  Settings2,
} from 'lucide-react';
import type { CalendarEvent, CalendarSource, FamilyProfile } from '@shared/types';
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
import { WebUntisDialog } from './dialogs/WebUntisDialog';
import { useI18n } from '../i18n';

interface TimetablesViewProps {
  events: CalendarEvent[];
  sources: CalendarSource[];
  activeProfile?: FamilyProfile | null;
  onSyncCalendars: () => Promise<void>;
  onSaveCalendarSource?: (source: CalendarSource) => Promise<void>;
}

const DEFAULT_UNTIS_WEB_URL = 'http://192.168.1.145/untis';

export function TimetablesView({
  events,
  sources,
  activeProfile,
  onSyncCalendars,
  onSaveCalendarSource,
}: TimetablesViewProps) {
  const { lang, locale } = useI18n();
  const [anchorDate, setAnchorDate] = useState<Date>(() => atLocalNoon(new Date()));
  const [selectedSourceId, setSelectedSourceId] = useState<string>('ALL');
  const [syncing, setSyncing] = useState(false);
  const [inspectedEvent, setInspectedEvent] = useState<CalendarEvent | null>(null);
  const [editingSource, setEditingSource] = useState<CalendarSource | null>(null);
  const [showLiveFrame, setShowLiveFrame] = useState(false);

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
    } else {
      setSelectedSourceId('ALL');
    }
  }, [activeProfile?.id, assignedIds.join(',')]);

  const untisEvents = useMemo(
    () =>
      events.filter((ev) => {
        if (ev.sourceType !== 'webuntis') return false;
        if (selectedSourceId === 'ALL') return true;
        if (selectedSourceId === 'PROFILE') return assignedIds.includes(ev.sourceId);
        return ev.sourceId === selectedSourceId;
      }),
    [events, selectedSourceId, assignedIds]
  );

  // Monday – Friday columns (classic school timetable)
  const weekStart = useMemo(() => startOfIsoWeek(anchorDate), [anchorDate]);
  const schoolDays = useMemo(() => getWeekDays(weekStart).slice(0, 5), [weekStart]);
  const kwNumber = getIsoWeekNumber(weekStart);
  const todayKey = toLocalDateKey(new Date());

  // Build dynamic period time rows from events in the current week (or default 07:45–15:30 hourly slots)
  const { timeSlots, eventsByDaySlot } = useMemo(() => {
    const dayKeys = new Set(schoolDays.map((d) => toLocalDateKey(d)));
    const weekEvs = untisEvents.filter((ev) => dayKeys.has(toLocalDateKey(new Date(ev.start))));

    const slotSet = new Map<string, { key: string; startLabel: string; endLabel: string; sortMin: number }>();
    for (const ev of weekEvs) {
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
    for (const ev of weekEvs) {
      const dKey = toLocalDateKey(new Date(ev.start));
      const sKey = `${formatTimeShort(new Date(ev.start))}-${formatTimeShort(new Date(ev.end))}`;
      const cellKey = `${dKey}__${sKey}`;
      const arr = grid.get(cellKey) ?? [];
      arr.push(ev);
      grid.set(cellKey, arr);
    }

    return { timeSlots: slots, eventsByDaySlot: grid };
  }, [schoolDays, untisEvents]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      await onSyncCalendars();
    } finally {
      setSyncing(false);
    }
  };

  const openNewUntis = () => {
    setEditingSource({
      id: `webuntis-${Date.now()}`,
      name: 'WebUntis',
      type: 'webuntis',
      enabled: true,
      color: '#f59e0b',
      url: '',
      school: '',
      username: '',
      password: '',
    });
  };

  return (
    <div className="space-y-5">
      {/* Top Untis-Style Header Bar */}
      <div className="np-card flex flex-wrap items-center justify-between gap-3 rounded-3xl p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400">
            <GraduationCap className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-white">
                {lang === 'de' ? 'Stundenpläne' : 'Timetables'}
              </h2>
              <span className="rounded-lg bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
                KW {kwNumber}
              </span>
            </div>
            <p className="text-xs text-slate-400">
              {schoolDays[0].toLocaleDateString(locale, { day: '2-digit', month: '2-digit' })} –{' '}
              {schoolDays[4].toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' })}
            </p>
          </div>
        </div>

        {/* Week Navigation & View Mode */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center rounded-xl border border-slate-800 bg-slate-950 p-0.5">
            <button
              type="button"
              onClick={() => setAnchorDate((d) => addDays(d, -7))}
              className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800"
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
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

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
            <span>{showLiveFrame ? (lang === 'de' ? 'Raster-Ansicht' : 'Grid View') : 'Untis Live'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleSync()}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span>{lang === 'de' ? 'Sync' : 'Sync'}</span>
          </button>

          {onSaveCalendarSource && (
            <button
              type="button"
              onClick={openNewUntis}
              className="inline-flex items-center gap-1 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
            >
              <Plus className="h-3.5 w-3.5" /> WebUntis
            </button>
          )}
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
          <button
            type="button"
            onClick={() => setSelectedSourceId('ALL')}
            className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
              selectedSourceId === 'ALL'
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
            }`}
          >
            {lang === 'de' ? 'Alle Stundenpläne' : 'All Timetables'}
          </button>
          {untisSources.map((src) => (
            <div key={src.id} className="inline-flex items-center gap-1">
              <button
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
              </button>
              {onSaveCalendarSource && (
                <button
                  type="button"
                  onClick={() => setEditingSource(src)}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-slate-200"
                  title="Configure"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Embedded Live Untis Frame (same window) OR Structured Mon–Fri Timetable Grid */}
      {showLiveFrame ? (
        <div className="np-card overflow-hidden rounded-3xl">
          <iframe
            title="Untis Timetable"
            src={DEFAULT_UNTIS_WEB_URL}
            className="h-[75vh] w-full border-0 bg-slate-950"
          />
        </div>
      ) : (
        <div className="np-card overflow-x-auto rounded-3xl p-4">
          <table className="w-full min-w-[720px] border-separate border-spacing-1.5">
            <thead>
              <tr>
                <th className="w-24 rounded-xl bg-slate-900/90 px-2 py-2.5 text-left text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  {lang === 'de' ? 'Zeit' : 'Time'}
                </th>
                {schoolDays.map((day) => {
                  const key = toLocalDateKey(day);
                  const isToday = key === todayKey;
                  return (
                    <th
                      key={key}
                      className={`rounded-xl px-3 py-2.5 text-left ${
                        isToday
                          ? 'border border-amber-500/40 bg-amber-500/15 text-amber-200'
                          : 'bg-slate-900/90 text-slate-200'
                      }`}
                    >
                      <div className="text-xs font-bold uppercase">
                        {day.toLocaleDateString(locale, { weekday: 'long' })}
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
                            const isIrregular = ev.meta?.code === 'irregular';
                            return (
                              <button
                                key={ev.id}
                                type="button"
                                onClick={() => setInspectedEvent(ev)}
                                className={`w-full rounded-xl border p-2 text-left transition hover:brightness-110 ${
                                  isCancelled
                                    ? 'border-rose-500/40 bg-rose-500/10'
                                    : isIrregular
                                      ? 'border-amber-500/50 bg-amber-500/15'
                                      : 'border-cyan-500/30 bg-cyan-500/10'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1">
                                  <span
                                    className={`truncate text-xs font-bold ${
                                      isCancelled ? 'text-rose-300 line-through' : 'text-white'
                                    }`}
                                  >
                                    {ev.meta?.subject || ev.title}
                                  </span>
                                  {ev.meta?.room && (
                                    <span className="shrink-0 rounded bg-slate-900/80 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                                      {ev.meta.room}
                                    </span>
                                  )}
                                </div>
                                <div className="mt-0.5 flex items-center justify-between gap-1 text-[10px] text-slate-300">
                                  <span className="truncate">{ev.meta?.teacher || ev.sourceName}</span>
                                  {isCancelled && (
                                    <span className="font-bold text-rose-400">
                                      {lang === 'de' ? 'Entfall' : 'Cancelled'}
                                    </span>
                                  )}
                                  {isIrregular && (
                                    <span className="font-bold text-amber-300">
                                      {lang === 'de' ? 'Vertretung' : 'Sub'}
                                    </span>
                                  )}
                                </div>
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

          {untisSources.length === 0 && (
            <div className="mt-4 rounded-2xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-400">
              {lang === 'de'
                ? 'Noch kein WebUntis-Stundenplan verknüpft. Klicke oben auf „+ WebUntis“ oder „Untis Live“.'
                : 'No WebUntis timetable connected yet. Click "+ WebUntis" or "Untis Live" above.'}
            </div>
          )}
        </div>
      )}

      {inspectedEvent && (
        <EventDetailModal event={inspectedEvent} onClose={() => setInspectedEvent(null)} />
      )}
      {editingSource && onSaveCalendarSource && (
        <WebUntisDialog
          source={editingSource}
          onSave={async (next) => {
            await onSaveCalendarSource(next);
            setEditingSource(null);
          }}
          onClose={() => setEditingSource(null)}
        />
      )}
    </div>
  );
}
