import { Delete } from 'lucide-react';

interface PinPadProps {
  value: string;
  onChange: (next: string) => void;
  /** Longest PIN the pad accepts. */
  maxLength: number;
  /** Called by the confirm key (Enter on a keyboard) once there is something to confirm. */
  onSubmit?: () => void;
  disabled?: boolean;
  lang: 'de' | 'en';
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
const KEY_CLASS =
  'flex h-[56px] min-h-[44px] items-center justify-center rounded-xl border border-slate-700 bg-slate-950 text-lg font-semibold text-slate-100 transition-colors hover:border-slate-500 active:bg-slate-800 disabled:opacity-50';

/** Touch-friendly number pad for PINs (wall display): masked dots, 56 px keys, no keyboard needed. */
export function PinPad({ value, onChange, maxLength, onSubmit, disabled, lang }: PinPadProps) {
  const add = (digit: string) => {
    if (!disabled && value.length < maxLength) onChange(value + digit);
  };
  return (
    <div data-testid="pin-pad" className="space-y-3">
      <div
        role="status"
        aria-label={lang === 'de' ? `${value.length} Ziffern eingegeben` : `${value.length} digits entered`}
        className="flex min-h-[44px] items-center justify-center gap-2"
      >
        {Array.from({ length: Math.max(4, value.length) }).map((_, i) => (
          <span
            key={i}
            className={`h-3 w-3 rounded-full border ${i < value.length ? 'border-amber-400 bg-amber-400' : 'border-slate-600 bg-transparent'}`}
          />
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2">
        {KEYS.map((k) => (
          <button key={k} type="button" disabled={disabled} onClick={() => add(k)} className={KEY_CLASS} data-testid={`pin-key-${k}`}>
            {k}
          </button>
        ))}
        <button
          type="button"
          disabled={disabled || value.length === 0}
          onClick={() => onChange(value.slice(0, -1))}
          aria-label={lang === 'de' ? 'Letzte Ziffer löschen' : 'Delete last digit'}
          className={KEY_CLASS}
          data-testid="pin-key-back"
        >
          <Delete className="h-5 w-5" aria-hidden="true" />
        </button>
        <button type="button" disabled={disabled} onClick={() => add('0')} className={KEY_CLASS} data-testid="pin-key-0">
          0
        </button>
        <button
          type="button"
          disabled={disabled || value.length === 0}
          onClick={onSubmit}
          className={`${KEY_CLASS} border-amber-500/60 text-amber-300`}
          data-testid="pin-key-ok"
        >
          OK
        </button>
      </div>
    </div>
  );
}
