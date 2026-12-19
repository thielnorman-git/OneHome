/**
 * Time zone of the household. No fixed zone anywhere in the logic: configured zone (settings) ->
 * system zone of the server (`TZ`) -> zone of the device (browser). All IANA names.
 */

export function isValidTimeZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || !zone.trim()) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone.trim() });
    return true;
  } catch {
    return false;
  }
}

/** The zone the device itself runs in. */
export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** First valid zone of the list, else the device zone. */
export function resolveTimeZone(...candidates: Array<string | undefined | null>): string {
  for (const zone of candidates) if (isValidTimeZone(zone)) return zone.trim();
  return deviceTimeZone();
}

/** A calendar date/time without offset ("2026-12-19", "2026-12-19T00:00:00"): it names a day, not an instant. */
export const NAIVE_DATE_TIME = /^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/;

/** `YYYY-MM-DD` of an instant (or a naive date string) in the zone. */
export function dayKeyInZone(input: string | number | Date, zone: string): string {
  if (typeof input === 'string') {
    const naive = NAIVE_DATE_TIME.exec(input.trim());
    if (naive) return naive[1];
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(input));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}
/** The day before a YYYY-MM-DD key (pure calendar arithmetic, no zone involved). */
export function previousDayKey(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

/** Suggestions for input fields (empty where the runtime cannot list zones). */
export function listTimeZones(): string[] {
  try {
    return (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  } catch {
    return [];
  }
}
