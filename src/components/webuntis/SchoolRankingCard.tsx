import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Clock,
  Crown,
  Flame,
  ShieldAlert,
  TrendingUp,
  UserCheck,
  X,
} from 'lucide-react';
import type { CalendarSource, WebUntisSourceExtras } from '@shared/types';
import { useI18n } from '../../i18n';

interface SchoolRankingCardProps {
  sources: CalendarSource[];
  webUntisData: WebUntisSourceExtras[];
  weekStartKey: string;
  weekEndKey: string;
  kwNumber: number;
  todayKey: string;
  selectedSourceId: string;
  onSelectSource: (sourceId: string) => void;
  onOpenClassbook: (sourceId: string) => void;
  /** When set, the card is shown as a popover: the collapse toggle becomes a close button. */
  onClose?: () => void;
}

interface MoodRating {
  emoji: string;
  labelDe: string;
  labelEn: string;
  badgeClass: string;
  barColor: string;
}

interface KidRankingRow {
  sourceId: string;
  name: string;
  color: string;
  lateCount: number;
  lateMinutes: number;
  absenceCount: number;
  unexcusedCount: number;
  classbookCount: number;
  penaltyScore: number;
  punctualStreakDays: number | null;
  mood: MoodRating;
}

function calcLateMinutes(startTime?: string, endTime?: string): number {
  if (!startTime || !endTime) return 5;
  const [sh, sm] = startTime.split(':').map(Number);
  const [eh, em] = endTime.split(':').map(Number);
  if (![sh, sm, eh, em].every(Number.isFinite)) return 5;
  const diff = eh * 60 + em - (sh * 60 + sm);
  return diff > 0 && diff <= 120 ? diff : 5;
}

function daysBetween(dateStrA: string, dateStrB: string): number {
  const [ya, ma, da] = dateStrA.split('-').map(Number);
  const [yb, mb, db] = dateStrB.split('-').map(Number);
  const a = Date.UTC(ya, (ma || 1) - 1, da || 1);
  const b = Date.UTC(yb, (mb || 1) - 1, db || 1);
  return Math.max(0, Math.round((b - a) / 86400000));
}

function rateKid(
  lateCount: number,
  unexcusedCount: number,
  classbookCount: number,
  scope: 'week' | 'year'
): MoodRating {
  const score =
    scope === 'week'
      ? lateCount * 4 + unexcusedCount * 3 + classbookCount * 2
      : lateCount * 3 + unexcusedCount * 2 + Math.floor(classbookCount * 0.5);

  if (score === 0) {
    return {
      emoji: '😄',
      labelDe: 'VORBILDLICH',
      labelEn: 'EXEMPLARY',
      badgeClass: 'border-emerald-400/50 bg-emerald-400/10 text-emerald-400',
      barColor: '#34d399',
    };
  }
  if ((scope === 'week' && score <= 4) || (scope === 'year' && score <= 12)) {
    return {
      emoji: '🙂',
      labelDe: 'GUT DABEI',
      labelEn: 'DOING WELL',
      badgeClass: 'border-cyan-400/50 bg-cyan-400/10 text-cyan-400',
      barColor: '#22d3ee',
    };
  }
  if ((scope === 'week' && score <= 9) || (scope === 'year' && score <= 30)) {
    return {
      emoji: '😐',
      labelDe: 'AUFPASSEN',
      labelEn: 'WATCH OUT',
      badgeClass: 'border-amber-400/50 bg-amber-400/10 text-amber-400',
      barColor: '#fbbf24',
    };
  }
  if ((scope === 'week' && score <= 16) || (scope === 'year' && score <= 60)) {
    return {
      emoji: '😬',
      labelDe: 'OFT ZU SPÄT',
      labelEn: 'OFTEN LATE',
      badgeClass: 'border-orange-400/50 bg-orange-400/10 text-orange-400',
      barColor: '#fb923c',
    };
  }
  return {
    emoji: '😡',
    labelDe: 'ALARMSTUFE',
    labelEn: 'RED ALERT',
    badgeClass: 'border-rose-500/60 bg-rose-500/10 text-rose-400',
    barColor: '#f43f5e',
  };
}

export function SchoolRankingCard({
  sources,
  webUntisData,
  weekStartKey,
  weekEndKey,
  kwNumber,
  todayKey,
  selectedSourceId,
  onSelectSource,
  onOpenClassbook,
  onClose,
}: SchoolRankingCardProps) {
  const { lang } = useI18n();
  const [scope, setScope] = useState<'year' | 'week'>('year');
  const [collapsed, setCollapsed] = useState(false);

  const untisSources = useMemo(
    () => sources.filter((s) => s.type === 'webuntis' && s.enabled),
    [sources]
  );

  const rows = useMemo<KidRankingRow[]>(() => {
    const byId = new Map(webUntisData.map((d) => [d.sourceId, d]));

    const computed = untisSources.map((src) => {
      const data = byId.get(src.id);
      const allAbs = data?.absences ?? [];
      const allCb = data?.classbookEntries ?? [];

      const abs =
        scope === 'week'
          ? allAbs.filter((a) => a.startDate <= weekEndKey && a.endDate >= weekStartKey)
          : allAbs;
      const cb =
        scope === 'week'
          ? allCb.filter((c) => c.date >= weekStartKey && c.date <= weekEndKey)
          : allCb;

      const lateItems = abs.filter((a) => a.isLate);
      const lateCount = lateItems.length;
      const lateMinutes = lateItems.reduce(
        (sum, a) => sum + calcLateMinutes(a.startTime, a.endTime),
        0
      );
      const absenceCount = abs.filter((a) => !a.isLate).length;
      const unexcusedCount = abs.filter((a) => a.isExcused === false).length;
      const classbookCount = cb.length;

      const allLateDates = allAbs
        .filter((a) => a.isLate && a.startDate <= todayKey)
        .map((a) => a.startDate)
        .sort();
      const lastLate = allLateDates[allLateDates.length - 1];
      const punctualStreakDays = lastLate ? daysBetween(lastLate, todayKey) : null;

      const penaltyScore = lateCount * 100 + unexcusedCount * 15 + classbookCount * 4;
      const mood = rateKid(lateCount, unexcusedCount, classbookCount, scope);
      const cleanName = src.name.replace(/^webuntis\s+/i, '').trim() || src.name;

      return {
        sourceId: src.id,
        name: cleanName,
        color: src.color,
        lateCount,
        lateMinutes,
        absenceCount,
        unexcusedCount,
        classbookCount,
        penaltyScore,
        punctualStreakDays,
        mood,
      };
    });

    return computed.sort((a, b) => {
      if (a.penaltyScore !== b.penaltyScore) return a.penaltyScore - b.penaltyScore;
      return a.name.localeCompare(b.name);
    });
  }, [untisSources, webUntisData, scope, weekStartKey, weekEndKey, todayKey]);

  if (rows.length === 0) return null;

  const maxLate = Math.max(1, ...rows.map((r) => r.lateCount));
  const totalLate = rows.reduce((s, r) => s + r.lateCount, 0);
  const totalClassbook = rows.reduce((s, r) => s + r.classbookCount, 0);

  return (
    <section className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 shadow-none">
      {/* Header strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-3">
        <div className="flex items-center gap-2.5">
          <Crown className="h-4 w-4 text-amber-400" />
          <h3 className="text-xs font-medium tracking-wider text-slate-200 uppercase">
            {lang === 'de' ? 'Pünktlichkeits- & Schul-Ranking' : 'Punctuality & School Ranking'}
          </h3>
          <span className="hidden font-mono text-[10px] text-slate-500 tabular-nums sm:inline">
            / {totalLate}× {lang === 'de' ? 'ZU SPÄT' : 'LATE'} · {totalClassbook} KB
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950 font-mono text-[10px] font-medium">
            <button
              type="button"
              onClick={() => setScope('week')}
              className={`rounded-l-lg px-2.5 py-1 tracking-wider uppercase transition-colors ${
                scope === 'week'
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {lang === 'de' ? `KW ${kwNumber}` : `W${kwNumber}`}
            </button>
            <button
              type="button"
              onClick={() => setScope('year')}
              className={`rounded-r-lg border-l border-slate-800 px-2.5 py-1 tracking-wider uppercase transition-colors ${
                scope === 'year'
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {lang === 'de' ? 'Schuljahr' : 'Year'}
            </button>
          </div>

          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              data-testid="absences-popover-close"
              className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-lg border border-slate-800 bg-slate-950 text-slate-400 transition-colors hover:border-slate-600 hover:text-slate-100"
              aria-label={lang === 'de' ? 'Schließen' : 'Close'}
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-800 bg-slate-950 p-1 text-slate-400 transition-colors hover:border-slate-600 hover:text-slate-100"
              aria-label={collapsed ? 'Expand ranking' : 'Collapse ranking'}
            >
              {collapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
            </button>
          )}
        </div>
      </div>

      {/* Hairline Ranking Matrix */}
      {!collapsed && (
        <div
          className={`grid gap-px bg-slate-800 ${
            rows.length === 1
              ? 'grid-cols-1'
              : rows.length === 2
                ? 'grid-cols-1 md:grid-cols-2'
                : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
          }`}
        >
          {rows.map((row, idx) => {
            const rank = idx + 1;
            const isSelected = selectedSourceId === row.sourceId;
            const lateBarPct =
              row.lateCount === 0 ? 3 : Math.max(8, Math.round((row.lateCount / maxLate) * 100));

            return (
              <div
                key={row.sourceId}
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                onClick={() => onSelectSource(row.sourceId)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectSource(row.sourceId);
                  }
                }}
                className={`cursor-pointer p-4 focus-visible:-outline-offset-2 transition-colors ${
                  isSelected
                    ? 'border-t-2 border-t-amber-400 bg-slate-950'
                    : 'bg-slate-900 hover:bg-slate-950/70'
                }`}
              >
                {/* Row 1: Rank + Identity + Smiley */}
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border font-mono text-xs font-semibold tabular-nums ${
                        rank === 1
                          ? 'border-amber-500/60 bg-amber-500/10 text-amber-400'
                          : 'border-slate-700 bg-slate-950 text-slate-400'
                      }`}
                    >
                      #{String(rank).padStart(2, '0')}
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: row.color }}
                        />
                        <span className="truncate text-sm font-semibold text-slate-100">{row.name}</span>
                        {row.punctualStreakDays === null ? (
                          <span className="rounded-md border border-emerald-400/40 bg-emerald-400/10 px-1.5 py-0.5 font-mono text-[9px] font-medium text-emerald-400 uppercase">
                            0× LATE
                          </span>
                        ) : row.punctualStreakDays >= 3 ? (
                          <span className="inline-flex items-center gap-0.5 rounded-md border border-emerald-400/40 bg-emerald-400/10 px-1.5 py-0.5 font-mono text-[9px] font-medium text-emerald-400 uppercase tabular-nums">
                            <Flame className="h-2.5 w-2.5" /> {row.punctualStreakDays}D
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-1">
                        <span
                          className={`inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[9px] font-medium tracking-wider uppercase ${row.mood.badgeClass}`}
                        >
                          {lang === 'de' ? row.mood.labelDe : row.mood.labelEn}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Expressive Smiley Gauge */}
                  <div
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-950 text-2xl"
                    title={lang === 'de' ? row.mood.labelDe : row.mood.labelEn}
                  >
                    {row.mood.emoji}
                  </div>
                </div>

                {/* Row 2: Precision Tardiness Bar */}
                <div className="mt-4">
                  <div className="mb-1.5 flex items-center justify-between text-[11px]">
                    <span className="inline-flex items-center gap-1.5 font-medium tracking-wider text-slate-400 uppercase">
                      <Clock className="h-3 w-3 text-slate-500" />
                      {lang === 'de' ? 'Verspätungen' : 'Tardiness'}
                    </span>
                    <span className="font-mono text-xs font-semibold text-slate-100 tabular-nums">
                      {row.lateCount}×
                      {row.lateCount > 0 && (
                        <span className="ml-1.5 font-normal text-slate-400">
                          (~{row.lateMinutes} MIN)
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-md bg-slate-950">
                    <div
                      className="h-full transition-all duration-300"
                      style={{
                        width: `${lateBarPct}%`,
                        backgroundColor: row.mood.barColor,
                      }}
                    />
                  </div>
                </div>

                {/* Row 3: Tabular Counters + Drilldown */}
                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3 font-mono text-[11px] tabular-nums">
                  <div className="flex flex-wrap items-center gap-3 text-slate-400">
                    <span className="inline-flex items-center gap-1">
                      <UserCheck className="h-3 w-3 text-slate-500" />
                      <strong className="text-slate-100">{row.classbookCount}</strong> KB
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <ShieldAlert
                        className={`h-3 w-3 ${row.unexcusedCount > 0 ? 'text-rose-400' : 'text-emerald-400'}`}
                      />
                      <strong className={row.unexcusedCount > 0 ? 'text-rose-400' : 'text-emerald-400'}>
                        {row.unexcusedCount}
                      </strong>{' '}
                      {lang === 'de' ? 'UNENTSCH.' : 'UNEXC.'}
                    </span>
                    {row.absenceCount > 0 && (
                      <span>
                        <strong className="text-slate-200">{row.absenceCount}</strong>{' '}
                        {lang === 'de' ? 'FEHLZ.' : 'ABS.'}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenClassbook(row.sourceId);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 px-2 py-0.5 text-[10px] font-medium tracking-wider text-amber-400 uppercase transition-colors hover:border-amber-400"
                  >
                    <TrendingUp className="h-3 w-3" />
                    {lang === 'de' ? 'Details' : 'Details'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
