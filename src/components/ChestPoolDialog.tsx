import type { RewardPoolItem, TreasureChestConfig } from '@shared/types';
import { X } from 'lucide-react';
import { useI18n } from '../i18n';
import { Dialog } from './ui/Dialog';
import { TreasureChestSvg } from './TreasureChestSvg';

/** Everything a chest can hold, from the stored reward pool. */
export function ChestPoolDialog({
  chest,
  pool,
  onClose,
}: {
  chest: TreasureChestConfig;
  pool: RewardPoolItem[];
  onClose: () => void;
}) {
  const { lang } = useI18n();
  const de = lang === 'de';
  return (
    <Dialog
      onClose={onClose}
      ariaLabel={`${chest.name}: ${de ? 'mögliche Belohnungen' : 'possible rewards'}`}
      backdropClassName="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4"
      panelClassName="flex max-h-[calc(100dvh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
    >
      <div className="flex items-center gap-3 border-b border-slate-800 p-3">
        <TreasureChestSvg tier={chest.tier} size="md" />
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-bold text-white">{chest.name}</h3>
          <p className="text-xs text-slate-400">
            {de ? 'Eine davon wird beim Öffnen zufällig gezogen.' : 'One of these is drawn at random.'}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={de ? 'Schließen' : 'Close'}
          className="flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-lg border border-slate-700 text-slate-300 hover:text-white"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <ul className="space-y-2 overflow-y-auto p-3">
        {pool.map((r) => (
          <li key={r.id} className="flex items-start gap-2.5 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5">
            <span className="text-lg leading-6" aria-hidden="true">{r.icon || '🎁'}</span>
            <div className="min-w-0 flex-1">
              <div className="text-sm text-slate-100">{r.title}</div>
              {r.description && <div className="text-[11px] text-slate-400">{r.description}</div>}
            </div>
            {typeof r.stock === 'number' && r.stock <= 0 && (
              <span className="shrink-0 rounded-md bg-slate-800 px-2 py-0.5 text-[10px] text-slate-400">
                {de ? 'vergriffen' : 'sold out'}
              </span>
            )}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}
