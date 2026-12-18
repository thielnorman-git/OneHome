import type { FamilyProfile } from '../../shared/types.js';

/** The part of a profile that decides what it may do: role, rights and admin/parent overrides. */
/** JSON with sorted keys and without `undefined`, so key order and absent values never count as a change. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_k, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>)
            .filter(([, x]) => x !== undefined)
            .sort(([a], [b]) => a.localeCompare(b))
        )
      : v
  );
}

function securityPart(p: FamilyProfile) {
  return stable([p.role, p.permissions ?? {}, p.adminOverrides ?? {}, p.parentOverrides ?? {}]);
}

/** True if the two versions of one profile differ in role, rights or overrides. */
export function profileSecurityChanged(before: FamilyProfile, after: FamilyProfile): boolean {
  return securityPart(before) !== securityPart(after);
}

/**
 * True if replacing `before` by `after` adds, removes or changes the role/rights of any profile
 * (used for the whole-list write of `PUT /api/hub`).
 */
export function profileListSecurityChanged(before: FamilyProfile[], after: FamilyProfile[]): boolean {
  if (before.length !== after.length) return true;
  const byId = new Map(before.map((p) => [p.id, p]));
  return after.some((p) => {
    const prev = byId.get(p.id);
    return !prev || profileSecurityChanged(prev, p);
  });
}