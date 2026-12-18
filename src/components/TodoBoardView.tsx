import { useMemo, useState, type CSSProperties } from 'react';
import {
  BookOpen,
  Calendar as CalendarIcon,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Coins,
  Gift,
  Home,
  Moon,
  Plus,
  Repeat,
  Star,
  Sun,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import type {
  FamilyProfile,
  TodoCategory,
  TodoItem,
  TodoList,
  TodoTaskStatus,
  TodoTimeOfDay,
} from '@shared/types';
import { formatRecurrenceLabel, parseIsoDateOnly, projectTaskOccurrencesInRange } from '@shared/taskRules';
import { addDays, atLocalNoon, toLocalDateKey } from './calendar/calendarUtils';
import { scheduleTaskOccurrences } from '../todoSchedule';
import { ProfileAvatar } from './ProfileSwitcher';
import { useI18n } from '../i18n';

export interface TodoBoardTaskEntry {
  listId: string;
  listName: string;
  item: TodoItem;
}

interface BoardCardItem extends TodoBoardTaskEntry {
  isProjected: boolean;
  status: TodoTaskStatus;
  /** Profile ID whose share is toggled for multi-assignee `individual` tasks. */
  targetProfileId?: string;
}

interface BoardColumn {
  id: string;
  isFamily: boolean;
  label: string;
  accent: string;
  profile?: FamilyProfile;
  points?: number;
  items: BoardCardItem[];
  openCount: number;
  doneCount: number;
  totalCount: number;
}

interface TodoBoardViewProps {
  tasks: TodoBoardTaskEntry[];
  todoLists: TodoList[];
  activeListId: string;
  onSelectList: (listId: string) => void;
  profiles: FamilyProfile[];
  activeProfile?: FamilyProfile | null;
  statusFilter: 'all' | 'mine' | 'open' | 'approval' | 'done';
  isManager: boolean;
  managesTasks: boolean;
  canCreateInActiveList: boolean;
  /** Without the admin password a profile may still add notes for itself */
  canCreateOwn: boolean;
  busyId: string | null;
  pointsByProfileId: Record<string, number>;
  canModifyTask: (item: TodoItem) => boolean;
  onToggleTask: (listId: string, item: TodoItem, explicitProfileId?: string) => void;
  onEditTask: (listId: string, item: TodoItem) => void;
  onCreateTask: (preset: { assigneeIds?: string[]; dueDate?: string }) => void;
}

const BUCKET_ORDER: readonly TodoTimeOfDay[] = ['morning', 'anytime', 'evening'];

function getAssigneeIds(item: TodoItem): string[] {
  if (Array.isArray(item.assignedUserIds) && item.assignedUserIds.length > 0) {
    return Array.from(new Set(item.assignedUserIds.filter(Boolean)));
  }
  return item.assignedToProfileId ? [item.assignedToProfileId] : [];
}

function isIndividualMulti(item: TodoItem): boolean {
  const ids = getAssigneeIds(item);
  if (ids.length <= 1) return false;
  if (item.assignmentMode === 'first_wins') return false;
  return true;
}

function statusForProfile(item: TodoItem, profileId?: string): TodoTaskStatus {
  if (profileId && isIndividualMulti(item)) {
    return item.completionsByUser?.[profileId]?.status ?? 'open';
  }
  return item.status ?? (item.done ? 'done' : 'open');
}

function CategoryGlyph({ category }: { category?: TodoCategory }) {
  switch (category) {
    case 'kitchen':
      return <UtensilsCrossed className="h-4 w-4 text-emerald-400" aria-hidden="true" />;
    case 'school':
      return <BookOpen className="h-4 w-4 text-indigo-400" aria-hidden="true" />;
    case 'personal':
      return <Star className="h-4 w-4 text-amber-400" aria-hidden="true" />;
    case 'special':
      return <Gift className="h-4 w-4 text-pink-400" aria-hidden="true" />;
    case 'household':
    default:
      return <Home className="h-4 w-4 text-cyan-400" aria-hidden="true" />;
  }
}

function BucketIcon({ bucket }: { bucket: TodoTimeOfDay }) {
  if (bucket === 'morning') return <Sun className="h-4 w-4 text-amber-400" aria-hidden="true" />;
  if (bucket === 'evening') return <Moon className="h-4 w-4 text-indigo-400" aria-hidden="true" />;
  return <ClipboardList className="h-4 w-4 text-slate-400" aria-hidden="true" />;
}

function formatDayPillLabel(dateKey: string, todayKey: string, locale: string, de: boolean): string {
  if (dateKey === todayKey) return de ? 'Heute' : 'Today';
  const tomorrowKey = toLocalDateKey(addDays(atLocalNoon(new Date()), 1));
  if (dateKey === tomorrowKey) return de ? 'Morgen' : 'Tomorrow';
  const yesterdayKey = toLocalDateKey(addDays(atLocalNoon(new Date()), -1));
  if (dateKey === yesterdayKey) return de ? 'Gestern' : 'Yesterday';
  const parts = dateKey.split('-').map(Number);
  const d = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
  return d.toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit' });
}

/**
 * Skylight-style family board for tasks: one pastel-tinted column per family member (plus an
 * unassigned "Familie" column), with avatar progress ring, open-task badge, points pill,
 * collapsible time-of-day buckets (morning / anytime / evening), and `< Heute >` day navigation.
 */
export function TodoBoardView({
  tasks,
  todoLists,
  activeListId,
  onSelectList,
  profiles,
  activeProfile,
  statusFilter,
  isManager,
  managesTasks,
  canCreateInActiveList,
  canCreateOwn,
  busyId,
  pointsByProfileId,
  canModifyTask,
  onToggleTask,
  onEditTask,
  onCreateTask,
}: TodoBoardViewProps) {
  const { lang, locale } = useI18n();
  const de = lang === 'de';
  const [selectedDate, setSelectedDate] = useState<Date>(() => atLocalNoon(new Date()));
  const [collapsedBuckets, setCollapsedBuckets] = useState<Set<string>>(() => new Set());

  const todayKey = toLocalDateKey(new Date());
  const selectedKey = toLocalDateKey(selectedDate);
  const isToday = selectedKey === todayKey;

  const toggleBucket = (colId: string, bucket: TodoTimeOfDay) => {
    const key = `${colId}::${bucket}`;
    setCollapsedBuckets((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const columns = useMemo<BoardColumn[]>(() => {
    const visibleProfiles =
      statusFilter === 'mine' && activeProfile
        ? profiles.filter((p) => p.id === activeProfile.id)
        : profiles;

    const bucketsByCol = new Map<string, BoardCardItem[]>();
    bucketsByCol.set('__family__', []);
    for (const p of visibleProfiles) bucketsByCol.set(p.id, []);

    const addIfMatchesDay = (colId: string, entry: TodoBoardTaskEntry, profileId?: string) => {
      const { item } = entry;
      const hasDue = Boolean(parseIsoDateOnly(item.dueDate));
      let include = false;
      let isProjected = false;

      if (hasDue) {
        const occ = projectTaskOccurrencesInRange(item, selectedKey, selectedKey);
        if (occ.length > 0) {
          include = true;
          isProjected = occ[0].isProjected;
        }
      } else if (item.recurrence === 'custom') {
        // "Every X days" has its own days, the same as in week, month and calendar
        const occ = scheduleTaskOccurrences(item, selectedKey, selectedKey, todayKey);
        include = occ.length > 0;
        isProjected = occ[0]?.isProjected ?? false;
      } else {
        // Tasks without dueDate ("Beliebiger Tag") show on Today; daily recurring also project forward
        if (selectedKey === todayKey) {
          include = true;
          isProjected = false;
        } else if (selectedKey > todayKey && item.recurrence === 'daily') {
          include = true;
          isProjected = true;
        }
      }

      if (!include) return;

      const status: TodoTaskStatus = isProjected ? 'open' : statusForProfile(item, profileId);
      // Respect active status filter per individual share inside each column
      if (statusFilter === 'open' && status === 'done') return;
      if (statusFilter === 'done' && status !== 'done') return;
      if (statusFilter === 'approval' && status !== 'pending_approval') return;

      const list = bucketsByCol.get(colId);
      if (!list) return;
      list.push({
        ...entry,
        isProjected,
        status,
        targetProfileId: profileId && isIndividualMulti(item) ? profileId : undefined,
      });
    };

    for (const entry of tasks) {
      const assignees = getAssigneeIds(entry.item);
      if (assignees.length === 0) {
        addIfMatchesDay('__family__', entry);
      } else {
        for (const uid of assignees) {
          if (bucketsByCol.has(uid)) {
            addIfMatchesDay(uid, entry, uid);
          }
        }
      }
    }

    const sortItems = (list: BoardCardItem[]) =>
      list.sort(
        (a, b) =>
          Number(a.isProjected) - Number(b.isProjected) ||
          Number(a.status === 'done') - Number(b.status === 'done') ||
          a.item.title.localeCompare(b.item.title)
      );

    const out: BoardColumn[] = [];
    const familyItems = sortItems(bucketsByCol.get('__family__') ?? []);
    if (statusFilter !== 'mine') {
      const openCount = familyItems.filter((i) => !i.isProjected && i.status !== 'done').length;
      const doneCount = familyItems.filter((i) => !i.isProjected && i.status === 'done').length;
      out.push({
        id: '__family__',
        isFamily: true,
        label: de ? 'Familie' : 'Family',
        accent: '#f59e0b',
        items: familyItems,
        openCount,
        doneCount,
        totalCount: openCount + doneCount,
      });
    }

    for (const profile of visibleProfiles) {
      const items = sortItems(bucketsByCol.get(profile.id) ?? []);
      const openCount = items.filter((i) => !i.isProjected && i.status !== 'done').length;
      const doneCount = items.filter((i) => !i.isProjected && i.status === 'done').length;
      out.push({
        id: profile.id,
        isFamily: false,
        label: profile.displayName || profile.name,
        accent: profile.color || '#06b6d4',
        profile,
        points: pointsByProfileId[profile.id] ?? 0,
        items,
        openCount,
        doneCount,
        totalCount: openCount + doneCount,
      });
    }

    return out;
  }, [activeProfile, de, pointsByProfileId, profiles, selectedKey, statusFilter, tasks, todayKey]);

  const bucketLabel = (bucket: TodoTimeOfDay): string => {
    if (bucket === 'morning') return de ? 'Morgens' : 'Morning';
    if (bucket === 'evening') return de ? 'Abends' : 'Evening';
    return de ? 'Tagsüber' : 'Anytime';
  };

  const canToggleCard = (card: BoardCardItem): boolean => {
    if (card.isProjected || busyId === card.item.id) return false;
    if (card.status === 'done' && !isManager) return false;
    if (isManager) return true;
    if (card.targetProfileId && activeProfile && card.targetProfileId !== activeProfile.id) return false;
    const ids = getAssigneeIds(card.item);
    return ids.length === 0 || !activeProfile || ids.includes(activeProfile.id);
  };

  const dayLabel = formatDayPillLabel(selectedKey, todayKey, locale, de);

  return (
    <div className="min-w-0 space-y-3 overflow-x-clip" data-testid="todo-board-view" data-date={selectedKey}>
      {/* Day Navigation Bar (< Heute >) + Optional List Picker */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <label
            className="relative inline-flex h-[44px] w-[44px] cursor-pointer items-center justify-center rounded-full border border-slate-800 bg-slate-950/80 text-slate-300 transition hover:border-cyan-500/40 hover:text-white"
            aria-label={de ? 'Datum wählen' : 'Pick date'}
          >
            <CalendarIcon className="h-4 w-4" aria-hidden="true" />
            <input
              type="date"
              value={selectedKey}
              onChange={(e) => {
                if (e.target.value && parseIsoDateOnly(e.target.value)) {
                  const [y, m, d] = e.target.value.split('-').map(Number);
                  setSelectedDate(new Date(y, m - 1, d, 12, 0, 0));
                }
              }}
              className="sr-only"
            />
          </label>
          <button
            type="button"
            data-testid="todo-board-prev"
            onClick={() => setSelectedDate((prev) => addDays(prev, -1))}
            aria-label={de ? 'Vorheriger Tag' : 'Previous day'}
            className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-full border border-slate-800 bg-slate-950/80 text-slate-300 transition hover:border-cyan-500/40 hover:text-white"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            data-testid="todo-board-today"
            onClick={() => setSelectedDate(atLocalNoon(new Date()))}
            className={`inline-flex min-h-[44px] min-w-[96px] items-center justify-center rounded-full border px-4 text-xs font-semibold transition ${
              isToday
                ? 'border-cyan-500/45 bg-cyan-500/15 text-cyan-200'
                : 'border-slate-800 bg-slate-950/80 text-slate-200 hover:border-cyan-500/40'
            }`}
          >
            {dayLabel}
          </button>
          <button
            type="button"
            data-testid="todo-board-next"
            onClick={() => setSelectedDate((prev) => addDays(prev, 1))}
            aria-label={de ? 'Nächster Tag' : 'Next day'}
            className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-full border border-slate-800 bg-slate-950/80 text-slate-300 transition hover:border-cyan-500/40 hover:text-white"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        {todoLists.length > 1 && (
          <select
            aria-label={de ? 'Aufgabenliste' : 'Task list'}
            value={activeListId}
            onChange={(e) => onSelectList(e.target.value)}
            className="min-h-[44px] rounded-xl border border-slate-800 bg-slate-950/80 px-3 text-xs font-semibold text-slate-200"
          >
            {todoLists.map((list) => (
              <option key={list.id} value={list.id}>
                {list.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Horizontally Scrollable Family Profile Columns */}
      {columns.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-400">
          {de ? 'Keine Familienprofile vorhanden.' : 'No family profiles available.'}
        </div>
      ) : (
        <div
          className="flex items-stretch gap-3 overflow-x-auto pb-2"
          style={{ touchAction: 'pan-x pan-y' }}
        >
          {columns.map((col) => {
            const pct = col.totalCount > 0 ? Math.round((col.doneCount / col.totalCount) * 100) : 0;
            const ringRadius = 22;
            const ringCircumference = 2 * Math.PI * ringRadius;
            const ringOffset = ringCircumference * (1 - pct / 100);

            const grouped = BUCKET_ORDER.map((bucket) => ({
              bucket,
              items: col.items.filter((c) => (c.item.timeOfDay ?? 'anytime') === bucket),
            })).filter((g) => g.items.length > 0);

            return (
              <div
                key={col.id}
                data-testid={`todo-board-col-${col.id}`}
                style={{ '--col-accent': col.accent } as CSSProperties}
                className="oh-todo-col flex min-h-[320px] w-[82vw] max-w-[330px] min-w-[260px] shrink-0 flex-1 flex-col rounded-2xl p-3 sm:w-[290px]"
              >
                {/* Column Header: Avatar + Ring + Open Badge + Name + (+) + Points Pill */}
                <div className="mb-3 flex items-start gap-2.5">
                  <div className="relative h-12 w-12 shrink-0">
                    <svg className="h-12 w-12 -rotate-90" viewBox="0 0 48 48" aria-hidden="true">
                      <circle
                        cx="24"
                        cy="24"
                        r={ringRadius}
                        fill="none"
                        stroke="currentColor"
                        strokeOpacity="0.18"
                        strokeWidth="3"
                        style={{ color: col.accent }}
                      />
                      {pct > 0 && (
                        <circle
                          cx="24"
                          cy="24"
                          r={ringRadius}
                          fill="none"
                          stroke={col.accent}
                          strokeWidth="3"
                          strokeLinecap="round"
                          strokeDasharray={ringCircumference}
                          strokeDashoffset={ringOffset}
                        />
                      )}
                    </svg>
                    <div className="absolute inset-0 flex items-center justify-center">
                      {col.profile ? (
                        <ProfileAvatar profile={col.profile} size="sm" />
                      ) : (
                        <span
                          className="flex h-8 w-8 items-center justify-center rounded-full text-slate-950"
                          style={{ backgroundColor: col.accent }}
                        >
                          <Users className="h-4 w-4" aria-hidden="true" />
                        </span>
                      )}
                    </div>
                    {col.openCount > 0 && (
                      <span
                        data-testid={`todo-board-open-count-${col.id}`}
                        className="absolute -right-0.5 -bottom-0.5 inline-flex h-5 min-w-[20px] items-center justify-center rounded-full border border-slate-900 bg-white px-1 font-mono text-[10px] font-bold text-slate-900 shadow-sm"
                      >
                        {col.openCount}
                      </span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <h3 className="truncate text-sm font-bold text-white">{col.label}</h3>
                      {canCreateInActiveList &&
                        (managesTasks || (canCreateOwn && col.profile?.id === activeProfile?.id)) && (
                        <button
                          type="button"
                          onClick={() =>
                            onCreateTask({
                              assigneeIds: col.profile ? [col.profile.id] : [],
                              dueDate: selectedKey,
                            })
                          }
                          aria-label={de ? `Aufgabe für ${col.label} hinzufügen` : `Add task for ${col.label}`}
                          className="inline-flex h-[44px] w-[44px] -mt-1.5 -mr-1.5 shrink-0 items-center justify-center rounded-full transition hover:brightness-110"
                        >
                          <span
                            className="flex h-7 w-7 items-center justify-center rounded-full text-white shadow-sm"
                            style={{ backgroundColor: col.accent }}
                          >
                            <Plus className="h-4 w-4" />
                          </span>
                        </button>
                      )}
                    </div>

                    {/* Points & Progress Pill */}
                    <div className="oh-todo-col-pill relative mt-1 flex h-6 items-center gap-1.5 overflow-hidden rounded-full px-2.5 text-[11px] font-semibold text-white">
                      {pct > 0 && (
                        <span
                          className="absolute inset-y-0 left-0 opacity-30 transition-all duration-300"
                          style={{ width: `${pct}%`, backgroundColor: col.accent }}
                          aria-hidden="true"
                        />
                      )}
                      {col.isFamily ? (
                        <span className="relative z-10 font-mono tabular-nums text-slate-200">
                          {col.doneCount}/{col.totalCount}
                        </span>
                      ) : (
                        <>
                          <Coins className="relative z-10 h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
                          <span className="relative z-10 font-mono tabular-nums">{col.points ?? 0}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Column Body: Time-of-Day Buckets */}
                {grouped.length === 0 ? (
                  <div className="flex flex-1 items-center justify-center py-6 text-center text-xs text-slate-400/80">
                    {de ? 'Alles erledigt' : 'All clear'}
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {grouped.map(({ bucket, items }) => {
                      const isCollapsed = collapsedBuckets.has(`${col.id}::${bucket}`);
                      return (
                        <div key={bucket} className="space-y-1.5">
                          <button
                            type="button"
                            onClick={() => toggleBucket(col.id, bucket)}
                            aria-expanded={!isCollapsed}
                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-1 text-xs font-semibold text-slate-300 transition hover:text-white"
                          >
                            <BucketIcon bucket={bucket} />
                            <span>{bucketLabel(bucket)}</span>
                            {isCollapsed ? (
                              <ChevronRight className="h-3.5 w-3.5 opacity-70" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5 opacity-70" />
                            )}
                          </button>

                          {!isCollapsed && (
                            <div className="space-y-1.5">
                              {items.map((card) => {
                                const isDone = card.status === 'done';
                                const isPending = card.status === 'pending_approval';
                                const toggleable = canToggleCard(card);
                                const isUndatedOnce =
                                  !parseIsoDateOnly(card.item.dueDate) &&
                                  (!card.item.recurrence || card.item.recurrence === 'once');

                                return (
                                  <div
                                    key={`${card.listId}-${card.item.id}-${col.id}-${card.isProjected ? 'p' : 'a'}`}
                                    data-task={card.item.title}
                                    data-projected={card.isProjected ? 'true' : 'false'}
                                    className={`oh-todo-col-card flex items-center gap-2 rounded-xl py-1.5 pr-1 pl-2.5 transition ${
                                      card.isProjected ? 'is-projected' : ''
                                    } ${isDone ? 'is-done' : ''}`}
                                  >
                                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-950/35">
                                      <CategoryGlyph category={card.item.category} />
                                    </span>

                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (canModifyTask(card.item) || isManager) onEditTask(card.listId, card.item);
                                      }}
                                      className="min-h-[44px] min-w-0 flex-1 py-1 text-left"
                                    >
                                      <div
                                        className={`line-clamp-2 text-xs font-semibold leading-snug ${
                                          isDone ? 'text-slate-400 line-through' : 'text-white'
                                        }`}
                                      >
                                        {card.item.title}
                                      </div>
                                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-300/85">
                                        {(card.item.points ?? 0) > 0 && (
                                          <span className="inline-flex items-center gap-0.5 font-mono font-semibold text-amber-300">
                                            <Star className="h-2.5 w-2.5 fill-amber-400 text-amber-400" aria-hidden="true" />
                                            {card.item.points}
                                          </span>
                                        )}
                                        {card.item.recurrence && card.item.recurrence !== 'once' ? (
                                          <span className="inline-flex items-center gap-0.5">
                                            {card.isProjected && <Repeat className="h-2.5 w-2.5" aria-hidden="true" />}
                                            {formatRecurrenceLabel(card.item, lang)}
                                          </span>
                                        ) : isUndatedOnce ? (
                                          <span>{de ? 'Beliebiger Tag' : 'Any day'}</span>
                                        ) : null}
                                        {isPending && (
                                          <span className="font-semibold text-amber-300">
                                            {de ? 'Freigabe' : 'Pending'}
                                          </span>
                                        )}
                                      </div>
                                    </button>

                                    {card.isProjected ? (
                                      <span
                                        className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center text-slate-400"
                                        title={de ? 'Wiederkehrende Vorschau' : 'Recurring preview'}
                                      >
                                        <Repeat className="h-4 w-4" aria-hidden="true" />
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={!toggleable}
                                        onClick={() =>
                                          onToggleTask(card.listId, card.item, card.targetProfileId)
                                        }
                                        aria-label={
                                          isDone
                                            ? de
                                              ? 'Wieder öffnen'
                                              : 'Reopen'
                                            : de
                                              ? 'Abhaken'
                                              : 'Complete'
                                        }
                                        className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-lg disabled:cursor-default"
                                      >
                                        <span
                                          className={`flex h-6 w-6 items-center justify-center rounded-md border-2 transition ${
                                            isDone
                                              ? 'border-emerald-500 bg-emerald-500 text-slate-950'
                                              : isPending
                                                ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                                                : 'border-slate-400/60 bg-white/80 dark:bg-slate-950/70'
                                          }`}
                                        >
                                          {isDone ? (
                                            <Check className="h-3.5 w-3.5 stroke-[3]" />
                                          ) : isPending ? (
                                            <Clock className="h-3.5 w-3.5" />
                                          ) : null}
                                        </span>
                                      </button>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
