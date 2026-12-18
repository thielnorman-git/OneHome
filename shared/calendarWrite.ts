import type { CalendarSource, FamilyProfile } from './types.js';

/**
 * Who may create events in which Google calendar (single source for server and UI):
 * - `family`: the shared household calendar. Only `admin` and `parent` write; `member` (children) read only.
 * - `own`: a calendar that belongs to one member profile (explicit `ownerProfileId`, or assigned to exactly that
 *   one `member` profile). Its owner may write, nobody else except an admin session.
 * - `foreign`: someone else's own calendar. Locked for everyone but the admin session.
 * - `readonly`: not writable at all (disabled, no Google Calendar ID, reader role, holiday calendars).
 */
export type CalendarWriteKind = 'family' | 'own' | 'foreign' | 'readonly';

const READ_ONLY_ROLES = new Set(['reader', 'freebusyreader']);

/** Google's holiday/birthday/week-number calendars cannot be written to, whatever the account role says. */
function looksReadOnlyByName(source: CalendarSource): boolean {
  const id = (source.googleCalendarId ?? '').toLowerCase();
  if (id.includes('#holiday@') || id.endsWith('#contacts@group.v.calendar.google.com') || id.includes('#weeknum@')) return true;
  return /\b(feiertage|holidays?)\b/i.test(source.name ?? '');
}

export function isReadOnlyCalendar(source: CalendarSource): boolean {
  if (!source.enabled || source.type !== 'google_oauth' || !source.googleCalendarId?.trim()) return true;
  if (source.accessRole && READ_ONLY_ROLES.has(source.accessRole.toLowerCase())) return true;
  return looksReadOnlyByName(source);
}

/** The member profile an own calendar belongs to, or `null` for a family calendar. */
export function calendarOwnerId(source: CalendarSource, profiles: FamilyProfile[]): string | null {
  if (source.ownerProfileId && profiles.some((p) => p.id === source.ownerProfileId)) return source.ownerProfileId;
  const holders = profiles.filter((p) => (p.assignedCalendarIds ?? []).includes(source.id));
  return holders.length === 1 && holders[0].role === 'member' ? holders[0].id : null;
}

/** Classification for one signed-in profile (`null` = nobody signed in). */
export function classifyCalendarForWrite(
  source: CalendarSource,
  profile: FamilyProfile | null,
  profiles: FamilyProfile[]
): CalendarWriteKind {
  if (isReadOnlyCalendar(source)) return 'readonly';
  const owner = calendarOwnerId(source, profiles);
  if (!owner) return 'family';
  return profile && owner === profile.id ? 'own' : 'foreign';
}

/**
 * `profile` is the session profile (a PIN-less admin/parent already counts as `member` there),
 * `isAdminSession` the device's admin session. Guests never write.
 */
export function canWriteCalendar(
  source: CalendarSource,
  profile: FamilyProfile | null,
  isAdminSession: boolean,
  profiles: FamilyProfile[]
): { allowed: boolean; kind: CalendarWriteKind } {
  const kind = classifyCalendarForWrite(source, profile, profiles);
  if (kind === 'readonly') return { allowed: false, kind };
  if (isAdminSession) return { allowed: true, kind };
  if (!profile) return { allowed: false, kind };
  if (kind === 'own') return { allowed: true, kind };
  if (kind === 'family') return { allowed: profile.role === 'admin' || profile.role === 'parent', kind };
  return { allowed: false, kind };
}
