import type {
  FamilyProfile,
  WebUntisClassServiceItem,
  WebUntisExemptionItem,
  WebUntisHolidayItem,
  WebUntisMessageItem,
  WebUntisNewsItem,
  WebUntisSourceExtras,
} from '@shared/types';

export function getSubjectRailColor(subject?: string): string {
  const s = (subject ?? '').toLowerCase();
  if (/^ma|mathe/.test(s)) return '#38bdf8';
  if (/^de|deutsch/.test(s)) return '#818cf8';
  if (/^en|engl/.test(s)) return '#60a5fa';
  if (/^bio|^ch|^ph|^nawi|^natur|chemie|physik/.test(s)) return '#34d399';
  if (/^sp|sport|schwimm/.test(s)) return '#a3e635';
  if (/^ku|^mu|kunst|musik|darst/.test(s)) return '#f472b6';
  if (/^ge|^ek|^geo|^pw|^pol|^eth|^rel|gesch|erdk|ethik/.test(s)) return '#2dd4bf';
  if (/^inf|^it|^wat|technik|werk/.test(s)) return '#a78bfa';
  if (/^fr|^es|^la|franz|span|latein/.test(s)) return '#fb923c';
  return '#64748b';
}

export function findProfileForUntisSource(
  sourceId: string,
  profiles: FamilyProfile[]
): FamilyProfile | null {
  return (
    profiles.find(
      (p) => p.role === 'member' && (p.assignedTimetableIds ?? []).includes(sourceId)
    ) ??
    profiles.find((p) => (p.assignedTimetableIds ?? []).includes(sourceId)) ??
    null
  );
}

export interface HolidayCountdownInfo {
  holiday: WebUntisHolidayItem;
  isActiveNow: boolean;
  daysUntil: number;
}

function daysBetween(dateStrA: string, dateStrB: string): number {
  const [ya, ma, da] = dateStrA.split('-').map(Number);
  const [yb, mb, db] = dateStrB.split('-').map(Number);
  const a = Date.UTC(ya, (ma || 1) - 1, da || 1);
  const b = Date.UTC(yb, (mb || 1) - 1, db || 1);
  return Math.round((b - a) / 86400000);
}

/** Deduplicate holidays across multiple child sources and compute active/next holiday countdown. */
export function extractHolidayInfo(
  extras: WebUntisSourceExtras[],
  todayKey: string
): { allHolidays: WebUntisHolidayItem[]; nextHoliday: HolidayCountdownInfo | null } {
  const seen = new Map<string, WebUntisHolidayItem>();
  for (const x of extras) {
    for (const h of x.holidays ?? []) {
      const key = `${h.startDate}_${h.endDate}_${h.name}`;
      if (!seen.has(key)) seen.set(key, h);
    }
  }
  const allHolidays = Array.from(seen.values()).sort((a, b) => a.startDate.localeCompare(b.startDate));

  // Prefer currently running holiday
  const active = allHolidays.find((h) => h.startDate <= todayKey && h.endDate >= todayKey);
  if (active) {
    return {
      allHolidays,
      nextHoliday: { holiday: active, isActiveNow: true, daysUntil: 0 },
    };
  }

  // Otherwise next upcoming holiday
  const upcoming = allHolidays.find((h) => h.startDate > todayKey);
  if (upcoming) {
    return {
      allHolidays,
      nextHoliday: {
        holiday: upcoming,
        isActiveNow: false,
        daysUntil: Math.max(1, daysBetween(todayKey, upcoming.startDate)),
      },
    };
  }

  return { allHolidays, nextHoliday: null };
}

export function findHolidayForDay(holidays: WebUntisHolidayItem[], dateKey: string): WebUntisHolidayItem | undefined {
  return holidays.find((h) => h.startDate <= dateKey && h.endDate >= dateKey);
}

export function extractSchoolExtras(extras: WebUntisSourceExtras[]) {
  const sentMessages: WebUntisMessageItem[] = extras
    .flatMap((x) => x.sentMessages ?? [])
    .sort((a, b) => (b.sentDateTime ?? b.date).localeCompare(a.sentDateTime ?? a.date));

  const classServices: WebUntisClassServiceItem[] = extras
    .flatMap((x) => x.classServices ?? [])
    .sort((a, b) => {
      if (a.isOwnStudent !== b.isOwnStudent) return a.isOwnStudent ? -1 : 1;
      return b.startDate.localeCompare(a.startDate);
    });

  const exemptions: WebUntisExemptionItem[] = extras
    .flatMap((x) => x.exemptions ?? [])
    .sort((a, b) => b.startDate.localeCompare(a.startDate));

  const newsMap = new Map<string, WebUntisNewsItem>();
  let systemMessage: string | undefined;
  for (const x of extras) {
    if (x.systemMessage && !systemMessage) systemMessage = x.systemMessage;
    for (const n of x.newsOfDay ?? []) {
      const key = `${n.subject}_${n.text}`;
      if (!newsMap.has(key)) newsMap.set(key, n);
    }
  }
  const newsOfDay = Array.from(newsMap.values());

  // Class & Klassenlehrer info (cleanest when a single child is selected)
  const single = extras.length === 1 ? extras[0] : undefined;
  const className = single?.className;
  const classTeachers = single?.classTeachers ?? [];

  // Latest plan update across selected sources
  const importTimes = extras
    .map((x) => x.latestImportTime)
    .filter((v): v is string => Boolean(v))
    .sort();
  const latestImportTime = importTimes[importTimes.length - 1];

  return {
    sentMessages,
    classServices,
    exemptions,
    newsOfDay,
    systemMessage,
    className,
    classTeachers,
    latestImportTime,
  };
}
