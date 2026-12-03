import { useMemo, useState } from 'react';
import {
  Award,
  ChevronDown,
  ChevronUp,
  Clock,
  Crown,
  Flame,
  ShieldAlert,
  TrendingUp,
  UserCheck,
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
}

interface MoodRating {
  emoji: string;
  labelDe: string;
  labelEn: string;
  badgeClass: string;
  ringClass: string;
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
  /** Penalty points (lower is better) */
  penaltyScore: number;
  /** Consecutive days since last tardiness (or null if never late) */
  punctualStreakDays: number | null;
  mood: MoodRating;
}

function calcLateMinutes(startTime?: string, endTime?: string): number {
  if (!startTime || !endTime) return 5; // sensible fallback if WebUntis omits endTime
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
  // Weekly thresholds are tighter so every kid gets a fresh shot at 😄 each week!
  const score =
    scope === 'week'
      ? lateCount * 4 + unexcusedCount * 3 + classbookCount * 2
      : lateCount * 3 + unexcusedCount * 2 + Math.floor(classbookCount * 0.5);

  if (score === 0) {
    return {
      emoji: '😄',
      labelDe: 'Vorbildlich!',
      labelEn: 'Exemplary!',
      badgeClass: 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300',
      ringClass: 'border-emerald-500/40 bg-emerald-500/8',
      barColor: '#10b981',
    };
  }
  if ((scope === 'week' && score <= 4) || (scope === 'year' && score <= 12)) {
    return {
      emoji: '🙂',
      labelDe: 'Gut dabei',
      labelEn: 'Doing well',
      badgeClass: 'border-cyan-500/45 bg-cyan-500/15 text-cyan-200',
      ringClass: 'border-cyan-500/35 bg-cyan-500/8',
      barColor: '#06b6d4',
    };
  }
  if ((scope === 'week' && score <= 9) || (scope === 'year' && score <= 30)) {
    return {
      emoji: '😐',
      labelDe: 'Luft nach oben',
      labelEn: 'Room to improve',
      badgeClass: 'border-amber-500/50 bg-amber-500/15 text-amber-200',
      ringClass: 'border-amber-500/35 bg-amber-500/8',
      barColor: '#f59e0b',
    };
  }
  if ((scope === 'week' && score <= 16) || (scope === 'year' && score <= 60)) {
    return {
      emoji: '😬',
      labelDe: 'Oft zu spät',
      labelEn: 'Needs attention',
      badgeClass: 'border-orange-500/55 bg-orange-500/15 text-orange-200',
      ringClass: 'border-orange-500/40 bg-orange-500/10',
      barColor: '#f97316',
    };
  }
  return {
    emoji: '😡',
    labelDe: 'Alarmstufe!',
    labelEn: 'Red alert!',
    badgeClass: 'border-rose-500/60 bg-rose-500/20 text-rose-200',
    ringClass: 'border-rose-500/45 bg-rose-500/10',
    barColor: '#f43f5e',
  };
}

export function SchoolRankingCardClassic({
  sources,
  webUntisData,
  weekStartKey,
  weekEndKey,
  kwNumber,
  todayKey,
  selectedSourceId,
  onSelectSource,
  onOpenClassbook,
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

      // Streak: days since last late entry across full history
      const allLateDates = allAbs
        .filter((a) => a.isLate && a.startDate <= todayKey)
        .map((a) => a.startDate)
        .sort();
      const lastLate = allLateDates[allLateDates.length - 1];
      const punctualStreakDays = lastLate ? daysBetween(lastLate, todayKey) : null;

      // Primary sort: fewer lateCount, then fewer unexcused, then fewer classbook entries
      const penaltyScore = lateCount * 100 + unexcusedCount * 15 + classbookCount * 4;
      const mood = rateKid(lateCount, unexcusedCount, classbookCount, scope);

      // Clean display name (strip leading "WebUntis " for crisp ranking display)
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
    <div className="np-card overflow-hidden rounded-3xl border border-slate-800/90">
      {/* Header strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/70 bg-slate-900/60 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-amber-500/25 to-emerald-500/20 text-amber-300">
            <Crown className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-white">
                {lang === 'de' ? 'Pünktlichkeits- & Schul-Ranking' : 'Punctuality & School Ranking'}
              </h3>
              <span className="hidden rounded-lg bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-300 sm:inline-block">
                {totalLate}× {lang === 'de' ? 'zu spät' : 'late'} · {totalClassbook} KB
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              {lang === 'de'
                ? 'Direktvergleich: Verspätungen, unentschuldigte Fehlzeiten & Klassenbuch'
                : 'Comparison of tardiness, unexcused absences & classbook entries'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setScope('week')}
              className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                scope === 'week'
                  ? 'bg-amber-500/20 text-amber-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {lang === 'de' ? `KW ${kwNumber}` : `W${kwNumber}`}
            </button>
            <button
              type="button"
              onClick={() => setScope('year')}
              className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                scope === 'year'
                  ? 'bg-amber-500/20 text-amber-200'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {lang === 'de' ? 'Schuljahr' : 'School year'}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="rounded-xl border border-slate-800 bg-slate-950 p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            aria-label={collapsed ? 'Expand ranking' : 'Collapse ranking'}
          >
            {collapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {/* Ranking Cards */}
      {!collapsed && (
        <div
          className={`grid gap-3 p-4 ${
            rows.length === 1
              ? 'grid-cols-1'
              : rows.length === 2
                ? 'grid-cols-1 md:grid-cols-2'
                : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
          }`}
        >
          {rows.map((row, idx) => {
            const rank = idx + 1;
            const isLeader = rank === 1 && rows.length > 1;
            const isSelected = selectedSourceId === row.sourceId;
            const lateBarPct =
              row.lateCount === 0 ? 4 : Math.max(12, Math.round((row.lateCount / maxLate) * 100));

            return (
              <div
                key={row.sourceId}
                onClick={() => onSelectSource(row.sourceId)}
                className={`group relative cursor-pointer overflow-hidden rounded-2xl border p-3.5 transition hover:-translate-y-0.5 hover:shadow-lg ${
                  isSelected
                    ? 'border-amber-400/60 bg-slate-900/95 ring-1 ring-amber-400/30'
                    : `${row.mood.ringClass} hover:border-slate-600`
                }`}
              >
                {/* Top row: Rank + Name + Big Smiley */}
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    {/* Rank medal */}
                    <div
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl font-mono text-sm font-black ${
                        rank === 1
                          ? 'bg-amber-400/20 text-amber-300 ring-1 ring-amber-400/40'
                          : rank === 2
                            ? 'bg-slate-400/15 text-slate-200 ring-1 ring-slate-500/30'
                            : 'bg-orange-900/30 text-orange-300 ring-1 ring-orange-500/30'
                      }`}
                    >
                      {isLeader ? '🏆' : `#${rank}`}
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: row.color }}
                        />
                        <span className="truncate text-sm font-bold text-white">{row.name}</span>
                        {row.punctualStreakDays === null ? (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                            <Award className="h-2.5 w-2.5" /> 0× zu spät
                          </span>
                        ) : row.punctualStreakDays >= 3 ? (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                            <Flame className="h-2.5 w-2.5" /> {row.punctualStreakDays}T Serie
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5">
                        <span
                          className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-bold ${row.mood.badgeClass}`}
                        >
                          {lang === 'de' ? row.mood.labelDe : row.mood.labelEn}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Big expressive Smiley */}
                  <div
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-slate-950/70 text-3xl shadow-inner"
                    title={lang === 'de' ? row.mood.labelDe : row.mood.labelEn}
                  >
                    {row.mood.emoji}
                  </div>
                </div>

                {/* Visual Tardiness Meter */}
                <div className="mt-3">
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <span className="inline-flex items-center gap-1 font-semibold text-slate-300">
                      <Clock className="h-3 w-3 text-orange-400" />
                      {lang === 'de' ? 'Verspätungen' : 'Tardiness'}
                    </span>
                    <span className="font-mono font-bold text-white tabular-nums">
                      {row.lateCount}×
                      {row.lateCount > 0 && (
                        <span className="ml-1 font-normal text-slate-400">
                          (~{row.lateMinutes} Min)
                        </span>
                      )}
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-slate-950/80">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{
                        width: `${lateBarPct}%`,
                        backgroundColor: row.mood.barColor,
                      }}
                    />
                  </div>
                </div>

                {/* Compact Metric Pills + Quick Jump */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded-lg bg-slate-950/70 px-2 py-0.5 text-slate-300">
                      <UserCheck className="h-3 w-3 text-indigo-400" />
                      <strong className="text-white tabular-nums">{row.classbookCount}</strong> KB
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-lg bg-slate-950/70 px-2 py-0.5 text-slate-300">
                      <ShieldAlert
                        className={`h-3 w-3 ${row.unexcusedCount > 0 ? 'text-rose-400' : 'text-emerald-400'}`}
                      />
                      <strong
                        className={`tabular-nums ${row.unexcusedCount > 0 ? 'text-rose-300' : 'text-emerald-300'}`}
                      >
                        {row.unexcusedCount}
                      </strong>{' '}
                      {lang === 'de' ? 'unentsch.' : 'unexc.'}
                    </span>
                    {row.absenceCount > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-slate-950/70 px-2 py-0.5 text-slate-400">
                        <strong className="text-slate-200 tabular-nums">{row.absenceCount}</strong>{' '}
                        {lang === 'de' ? 'Fehlz.' : 'abs.'}
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenClassbook(row.sourceId);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-800/80 px-2 py-0.5 text-[10px] font-semibold text-cyan-300 transition hover:bg-cyan-500/20"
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
    </div>
  );
}
