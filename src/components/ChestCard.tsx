import type { RewardPoolItem, TreasureChestConfig } from '@shared/types';
import { ChevronRight } from 'lucide-react';
import { useI18n } from '../i18n';
import { TreasureChestSvg, type ChestArtState } from './TreasureChestSvg';

/** One purchasable chest: artwork, progress, reward pool and the open button. */
export function ChestCard({
  chest,
  points,
  pool,
  opening,
  busy,
  onOpen,
  onShowPool,
}: {
  chest: TreasureChestConfig;
  points: number;
  pool: RewardPoolItem[];
  /** Set while this chest is being opened */
  opening: { open: boolean } | null;
  /** Any chest is being opened */
  busy: boolean;
  onOpen: () => void;
  onShowPool: () => void;
}) {
  const { lang } = useI18n();
  const de = lang === 'de';
  const canAfford = points >= chest.cost;
  const pct = Math.min(100, Math.round((points / Math.max(1, chest.cost)) * 100));
  // The points are gone as soon as the server answered; the opening state wins over them
  const state: ChestArtState = opening
    ? opening.open
      ? 'open'
      : 'opening'
    : !canAfford
      ? 'locked'
      : pool.length > 0
        ? 'ready'
        : 'idle';
  const lit = canAfford || Boolean(opening);

  return (
    <div
      className={`relative flex flex-col gap-2 rounded-2xl border p-3 text-center ${
        lit ? 'border-amber-500/60 bg-amber-500/5' : 'border-slate-800 bg-slate-950/75'
      }`}
      data-testid={`chest-card-${chest.id}`}
    >
      <span className="absolute top-3 right-3 rounded-full bg-amber-500/15 px-2.5 py-1 font-mono text-xs font-bold text-amber-300 tabular-nums">
        {chest.cost} Pkt.
      </span>
      <div className="flex justify-center pt-4" data-chest-key={chest.id}>
        <TreasureChestSvg tier={chest.tier} state={state} />
      </div>
      <div>
        <div className="truncate text-base font-bold text-white">{chest.name}</div>
        <p className="line-clamp-2 min-h-[2.75em] text-[11px] leading-snug text-slate-400">{chest.description}</p>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
        <div
          className={`h-full rounded-full transition-all ${canAfford ? 'bg-emerald-400' : 'bg-cyan-400'}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      {pool.length > 0 ? (
        <button
          type="button"
          onClick={onShowPool}
          className="flex min-h-[44px] w-full items-center justify-center gap-1 rounded-lg border border-slate-800 text-xs font-semibold text-slate-300 hover:text-white"
        >
          {pool.length} {de ? 'mögliche Belohnungen' : 'possible rewards'}
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      ) : (
        <div className="flex min-h-[44px] items-center justify-center text-xs text-slate-500">
          {de ? 'Keine Belohnungen hinterlegt' : 'No rewards assigned'}
        </div>
      )}
      <button
        type="button"
        disabled={!canAfford || pool.length === 0 || busy}
        onClick={onOpen}
        className="mt-auto min-h-[48px] w-full rounded-xl bg-amber-500 px-3 text-sm font-semibold text-slate-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-400"
      >
        {opening
          ? de ? 'Wird geöffnet…' : 'Opening…'
          : canAfford
            ? de ? `Truhe öffnen (${chest.cost} Pkt.)` : `Open chest (${chest.cost} pts)`
            : de ? `Noch ${chest.cost - points} Pkt. nötig` : `${chest.cost - points} pts needed`}
      </button>
    </div>
  );
}
