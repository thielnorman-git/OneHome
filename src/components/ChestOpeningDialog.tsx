import type { MemberVoucher, RewardRarity } from '@shared/types';
import { useI18n } from '../i18n';
import { Modal } from './Modal';
import { TreasureChest } from './TreasureChest';

const RARITY_STYLES: Record<RewardRarity, { de: string; en: string; cls: string }> = {
  common: { de: 'Gewöhnlich', en: 'Common', cls: 'border-slate-600 bg-slate-800 text-slate-200' },
  rare: { de: 'Selten', en: 'Rare', cls: 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200' },
  epic: { de: 'Episch', en: 'Epic', cls: 'border-purple-500/40 bg-purple-500/15 text-purple-200' },
  legendary: { de: 'Legendär', en: 'Legendary', cls: 'border-amber-400/50 bg-amber-500/15 text-amber-200' },
};

export interface ChestReveal {
  opening: boolean;
  chestName: string;
  accentColor?: string;
  voucher?: MemberVoucher;
}

/** The chest shakes while the server draws the prize, then opens. */
export function ChestOpeningDialog({ reveal, onClose }: { reveal: ChestReveal; onClose: () => void }) {
  const { lang } = useI18n();
  const de = lang === 'de';
  const { voucher } = reveal;
  // Stored data may carry a value this release does not know; it must not blank the whole view
  const rarity = voucher?.rarity ? (RARITY_STYLES[voucher.rarity] ?? RARITY_STYLES.common) : null;

  return (
    <Modal label={reveal.chestName} className="border-amber-500/40" onClose={onClose} disableEscape={reveal.opening}>
      <div className="space-y-3 overflow-x-hidden overflow-y-auto p-5 text-center">
        <TreasureChest open={!reveal.opening} accentColor={reveal.accentColor} prize={voucher?.icon || '🎉'} />
        {reveal.opening || !voucher ? (
          <div className="space-y-1">
            <h3 className="text-lg font-bold text-white">{reveal.chestName}</h3>
            <p className="text-xs text-slate-300">{de ? 'Truhe wird geöffnet…' : 'Opening chest…'}</p>
          </div>
        ) : (
          <div className="space-y-2">
            {rarity && (
              <span className={`inline-block rounded-full border px-2.5 py-0.5 text-[10px] font-semibold uppercase ${rarity.cls}`}>
                {de ? rarity.de : rarity.en}
              </span>
            )}
            <h3 className="text-lg leading-snug font-bold text-white">{voucher.title}</h3>
            {voucher.description && <p className="text-xs text-slate-300">{voucher.description}</p>}
            <p className="text-[11px] text-emerald-300">
              {de ? 'In deinem Inventar als Gutschein gespeichert.' : 'Saved as a voucher in your inventory.'}
            </p>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] w-full rounded-xl bg-amber-500 text-sm font-semibold text-slate-950 hover:bg-amber-400"
            >
              {de ? 'Schließen' : 'Close'}
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
