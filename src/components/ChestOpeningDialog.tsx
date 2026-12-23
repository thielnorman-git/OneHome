import { useEffect, useRef } from 'react';
import type { RewardRarity } from '@shared/types';
import { useI18n } from '../i18n';
import type { ChestReveal } from '../useChestOpening';
import { Dialog } from './ui/Dialog';
import { TreasureChestSvg } from './TreasureChestSvg';

const RARITY_STYLES: Record<RewardRarity, { de: string; en: string; cls: string }> = {
  common: { de: 'Gewöhnlich', en: 'Common', cls: 'border-slate-600 bg-slate-800 text-slate-200' },
  rare: { de: 'Selten', en: 'Rare', cls: 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200' },
  epic: { de: 'Episch', en: 'Epic', cls: 'border-purple-500/40 bg-purple-500/15 text-purple-200' },
  legendary: { de: 'Legendär', en: 'Legendary', cls: 'border-amber-400/50 bg-amber-500/15 text-amber-200' },
};

/** Time to read what was won before the dialog closes by itself. */
export const CHEST_REVEAL_MS = 11_000;

/** The result of an opened chest. The voucher is already stored, closing loses nothing. */
export function ChestOpeningDialog({
  reveal,
  memberName,
  onClose,
}: {
  reveal: ChestReveal;
  memberName?: string;
  onClose: () => void;
}) {
  const { lang } = useI18n();
  const de = lang === 'de';
  const { chest, voucher } = reveal;
  // Stored data may carry a value this release does not know; it must not blank the whole view
  const rarity = voucher.rarity ? (RARITY_STYLES[voucher.rarity] ?? RARITY_STYLES.common) : null;

  // A ref keeps a re-render of the parent from restarting the countdown
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const timer = window.setTimeout(() => close.current(), CHEST_REVEAL_MS);
    return () => window.clearTimeout(timer);
  }, [voucher.id]);

  return (
    <Dialog
      onClose={onClose}
      ariaLabel={chest.name}
      backdropClassName="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4"
      panelClassName="flex max-h-[calc(100dvh-2rem)] w-full max-w-sm flex-col overflow-hidden rounded-2xl border border-amber-500/50 bg-slate-900 shadow-2xl"
    >
      <div className="h-[3px] w-full shrink-0 bg-slate-800">
        <div
          className="oh-chest-countdown h-full bg-amber-500"
          data-testid="chest-countdown"
          style={{ animationDuration: `${CHEST_REVEAL_MS}ms` }}
        />
      </div>
      <div className="space-y-2 overflow-x-hidden overflow-y-auto p-5 text-center">
        <div className="flex justify-center pt-2">
          <TreasureChestSvg tier={chest.tier} state="open" size="xl" testId="treasure-chest" />
        </div>
        <div className="flex flex-wrap justify-center gap-1.5">
          <span className="rounded-full border border-amber-500/50 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-bold text-amber-200 uppercase">
            {chest.name}
          </span>
          {rarity && (
            <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase ${rarity.cls}`}>
              {de ? rarity.de : rarity.en}
            </span>
          )}
        </div>
        <h3 className="text-xl leading-snug font-bold text-white">
          <span aria-hidden="true">{voucher.icon || '🎉'} </span>
          {voucher.title}
        </h3>
        {voucher.description && <p className="text-xs text-slate-300">{voucher.description}</p>}
        <p className="text-[11px] text-slate-400">
          {new Date(voucher.wonAt).toLocaleDateString(de ? 'de-DE' : 'en-US', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
          })}
          {memberName ? ` · ${memberName}` : ''}
        </p>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[48px] w-full rounded-xl bg-amber-500 px-3 text-sm font-semibold text-slate-950 hover:bg-amber-400"
        >
          {de ? 'Ins Inventar legen & weiter' : 'Put into inventory & continue'}
        </button>
      </div>
    </Dialog>
  );
}
