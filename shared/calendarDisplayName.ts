/**
 * Calendar names on screen. A Google primary calendar is named after its e-mail address, which must not show on a
 * shared display. Stored names stay untouched; matching by name keeps using the raw value.
 */
import type { CalendarSource, FamilyProfile } from './types.js';

/** The name as it may be shown, or `null` when it holds an e-mail address (or is empty). */
export function calendarDisplayName(name: string | null | undefined): string | null {
  const trimmed = name?.trim();
  if (!trimmed || trimmed.includes('@')) return null;
  return trimmed;
}

/**
 * Labels for filters and pick lists, where an entry cannot be left out: the calendar name, else the one assigned
 * profile, else "Kalender <n>". Replacement labels that would read alike are numbered.
 */
export function calendarListLabels(
  sources: Pick<CalendarSource, 'id' | 'name' | 'ownerProfileId'>[],
  profiles: FamilyProfile[] = [],
  fallbackWord = 'Kalender'
): Map<string, string> {
  const labels = new Map<string, string>();
  const replaced: { id: string; base: string | null }[] = [];

  for (const source of sources) {
    const name = calendarDisplayName(source.name);
    if (name) {
      labels.set(source.id, name);
      continue;
    }
    const owner = profiles.find((p) => p.id === source.ownerProfileId);
    const holders = owner ? [owner] : profiles.filter((p) => (p.assignedCalendarIds ?? []).includes(source.id));
    replaced.push({ id: source.id, base: holders.length === 1 ? holders[0].displayName || holders[0].name : null });
  }

  const taken = new Set(labels.values());
  const wanted = new Map<string, number>();
  for (const { base } of replaced) if (base) wanted.set(base, (wanted.get(base) ?? 0) + 1);

  let unnamed = 0;
  for (const { id, base } of replaced) {
    let label = base ?? `${fallbackWord} ${(unnamed += 1)}`;
    if (base && (wanted.get(base)! > 1 || taken.has(base))) {
      let n = 1;
      while (taken.has(`${base} ${n}`)) n += 1;
      label = `${base} ${n}`;
    }
    taken.add(label);
    labels.set(id, label);
  }
  return labels;
}
