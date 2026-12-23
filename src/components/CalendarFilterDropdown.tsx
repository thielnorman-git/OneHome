import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import type { CalendarSource, FamilyProfile } from '@shared/types';
import { calendarListLabels } from '@shared/calendarDisplayName';
import { useI18n } from '../i18n';
import { placePopover } from '../popoverPlacement';

interface CalendarFilterDropdownProps {
  sources: CalendarSource[];
  visibleCalendarIds: string[];
  onToggleCalendar: (sourceId: string) => void;
  /** Follow the preset radius tokens (overview); without it the fixed 2px look stays (kiosk). */
  rounded?: boolean;
  /** For the label of a calendar whose name is an e-mail address. */
  profiles?: FamilyProfile[];
  /** All calendars of the household, so that the numbering reads the same everywhere. */
  allSources?: CalendarSource[];
}

export function CalendarFilterDropdown({
  sources,
  visibleCalendarIds,
  onToggleCalendar,
  rounded = false,
  profiles,
  allSources,
}: CalendarFilterDropdownProps) {
  const { lang } = useI18n();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!trigger || !panel) return;
    const a = trigger.getBoundingClientRect();
    setPos(
      placePopover(
        { left: a.left, right: a.right, top: a.top, bottom: a.bottom },
        { width: panel.offsetWidth, height: panel.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight }
      )
    );
  }, [open, sources.length]);

  useEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onMove = (e: Event) => {
      if (e.target instanceof Node && panelRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open]);

  if (sources.length === 0) return null;

  const labels = calendarListLabels(allSources ?? sources, profiles);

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

  const dropdownPanel = (
    <div
      ref={panelRef}
      role="listbox"
      aria-multiselectable="true"
      data-testid="calendar-filter-popover"
      style={{
        left: pos?.left ?? 0,
        top: pos?.top ?? 0,
        visibility: pos ? 'visible' : 'hidden',
      }}
      className={`fixed z-[60] w-64 max-w-[85vw] overflow-hidden ${rounded ? 'rounded-xl' : 'rounded-[2px]'} border border-slate-700 bg-slate-950 text-slate-100 shadow-xl`}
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
                className={`flex h-4 w-4 shrink-0 items-center justify-center ${rounded ? 'rounded-xs' : 'rounded'} border transition ${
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
                {labels.get(src.id)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="relative inline-block">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`inline-flex min-h-[44px] items-center gap-1.5 ${rounded ? 'rounded-lg' : 'rounded-[2px]'} border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-slate-500`}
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

      {open && (typeof document !== 'undefined' ? createPortal(dropdownPanel, document.body) : dropdownPanel)}
    </div>
  );
}
