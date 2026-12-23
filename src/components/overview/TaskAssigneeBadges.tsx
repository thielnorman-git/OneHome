import type { FamilyProfile } from '@shared/types';
import { taskAssignees } from '../../overviewTasks';

interface TaskAssigneeBadgesProps {
  ids: string[];
  /** In a single profile's view only the others are named; `null` names everyone. */
  selfId: string | null;
  profiles: FamilyProfile[];
  lang: string;
}

/** Profile colour and short name per assignee; in the family view a task without one is for everyone. */
export function TaskAssigneeBadges({ ids, selfId, profiles, lang }: TaskAssigneeBadgesProps) {
  const named = taskAssignees(ids.filter((id) => id !== selfId), profiles);
  if (selfId && named.length === 0) return null;
  const shown = named.length > 0 ? named : [{ id: '', name: lang === 'de' ? 'Alle' : 'Everyone', color: '' }];
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5" data-testid="overview-task-who">
      {selfId && <span className="text-[11px] text-slate-500">{lang === 'de' ? 'mit' : 'with'}</span>}
      {shown.map((a) => (
        <span key={a.id} className="inline-flex min-w-0 items-center gap-1 text-[11px] text-slate-300">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${a.color ? '' : 'border border-slate-500'}`}
            style={a.color ? { backgroundColor: a.color } : undefined}
            aria-hidden
          />
          <span className="truncate">{a.name}</span>
        </span>
      ))}
    </span>
  );
}