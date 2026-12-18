import { Check, Users } from 'lucide-react';
import type { FamilyProfile, TodoAssignmentMode } from '@shared/types';
import { ProfileAvatar } from './ProfileSwitcher';

interface TaskAssigneePickerProps {
  lang: string;
  profiles: FamilyProfile[];
  value: string[];
  mode: TodoAssignmentMode;
  /** For profiles that do not manage tasks the assignment is shown, not changed. */
  readOnly?: boolean;
  onChange: (assignedUserIds: string[], mode: TodoAssignmentMode) => void;
}

const CHIP = 'inline-flex min-h-[44px] min-w-[44px] items-center gap-2 rounded-lg border px-2.5 text-[11px] font-medium';
const SELECTED = 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200';
const IDLE = 'border-slate-800 bg-slate-900 text-slate-400';
const SHORTCUT =
  'min-h-[44px] rounded-md border border-slate-800 bg-slate-900 px-2.5 text-[11px] font-medium text-slate-300 hover:border-cyan-500/40 hover:text-white';

/** Who a task belongs to: nobody in particular ("Familie") or one or several profiles. */
export function TaskAssigneePicker({ lang, profiles, value, mode, readOnly, onChange }: TaskAssigneePickerProps) {
  const de = lang === 'de';
  const family = value.length === 0;
  const kidIds = profiles.filter((p) => p.role === 'member').map((p) => p.id);
  const familyLabel = de ? 'Familie / Alle' : 'Family / All';

  const toggle = (id: string) => {
    const next = value.includes(id) ? value.filter((v) => v !== id) : [...value, id];
    // The mode only matters from two assignees on; the first time it starts with "each individually"
    onChange(next, next.length > 1 ? (value.length <= 1 ? 'individual' : mode) : 'first_wins');
  };

  return (
    <div
      data-testid="todo-assignees"
      role="group"
      aria-label={de ? 'Zuweisung' : 'Assignees'}
      className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="text-[11px] font-medium text-slate-300">{de ? 'Für wen?' : 'Who is it for?'}</span>
        {!readOnly && (
          <div className="flex flex-wrap items-center gap-1">
            {profiles.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  onChange(
                    profiles.map((p) => p.id),
                    value.length > 1 ? mode : 'individual'
                  )
                }
                className={SHORTCUT}
              >
                {de ? 'Alle Mitglieder' : 'All members'}
              </button>
            )}
            {kidIds.length > 0 && (
              <button
                type="button"
                onClick={() => onChange(kidIds, kidIds.length > 1 ? 'individual' : 'first_wins')}
                className={SHORTCUT}
              >
                {de ? 'Alle Kinder' : 'All kids'}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          disabled={readOnly}
          aria-pressed={family}
          onClick={() => onChange([], 'first_wins')}
          className={`${CHIP} ${family ? SELECTED : IDLE}`}
        >
          <Users className="h-4 w-4" aria-hidden />
          <span>{familyLabel}</span>
          {family && <Check className="h-3 w-3" aria-hidden />}
        </button>
        {profiles.map((p) => {
          const selected = value.includes(p.id);
          return (
            <button
              key={p.id}
              type="button"
              disabled={readOnly}
              aria-pressed={selected}
              onClick={() => toggle(p.id)}
              className={`${CHIP} ${selected ? SELECTED : IDLE}`}
            >
              <span className="rounded-full border-2" style={{ borderColor: p.color || '#06b6d4' }} aria-hidden>
                <ProfileAvatar profile={p} size="sm" />
              </span>
              <span>{p.displayName || p.name}</span>
              {selected && <Check className="h-3 w-3" aria-hidden />}
            </button>
          );
        })}
      </div>

      {!readOnly && value.length > 1 && (
        <div className="space-y-1.5 border-t border-slate-800/80 pt-2">
          <div className="text-[10px] font-medium text-slate-400">{de ? 'Erledigungs-Modus' : 'Completion mode'}</div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={mode === 'individual'}
              onClick={() => onChange(value, 'individual')}
              className={`min-h-[44px] rounded-lg border px-2.5 py-2 text-left ${mode === 'individual' ? SELECTED : IDLE}`}
            >
              <div className="text-[11px] font-semibold">{de ? 'Jeder einzeln' : 'Each individually'}</div>
              <div className="text-[10px] opacity-75">
                {de ? 'Eigener Status & Münzen pro Mitglied' : 'Own status & coins per member'}
              </div>
            </button>
            <button
              type="button"
              aria-pressed={mode === 'first_wins'}
              onClick={() => onChange(value, 'first_wins')}
              className={`min-h-[44px] rounded-lg border px-2.5 py-2 text-left ${
                mode === 'first_wins' ? 'border-amber-500/60 bg-amber-500/15 text-amber-200' : IDLE
              }`}
            >
              <div className="text-[11px] font-semibold">{de ? 'Wer zuerst schnappt' : 'First come'}</div>
              <div className="text-[10px] opacity-75">
                {de ? 'Einmal erledigt = für alle fertig' : 'Completed once = done for all'}
              </div>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
