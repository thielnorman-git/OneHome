import { useMemo, useState, type CSSProperties } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Plus,
  Repeat,
} from 'lucide-react';
import type { FamilyProfile, TodoItem, TodoTaskStatus } from '@shared/types';
import { formatRecurrenceLabel, parseIsoDateOnly } from '@shared/taskRules';
import { hasOwnSchedule, scheduleTaskOccurrences } from '../todoSchedule';
import {
  WEEKDAYS_SHORT_DE,
  WEEKDAYS_SHORT_EN,
  addDays,
  addMonths,
  atLocalNoon,
  getIsoWeekNumber,
  getMonthGridDays,
  getWeekDays,
  startOfIsoWeek,
  toLocalDateKey,
} from './calendar/calendarUtils';
import { useI18n } from '../i18n';

export interface TodoCalendarEntry {
  listId: string;
  listName: string;
  item: TodoItem;
}

interface PlacedOccurrence extends TodoCalendarEntry {
  date: string;
  isProjected: boolean;
  status: TodoTaskStatus;
}

interface TodoCalendarViewProps {
  mode: 'week' | 'month';
  /** Scoped by list, category and "mine"; the status filter applies to each day's entry here */
  tasks: TodoCalendarEntry[];
  statusFilter: 'all' | 'mine' | 'open' | 'approval' | 'done';
  profiles: FamilyProfile[];
  activeProfile?: FamilyProfile | null;
  isManager: boolean;
  busyId: string | null;
  canModifyTask: (item: TodoItem) => boolean;
  getEffectiveStatus: (item: TodoItem) => TodoTaskStatus;
  onToggleTask: (listId: string, item: TodoItem) => void;
  onEditTask: (listId: string, item: TodoItem) => void;
  onCreateTaskOnDate?: (dateIso: string) => void;
}

const WEEKDAY_ACCENTS = ['#0ea5e9', '#10b981', '#8b5cf6', '#f59e0b', '#ec4899', '#14b8a6', '#f43f5e'];

function getAssigneeIds(item: TodoItem): string[] {
  if (Array.isArray(item.assignedUserIds) && item.assignedUserIds.length > 0) {
    return Array.from(new Set(item.assignedUserIds.filter(Boolean)));
  }
  return item.assignedToProfileId ? [item.assignedToProfileId] : [];
}

/**
 * Week and month calendar view for tasks. `scheduleTaskOccurrences` places recurring tasks on the
 * visible days; previews look different from due ones. Tasks without a day (no `dueDate`, no daily or
 * weekday rule) are in a collapsible section below the grid.
 */
export function TodoCalendarView({
  mode,
  tasks,
  statusFilter,
  profiles,
  activeProfile,
  isManager,
  busyId,
  canModifyTask,
  getEffectiveStatus,
  onToggleTask,
  onEditTask,
  onCreateTaskOnDate,
}: TodoCalendarViewProps) {
  const { lang, locale } = useI18n();
  const de = lang === 'de';
  const [anchorDate, setAnchorDate] = useState<Date>(() => atLocalNoon(new Date()));
  const [undatedOpen, setUndatedOpen] = useState(mode === 'week');
  // Month cells list three tasks; tapping "+N" shows the rest of that day
  const [expandedDay, setExpandedDay] = useState('');

  const todayKey = toLocalDateKey(new Date());
  const weekdayLabels = de ? WEEKDAYS_SHORT_DE : WEEKDAYS_SHORT_EN;

  const profileColorMap = useMemo(() => {
    const map = new Map<string, { name: string; color: string }>();
    for (const p of profiles) {
      map.set(p.id, { name: p.displayName || p.name, color: p.color || '#06b6d4' });
    }
    return map;
  }, [profiles]);

  const { days, rangeStart, rangeEnd, heading } = useMemo(() => {
    if (mode === 'week') {
      const ws = startOfIsoWeek(anchorDate);
      const list = getWeekDays(ws);
      const first = list[0];
      const last = list[list.length - 1];
      const fmt = (d: Date) =>
        `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.`;
      const kw = getIsoWeekNumber(first);
      return {
        days: list,
        rangeStart: toLocalDateKey(first),
        rangeEnd: toLocalDateKey(last),
        heading: `${de ? 'KW' : 'W'} ${kw} · ${fmt(first)} – ${fmt(last)}${last.getFullYear()}`,
      };
    }
    const list = getMonthGridDays(anchorDate);
    return {
      days: list,
      rangeStart: toLocalDateKey(list[0]),
      rangeEnd: toLocalDateKey(list[list.length - 1]),
      heading: anchorDate.toLocaleDateString(locale, { month: 'long', year: 'numeric' }),
    };
  }, [anchorDate, de, locale, mode]);

  const { byDate, undatedTasks } = useMemo(() => {
    const map = new Map<string, PlacedOccurrence[]>();
    const undated: TodoCalendarEntry[] = [];

    const matches = (status: TodoTaskStatus) => {
      if (statusFilter === 'open') return status !== 'done';
      if (statusFilter === 'done') return status === 'done';
      if (statusFilter === 'approval') return status === 'pending_approval';
      return true;
    };

    for (const entry of tasks) {
      const { item } = entry;
      const status = getEffectiveStatus(item);
      if (!parseIsoDateOnly(item.dueDate) && !hasOwnSchedule(item)) {
        if (matches(status)) undated.push(entry);
        continue;
      }
      for (const occ of scheduleTaskOccurrences(item, rangeStart, rangeEnd, todayKey)) {
        const shown = occ.isProjected ? 'open' : occ.isPastCompletion ? 'done' : status;
        if (!matches(shown)) continue;
        const list = map.get(occ.date) ?? [];
        list.push({ ...entry, date: occ.date, isProjected: occ.isProjected, status: shown });
        map.set(occ.date, list);
      }
    }

    // Actual due entries first, then projected previews; open before done; then title
    for (const list of map.values()) {
      list.sort(
        (a, b) =>
          Number(a.isProjected) - Number(b.isProjected) ||
          Number(a.status === 'done') - Number(b.status === 'done') ||
          a.item.title.localeCompare(b.item.title)
      );
    }

    return { byDate: map, undatedTasks: undated };
  }, [getEffectiveStatus, rangeEnd, rangeStart, statusFilter, tasks, todayKey]);

  const navigate = (dir: -1 | 1) => {
    setAnchorDate((prev) => (mode === 'week' ? addDays(prev, dir * 7) : addMonths(prev, dir)));
  };

  const canToggleEntry = (entry: PlacedOccurrence): boolean => {
    if (entry.isProjected || busyId === entry.item.id) return false;
    if (entry.status === 'done' && !isManager) return false;
    if (isManager) return true;
    const ids = getAssigneeIds(entry.item);
    return ids.length === 0 || !activeProfile || ids.includes(activeProfile.id);
  };

  const handleCardClick = (entry: PlacedOccurrence) => {
    if (canModifyTask(entry.item) || isManager) {
      onEditTask(entry.listId, entry.item);
    } else if (canToggleEntry(entry)) {
      // Members: tapping their task ticks it off
      onToggleTask(entry.listId, entry.item);
    }
  };

  return (
    <div className="min-w-0 space-y-3 overflow-x-clip" data-testid="todo-calendar-view" data-mode={mode}>
      {/* Navigation Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => navigate(-1)}
            aria-label={de ? 'Zurück' : 'Previous'}
            data-testid="todo-cal-prev"
            className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-lg border border-slate-800 bg-slate-950 text-slate-300 transition hover:border-cyan-500/40 hover:text-white"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setAnchorDate(atLocalNoon(new Date()))}
            data-testid="todo-cal-today"
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-slate-800 bg-slate-950 px-3 text-xs font-semibold text-slate-200 transition hover:border-cyan-500/40 hover:text-white"
          >
            {de ? 'Heute' : 'Today'}
          </button>
          {/* Week numbers to jump ahead, as in the main calendar */}
          {mode === 'week' &&
            [0, 1, 2].map((offset) => {
              const monday = addDays(startOfIsoWeek(anchorDate), offset * 7);
              return (
                <button
                  key={offset}
                  type="button"
                  data-testid="todo-cal-week-pill"
                  aria-pressed={offset === 0}
                  onClick={() => setAnchorDate(atLocalNoon(monday))}
                  className={`min-h-[44px] min-w-[44px] rounded-full px-3 text-xs font-semibold tabular-nums transition ${
                    offset === 0
                      ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40'
                      : 'text-slate-400 hover:bg-slate-800/40 hover:text-slate-100'
                  }`}
                >
                  {de ? `KW ${getIsoWeekNumber(monday)}` : `W${getIsoWeekNumber(monday)}`}
                </button>
              );
            })}
          <button
            type="button"
            onClick={() => navigate(1)}
            aria-label={de ? 'Weiter' : 'Next'}
            data-testid="todo-cal-next"
            className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-lg border border-slate-800 bg-slate-950 text-slate-300 transition hover:border-cyan-500/40 hover:text-white"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <h3 className="text-sm font-bold text-white capitalize" data-testid="todo-cal-heading">
          {heading}
        </h3>
      </div>

      {/* Week: board-like columns, one per day, filling the view (stacks on narrow screens) */}
      {mode === 'week' ? (
        <div className="grid grid-cols-1 items-stretch gap-2 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-7">
          {days.map((day, idx) => {
            const key = toLocalDateKey(day);
            const isToday = key === todayKey;
            const entries = byDate.get(key) ?? [];
            const accent = WEEKDAY_ACCENTS[idx];
            const openCount = entries.filter((e) => !e.isProjected && e.status !== 'done').length;
            return (
              <div
                key={key}
                data-testid="todo-cal-day"
                data-date={key}
                style={{ '--col-accent': accent } as CSSProperties}
                className={`oh-todo-col flex min-h-[320px] min-w-0 flex-col gap-2 rounded-2xl p-2 ${isToday ? 'ring-2 ring-cyan-500/60' : ''}`}
              >
                <div className="flex items-center justify-between gap-1">
                  <div className="min-w-0">
                    <h4 className="truncate text-sm font-bold text-white">
                      {weekdayLabels[idx]} {day.getDate()}.{day.getMonth() + 1}.
                    </h4>
                    <div className="truncate text-[11px] text-slate-300">
                      {isToday ? (de ? 'Heute · ' : 'Today · ') : ''}
                      {openCount} {de ? 'offen' : 'open'}
                    </div>
                  </div>
                  {onCreateTaskOnDate && (
                    <button
                      type="button"
                      onClick={() => onCreateTaskOnDate(key)}
                      aria-label={de ? `Aufgabe für ${key} erstellen` : `Create task for ${key}`}
                      className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-full transition hover:brightness-110"
                    >
                      <span
                        className="flex h-7 w-7 items-center justify-center rounded-full text-white shadow-sm"
                        style={{ backgroundColor: accent }}
                      >
                        <Plus className="h-4 w-4" />
                      </span>
                    </button>
                  )}
                </div>

                {entries.length === 0 ? (
                  <div className="flex flex-1 items-center justify-center py-4 text-center text-xs text-slate-400">
                    {de ? 'Nichts fällig' : 'Nothing due'}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {entries.map((entry) => {
                      const isDone = entry.status === 'done';
                      const isPending = entry.status === 'pending_approval';
                      const assignees = getAssigneeIds(entry.item);
                      const owner = assignees.length === 1 ? profileColorMap.get(assignees[0]) : undefined;

                      return (
                        <div
                          key={`${entry.listId}-${entry.item.id}-${entry.date}-${entry.isProjected ? 'p' : 'a'}`}
                          data-testid="todo-cal-item"
                          data-projected={entry.isProjected ? 'true' : 'false'}
                          className={`oh-todo-col-card flex min-w-0 items-center rounded-xl ${
                            entry.isProjected ? 'is-projected' : ''
                          } ${isDone ? 'is-done' : ''}`}
                        >
                          {!entry.isProjected ? (
                            <button
                              type="button"
                              disabled={!canToggleEntry(entry)}
                              onClick={() => onToggleTask(entry.listId, entry.item)}
                              aria-label={isDone ? (de ? 'Wieder öffnen' : 'Reopen') : de ? 'Abhaken' : 'Complete'}
                              className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-lg disabled:cursor-default"
                            >
                              <span
                                className={`flex h-6 w-6 items-center justify-center rounded-md border-2 ${
                                  isDone
                                    ? 'border-emerald-500 bg-emerald-500 text-slate-950'
                                    : isPending
                                      ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                                      : 'border-slate-400/60 bg-white/80 dark:bg-slate-950/70'
                                }`}
                              >
                                {isDone ? <Check className="h-3.5 w-3.5" /> : isPending ? <Clock className="h-3.5 w-3.5" /> : null}
                              </span>
                            </button>
                          ) : (
                            <span
                              className="inline-flex h-[44px] w-7 shrink-0 items-center justify-center text-slate-400"
                              title={de ? 'Wiederkehrende Vorschau' : 'Recurring preview'}
                              aria-hidden="true"
                            >
                              <Repeat className="h-3.5 w-3.5" />
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => handleCardClick(entry)}
                            className="min-h-[44px] min-w-0 flex-1 py-1.5 pr-2 text-left"
                          >
                            <div
                              className={`text-xs font-semibold leading-snug break-words ${
                                isDone ? 'text-slate-400 line-through' : 'text-white'
                              }`}
                            >
                              {entry.item.title}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-slate-300">
                              {owner && (
                                <>
                                  <span
                                    className="inline-block h-2 w-2 shrink-0 rounded-full"
                                    style={{ backgroundColor: owner.color }}
                                  />
                                  <span className="truncate">{owner.name}</span>
                                </>
                              )}
                              {entry.isProjected && <span>{formatRecurrenceLabel(entry.item, lang)}</span>}
                              {!entry.isProjected && (entry.item.points ?? 0) > 0 && (
                                <span className="font-mono font-semibold text-amber-300">+{entry.item.points}</span>
                              )}
                            </div>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        /* Month Grid (horizontally scrollable only on very narrow screens) */
        <div className="overflow-x-auto pb-1" style={{ touchAction: 'pan-x' }}>
          <div className="min-w-[540px] space-y-1">
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold uppercase text-slate-400">
              {weekdayLabels.map((lbl) => (
                <div key={lbl} className="py-1">
                  {lbl}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {days.map((day) => {
                const key = toLocalDateKey(day);
                const isToday = key === todayKey;
                const inMonth = day.getMonth() === anchorDate.getMonth();
                const entries = byDate.get(key) ?? [];
                const visible = key === expandedDay ? entries : entries.slice(0, 3);
                const extra = entries.length - visible.length;

                return (
                  <div
                    key={key}
                    data-testid="todo-cal-day"
                    data-date={key}
                    className={`flex min-h-[96px] min-w-0 flex-col gap-1 rounded-xl border p-1.5 ${
                      isToday
                        ? 'border-cyan-500/55 bg-cyan-500/5'
                        : inMonth
                          ? 'border-slate-800 bg-slate-950/60'
                          : 'border-slate-800/40 bg-slate-950/25 opacity-55'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`font-mono text-[11px] font-semibold tabular-nums ${
                          isToday ? 'text-cyan-300' : 'text-slate-300'
                        }`}
                      >
                        {day.getDate()}
                      </span>
                      {extra > 0 && (
                        <button
                          type="button"
                          onClick={() => setExpandedDay(key)}
                          aria-label={de ? `${extra} weitere Aufgaben anzeigen` : `Show ${extra} more tasks`}
                          className="min-h-[44px] min-w-[44px] rounded-md text-[11px] font-semibold text-slate-300 hover:bg-slate-800/60"
                        >
                          +{extra}
                        </button>
                      )}
                    </div>
                    <div className="space-y-1">
                      {visible.map((entry) => {
                        const isDone = entry.status === 'done';
                        const isPending = entry.status === 'pending_approval';
                        return (
                          <button
                            key={`${entry.listId}-${entry.item.id}-${entry.date}-${entry.isProjected ? 'p' : 'a'}`}
                            type="button"
                            data-testid="todo-cal-item"
                            data-projected={entry.isProjected ? 'true' : 'false'}
                            onClick={() => handleCardClick(entry)}
                            title={
                              entry.isProjected
                                ? `${entry.item.title} (${formatRecurrenceLabel(entry.item, lang)})`
                                : entry.item.title
                            }
                            className={`flex min-h-[44px] w-full min-w-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-left text-[10px] font-medium transition ${
                              entry.isProjected
                                ? 'border-dashed border-slate-700/80 bg-slate-900/35 text-slate-300 opacity-80'
                                : isPending
                                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                                  : isDone
                                    ? 'border-slate-800/70 bg-slate-900/50 text-slate-400 line-through opacity-70'
                                    : 'border-slate-700/80 bg-slate-900 text-slate-100 hover:border-cyan-500/40'
                            }`}
                          >
                            {entry.isProjected && <Repeat className="h-2.5 w-2.5 shrink-0 text-slate-400" />}
                            {!entry.isProjected && isDone && <Check className="h-2.5 w-2.5 shrink-0 text-emerald-400" />}
                            <span className="truncate">{entry.item.title}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Collapsible Undated Tasks Section */}
      {undatedTasks.length > 0 && (
        <div
          className="rounded-xl border border-slate-800 bg-slate-950/50"
          data-testid="todo-cal-undated"
        >
          <button
            type="button"
            onClick={() => setUndatedOpen((prev) => !prev)}
            aria-expanded={undatedOpen}
            className="flex min-h-[44px] w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-semibold text-slate-300 transition hover:text-white"
          >
            <span>
              {de ? 'Ohne Fälligkeitsdatum' : 'Without due date'} ({undatedTasks.length})
            </span>
            {undatedOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          {undatedOpen && (
            <div className="grid grid-cols-1 gap-1.5 border-t border-slate-800/70 p-2.5 sm:grid-cols-2 xl:grid-cols-4">
              {undatedTasks.map(({ listId, listName, item }) => {
                const status = getEffectiveStatus(item);
                const isDone = status === 'done';
                const entry: PlacedOccurrence = {
                  listId,
                  listName,
                  item,
                  date: '',
                  isProjected: false,
                  status,
                };
                return (
                  <div
                    key={`${listId}-${item.id}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-2 py-1"
                  >
                    <button
                      type="button"
                      disabled={!canToggleEntry(entry)}
                      onClick={() => onToggleTask(listId, item)}
                      aria-label={isDone ? (de ? 'Wieder öffnen' : 'Reopen') : (de ? 'Abhaken' : 'Complete')}
                      className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-md disabled:cursor-default"
                    >
                      <span
                        className={`flex h-5 w-5 items-center justify-center rounded border-2 ${
                          isDone ? 'border-emerald-500 bg-emerald-500 text-slate-950' : 'border-slate-600 bg-slate-950'
                        }`}
                      >
                        {isDone && <Check className="h-3 w-3" />}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCardClick(entry)}
                      className="min-h-[44px] min-w-0 flex-1 text-left"
                    >
                      <div className={`truncate text-xs font-medium ${isDone ? 'text-slate-400 line-through' : 'text-white'}`}>
                        {item.title}
                      </div>
                      {item.recurrence && item.recurrence !== 'once' && (
                        <div className="inline-flex items-center gap-1 text-[10px] text-slate-400">
                          <Repeat className="h-2.5 w-2.5" />
                          <span>{formatRecurrenceLabel(item, lang)}</span>
                        </div>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
