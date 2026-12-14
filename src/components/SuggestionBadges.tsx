import { ChevronRight, Lightbulb } from 'lucide-react';
import { useI18n } from '../i18n';

const openText = (count: number, de: boolean) => {
  if (de) return count === 1 ? '1 Vorschlag wartet auf Freigabe' : `${count} Vorschläge warten auf Freigabe`;
  return count === 1 ? '1 suggestion awaits approval' : `${count} suggestions await approval`;
};

/** Counter on the "Pantry & Shopping" navigation entry. */
export function SuggestionCountBadge({ count, className = '' }: { count: number; className?: string }) {
  const { lang } = useI18n();
  const label = openText(count, lang === 'de');
  return (
    <span
      data-suggestion-badge
      title={label}
      className={`inline-flex min-w-[18px] items-center justify-center rounded-full bg-amber-400 px-1.5 py-0.5 font-mono text-[10px] leading-none font-bold text-zinc-950 tabular-nums ${className}`}
    >
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** Compact notice on the overview that leads to the shopping list. */
export function SuggestionNotice({ count, onOpen }: { count: number; onOpen: () => void }) {
  const { lang } = useI18n();
  return (
    <button
      type="button"
      data-suggestion-notice
      onClick={onOpen}
      className="mb-4 flex min-h-[44px] w-full items-center gap-2.5 rounded-[2px] border border-amber-400/50 bg-amber-400/10 px-3.5 py-2 text-left text-xs font-semibold text-amber-300 transition-colors hover:bg-amber-400/20"
    >
      <Lightbulb className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1">
        {lang === 'de' ? 'Einkaufsliste: ' : 'Shopping list: '}
        {openText(count, lang === 'de')}
      </span>
      <ChevronRight className="h-4 w-4 shrink-0" />
    </button>
  );
}
