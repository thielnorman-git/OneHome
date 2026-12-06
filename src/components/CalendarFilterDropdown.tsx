import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { CalendarSource } from '@shared/types';
import { useI18n } from '../i18n';
import { useUiStyle } from '../uiStyle';

interface CalendarFilterDropdownProps {
  sources: CalendarSource[];
  visibleCalendarIds: string[];
  onToggleCalendar: (sourceId: string) => void;
}

export function CalendarFilterDropdown({
  sources,
  visibleCalendarIds,
  onToggleCalendar,
}: CalendarFilterDropdownProps) {
  const { lang } = useI18n();
  const uiStyle = useUiStyle();
  const isSwiss = uiStyle === 'swiss';
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (sources.length === 0) return null;

  const isSourceActive = (id: string) => {
    if (visibleCalendarIds.length === 0) return true;
    return visibleCalendarIds.includes(id);
  };

  const activeSources = sources.filter((s) => isSourceActive(s.id));
  const allSelected = activeSources.length === sources.length;

  const handleToggleAll = () => {
    if (allSelected) {
      // Deselect all except keeping toggle flow consistent: toggle every active except first or all
      // Calling onToggleCalendar for each source toggles cleanly; if all selected, leave only first or deselect rest
      for (const s of sources.slice(1)) {
        if (isSourceActive(s.id)) onToggleCalendar(s.id);
      }
    } else {
      for (const s of sources) {
        if (!isSourceActive(s.id)) onToggleCalendar(s.id);
      }
    }
  };

  const buttonLabel = allSelected
    ? lang === 'de'
      ? 'Alle Kalender'
      : 'All Calendars'
    : `${lang === 'de' ? 'Kalender' : 'Calendars'} (${activeSources.length}/${sources.length})`;

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`inline-flex min-h-[34px] items-center gap-1.5 border px-2.5 py-1 text-[11px] font-medium transition ${
          isSwiss
            ? 'rounded-[2px] border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-zinc-500'
            : 'rounded-xl border-slate-700 bg-slate-900 text-slate-200 hover:border-cyan-500/50'
        }`}
      >
        {/* Active calendar color dots (max 4 dots to stay calm & compact) */}
        <span className="flex items-center -space-x-0.5">
          {activeSources.slice(0, 4).map((s) => (
            <span
              key={s.id}
              className="h-2 w-2 rounded-full ring-1 ring-slate-950"
              style={{ backgroundColor: s.color }}
            />
          ))}
        </span>
        <span className="whitespace-nowrap">{buttonLabel}</span>
        <ChevronDown className={`h-3.5 w-3.5 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          role="listbox"
          aria-multiselectable="true"
          className={`absolute right-0 z-40 mt-1.5 w-64 max-w-[85vw] overflow-hidden border shadow-xl ${
            isSwiss
              ? 'rounded-[2px] border-zinc-700 bg-zinc-950 text-zinc-100'
              : 'rounded-2xl border-slate-700 bg-slate-950 text-slate-100'
          }`}
        >
          {/* Header with Select / Deselect All */}
          <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2 text-[11px]">
            <span className="font-semibold text-slate-400">
              {activeSources.length}/{sources.length} {lang === 'de' ? 'aktiv' : 'active'}
            </span>
            <button
              type="button"
              onClick={handleToggleAll}
              className="font-semibold text-cyan-400 hover:text-cyan-300"
            >
              {allSelected
                ? lang === 'de'
                  ? 'Abwählen'
                  : 'Deselect'
                : lang === 'de'
                  ? 'Alle auswählen'
                  : 'Select all'}
            </button>
          </div>

          {/* Touch-friendly 44px Checkbox Rows */}
          <div className="max-h-64 divide-y divide-slate-800/50 overflow-y-auto py-1">
            {sources.map((src) => {
              const checked = isSourceActive(src.id);
              return (
                <button
                  key={src.id}
                  type="button"
                  role="option"
                  aria-selected={checked}
                  onClick={() => onToggleCalendar(src.id)}
                  className="flex min-h-[44px] w-full items-center gap-2.5 px-3 py-2 text-left text-xs transition hover:bg-slate-900"
                >
                  <span
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                      checked
                        ? 'border-cyan-400 bg-cyan-500 text-slate-950'
                        : 'border-slate-600 bg-slate-900 text-transparent'
                    }`}
                  >
                    <Check className="h-3 w-3 stroke-[3]" />
                  </span>
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: src.color }}
                  />
                  <span className={`min-w-0 flex-1 truncate ${checked ? 'font-medium text-white' : 'text-slate-400'}`}>
                    {src.name}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
