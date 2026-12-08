import type { CalendarEvent, CalendarSource, WebUntisSourceExtras } from '../shared/types.js';
import {
  fetchGoogleOAuthEvents,
  isPublicGoogleCalendarId,
  refreshGoogleAccessToken,
} from './googleCalendar.js';
import { fetchWebUntisSource } from './webuntis.js';

function unfoldIcsLines(raw: string): string[] {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const unfolded = normalized.replace(/\n[ \t]/g, '');
  return unfolded.split('\n');
}

function unescapeIcsText(value: string): string {
  return value
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

function parseIcsDate(rawVal: string): { date: Date; allDay: boolean } | null {
  const val = rawVal.trim();
  // YYYYMMDD
  if (/^\d{8}$/.test(val)) {
    const y = Number(val.slice(0, 4));
    const m = Number(val.slice(4, 6)) - 1;
    const d = Number(val.slice(6, 8));
    return { date: new Date(y, m, d, 0, 0, 0, 0), allDay: true };
  }
  // YYYYMMDDTHHMMSS(Z)
  const match = val.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/);
  if (!match) return null;
  const [, y, m, d, hh, mm, ss, z] = match;
  if (z) {
    return {
      date: new Date(Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss))),
      allDay: false,
    };
  }
  return {
    date: new Date(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss)),
    allDay: false,
  };
}

/** Parse ISO 8601 duration such as PT1H30M, P1D, PT45M into milliseconds. */
function parseIcsDurationMs(raw?: string): number | null {
  if (!raw) return null;
  const m = raw.trim().match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i);
  if (!m) return null;
  const weeks = Number(m[2] ?? 0);
  const days = Number(m[3] ?? 0);
  const hours = Number(m[4] ?? 0);
  const mins = Number(m[5] ?? 0);
  const secs = Number(m[6] ?? 0);
  const totalMs = ((((weeks * 7 + days) * 24 + hours) * 60 + mins) * 60 + secs) * 1000;
  return totalMs > 0 ? totalMs : null;
}

const ICS_DAY_MAP: Record<string, number> = {
  SU: 0,
  MO: 1,
  TU: 2,
  WE: 3,
  TH: 4,
  FR: 5,
  SA: 6,
};

/**
 * Expand an RRULE occurrence list bounded by [windowStart, windowEnd] so recurring
 * Google Calendar meetings, birthdays, and schedules appear reliably even when
 * the original DTSTART is months or years in the past.
 */
function expandRRuleOccurrences(
  startDate: Date,
  rruleRaw: string,
  exdates: Set<number>,
  windowStart: number,
  windowEnd: number
): Date[] {
  const parts = new Map<string, string>();
  for (const token of rruleRaw.split(';')) {
    const eq = token.indexOf('=');
    if (eq > 0) parts.set(token.slice(0, eq).toUpperCase(), token.slice(eq + 1).toUpperCase());
  }

  const freq = parts.get('FREQ');
  if (!freq) return [startDate];

  const interval = Math.max(1, Number(parts.get('INTERVAL') ?? 1) || 1);
  const maxCount = parts.has('COUNT') ? Math.max(1, Number(parts.get('COUNT')) || 1) : 600;
  const untilParsed = parts.has('UNTIL') ? parseIcsDate(parts.get('UNTIL')!) : null;
  const untilMs = untilParsed ? untilParsed.date.getTime() : windowEnd;
  const hardEnd = Math.min(windowEnd, untilMs);

  const byDays = (parts.get('BYDAY') ?? '')
    .split(',')
    .map((s) => s.replace(/^[+-]?\d+/, '').trim())
    .map((code) => ICS_DAY_MAP[code])
    .filter((n): n is number => typeof n === 'number');

  const out: Date[] = [];
  let cursor = new Date(startDate);
  let generated = 0;

  const pushIfValid = (d: Date) => {
    const t = d.getTime();
    if (t < startDate.getTime() || t > hardEnd) return;
    generated++;
    if (generated > maxCount) return;
    // Match EXDATE either exact timestamp or midnight day key
    const dayMidnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    if (exdates.has(t) || exdates.has(dayMidnight)) return;
    if (t >= windowStart - 24 * 3600 * 1000) {
      out.push(new Date(d));
    }
  };

  for (let safety = 0; safety < 1500; safety++) {
    if (cursor.getTime() > hardEnd || generated >= maxCount) break;

    if (freq === 'WEEKLY' && byDays.length > 0) {
      // ISO-8601 Monday-first week (Mon..Sun, WKST=MO)
      const weekBase = new Date(cursor);
      const day = weekBase.getDay(); // 0=Sun..6=Sat
      const mondayOffset = day === 0 ? -6 : 1 - day;
      weekBase.setDate(weekBase.getDate() + mondayOffset);
      const toIsoOffset = (wd: number) => (wd === 0 ? 6 : wd - 1); // 0=Mon..6=Sun
      const sortedOffsets = [...byDays].map(toIsoOffset).sort((a, b) => a - b);
      for (const offset of sortedOffsets) {
        const candidate = new Date(weekBase);
        candidate.setDate(weekBase.getDate() + offset);
        candidate.setHours(
          startDate.getHours(),
          startDate.getMinutes(),
          startDate.getSeconds(),
          0
        );
        pushIfValid(candidate);
      }
      cursor.setDate(cursor.getDate() + 7 * interval);
      continue;
    }

    pushIfValid(cursor);

    if (freq === 'DAILY') {
      cursor.setDate(cursor.getDate() + interval);
    } else if (freq === 'WEEKLY') {
      cursor.setDate(cursor.getDate() + 7 * interval);
    } else if (freq === 'MONTHLY') {
      cursor.setMonth(cursor.getMonth() + interval);
    } else if (freq === 'YEARLY') {
      cursor.setFullYear(cursor.getFullYear() + interval);
    } else {
      break;
    }
  }

  return out;
}

export function parseIcsFeed(icsText: string, source: CalendarSource): CalendarEvent[] {
  const lines = unfoldIcsLines(icsText);
  const events: CalendarEvent[] = [];
  let current: { props: Record<string, string>; exdates: Set<number> } | null = null;

  const now = Date.now();
  const windowStart = now - 7 * 24 * 60 * 60 * 1000;
  const windowEnd = now + 45 * 24 * 60 * 60 * 1000;

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      current = { props: {}, exdates: new Set() };
      continue;
    }
    if (line === 'END:VEVENT') {
      if (current && current.props['DTSTART'] && current.props['SUMMARY']) {
        const startParsed = parseIcsDate(current.props['DTSTART']);
        const endParsed = current.props['DTEND'] ? parseIcsDate(current.props['DTEND']) : null;
        if (startParsed) {
          const durationMs =
            endParsed
              ? Math.max(
                  startParsed.allDay ? 24 * 60 * 60 * 1000 : 15 * 60 * 1000,
                  endParsed.date.getTime() - startParsed.date.getTime()
                )
              : parseIcsDurationMs(current.props['DURATION']) ??
                (startParsed.allDay ? 24 * 60 * 60 * 1000 : 60 * 60 * 1000);

          const isCancelled = (current.props['STATUS'] ?? '').toUpperCase() === 'CANCELLED';
          const occurrences = current.props['RRULE']
            ? expandRRuleOccurrences(
                startParsed.date,
                current.props['RRULE'],
                current.exdates,
                windowStart,
                windowEnd
              )
            : [startParsed.date];

          for (const occStart of occurrences) {
            const occEndMs = occStart.getTime() + durationMs;
            // For all-day events, subtract 1ms from exclusive DTEND for proper day bounds
            const displayEnd = new Date(startParsed.allDay ? Math.max(occStart.getTime(), occEndMs - 1000) : occEndMs);
            if (occEndMs < windowStart || occStart.getTime() > windowEnd) continue;

            const uid = current.props['UID'] || String(events.length);
            events.push({
              id: `${source.id}-${uid}-${occStart.getTime()}`,
              sourceId: source.id,
              sourceName: source.name,
              sourceType: source.type,
              title: isCancelled
                ? `[Cancelled] ${unescapeIcsText(current.props['SUMMARY'])}`
                : unescapeIcsText(current.props['SUMMARY']),
              start: occStart.toISOString(),
              end: displayEnd.toISOString(),
              allDay: startParsed.allDay,
              location: current.props['LOCATION']
                ? unescapeIcsText(current.props['LOCATION'])
                : undefined,
              description: current.props['DESCRIPTION']
                ? unescapeIcsText(current.props['DESCRIPTION'])
                : undefined,
              color: isCancelled ? '#f43f5e' : source.color,
              meta: isCancelled ? { code: 'cancelled' } : undefined,
            });
          }
        }
      }
      current = null;
      continue;
    }

    if (current) {
      const colonIdx = line.indexOf(':');
      if (colonIdx <= 0) continue;
      const rawKey = line.slice(0, colonIdx);
      const key = rawKey.split(';')[0].toUpperCase();
      const val = line.slice(colonIdx + 1);
      if (key === 'EXDATE') {
        for (const item of val.split(',')) {
          const parsed = parseIcsDate(item);
          if (parsed) current.exdates.add(parsed.date.getTime());
        }
      } else {
        current.props[key] = val;
      }
    }
  }

  return events.sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
}

/**
 * Normalize user-supplied ICS / Google Calendar / CalDAV URLs:
 * - Converts webcal:// and webcals:// to https://
 * - Prepends https:// when protocol is omitted
 * - Flags common mistakes such as pasting Google Calendar web/embed HTML links
 */
export function normalizeCalendarFeedUrl(raw: string): {
  url?: string;
  error?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { error: 'Calendar feed URL is required.' };
  }

  let normalized = trimmed;
  if (/^webcals?:\/\//i.test(normalized)) {
    normalized = normalized.replace(/^webcals?:\/\//i, 'https://');
  } else if (!/^https?:\/\//i.test(normalized)) {
    normalized = `https://${normalized}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return { error: 'Invalid calendar URL format.' };
  }

  // Detect Google Calendar browser/embed URLs instead of .ics feed URLs
  if (parsed.hostname.includes('calendar.google.com') && !parsed.pathname.endsWith('.ics')) {
    const srcParam = parsed.searchParams.get('src') || parsed.searchParams.get('cid');
    if (srcParam) {
      // Attempt public iCal path if user pasted embed link with email/calendar ID
      const decoded = srcParam.includes('@') ? srcParam : (() => {
        try {
          return Buffer.from(srcParam, 'base64').toString('utf8');
        } catch {
          return srcParam;
        }
      })();
      if (decoded.includes('@')) {
        return {
          url: `https://calendar.google.com/calendar/ical/${encodeURIComponent(decoded)}/public/basic.ics`,
        };
      }
    }
    return {
      error:
        'This is a Google Calendar web URL, not an iCal feed. In Google Calendar go to Settings → Integrate calendar and copy the "Secret address in iCal format" (ending in .ics).',
    };
  }

  return { url: parsed.toString() };
}

export async function syncAllCalendars(sources: CalendarSource[]): Promise<{
  events: CalendarEvent[];
  updatedSources: CalendarSource[];
  webUntisData: WebUntisSourceExtras[];
}> {
  const updatedSources: CalendarSource[] = [];
  const allEvents: CalendarEvent[] = [];
  const webUntisData: WebUntisSourceExtras[] = [];
  const now = new Date().toISOString();

  // Deduplicate Google OAuth2 token refreshes per (clientId, refreshToken) so syncing
  // multiple calendars from the same Google account refreshes ONCE and shares the fresh token.
  const sharedOAuthRefresh = new Map<
    string,
    Promise<{ accessToken?: string; tokenExpiry?: number; error?: string }>
  >();
  const getSharedRefreshedToken = (src: CalendarSource) => {
    const rt = src.refreshToken?.trim();
    const cid = src.clientId?.trim();
    if (!rt || !cid) return null;
    const key = `${cid}:${rt}`;
    let promise = sharedOAuthRefresh.get(key);
    if (!promise) {
      promise = refreshGoogleAccessToken({
        refreshToken: rt,
        clientId: cid,
        clientSecret: src.clientSecret?.trim(),
      });
      sharedOAuthRefresh.set(key, promise);
    }
    return promise;
  };

  // Pre-refresh any expiring Google OAuth accounts once before fetching all calendars in parallel
  const refreshedTokenByKey = new Map<string, { accessToken: string; tokenExpiry?: number }>();
  const oauthSourcesNeedingRefresh = sources.filter(
    (s) =>
      s.enabled &&
      s.type === 'google_oauth' &&
      s.refreshToken?.trim() &&
      s.clientId?.trim() &&
      (!s.accessToken?.trim() || (s.tokenExpiry && s.tokenExpiry < Date.now() + 90_000))
  );
  await Promise.all(
    oauthSourcesNeedingRefresh.map(async (s) => {
      const key = `${s.clientId!.trim()}:${s.refreshToken!.trim()}`;
      const p = getSharedRefreshedToken(s);
      if (!p) return;
      const res = await p;
      if (res.accessToken) {
        refreshedTokenByKey.set(key, {
          accessToken: res.accessToken,
          tokenExpiry: res.tokenExpiry,
        });
      }
    })
  );

  await Promise.all(
    sources.map(async (rawSrc) => {
      let src = rawSrc;
      if (src.type === 'google_oauth' && src.clientId?.trim() && src.refreshToken?.trim()) {
        const key = `${src.clientId.trim()}:${src.refreshToken.trim()}`;
        const fresh = refreshedTokenByKey.get(key);
        if (fresh) {
          src = { ...src, accessToken: fresh.accessToken, tokenExpiry: fresh.tokenExpiry };
        }
      }
      if (!src.enabled) {
        updatedSources.push({ ...src, eventCount: 0 });
        return;
      }

      if (src.type === 'google_ics' || src.type === 'caldav') {
        const normalized = normalizeCalendarFeedUrl(src.url ?? '');
        if (normalized.error || !normalized.url) {
          updatedSources.push({ ...src, error: normalized.error ?? 'Missing ICS / CalDAV URL', eventCount: 0 });
          return;
        }
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 8000);
          const headers: Record<string, string> = {
            'User-Agent': 'OneHome/2.0',
            Accept: 'text/calendar, text/plain, */*',
          };
          if (src.username && src.password) {
            headers['Authorization'] = `Basic ${Buffer.from(`${src.username}:${src.password}`).toString('base64')}`;
          }
          const res = await fetch(normalized.url, { headers, redirect: 'follow', signal: controller.signal });
          clearTimeout(timer);
          if (!res.ok) {
            const hint =
              res.status === 404 && normalized.url.includes('calendar.google.com')
                ? ' (HTTP 404 — verify you used the full "Secret address in iCal format" or made the calendar public)'
                : res.status === 401 || res.status === 403
                  ? ' (Unauthorized — check credentials or Google Calendar Secret iCal URL)'
                  : '';
            updatedSources.push({ ...src, error: `HTTP ${res.status}${hint}`, eventCount: 0 });
            return;
          }
          const text = await res.text();
          if (!text.includes('BEGIN:VCALENDAR')) {
            const looksHtml = /<!doctype|<html/i.test(text);
            updatedSources.push({
              ...src,
              error: looksHtml
                ? 'Feed URL returned an HTML page instead of an iCal (.ics) file. For Google Calendar, copy the "Secret address in iCal format" from Calendar Settings.'
                : 'Response is not a valid iCalendar (.ics) feed (missing BEGIN:VCALENDAR).',
              eventCount: 0,
            });
            return;
          }
          const events = parseIcsFeed(text, src);
          allEvents.push(...events);
          updatedSources.push({ ...src, url: normalized.url, lastSynced: now, eventCount: events.length, error: undefined });
        } catch (err) {
          updatedSources.push({
            ...src,
            error: err instanceof Error ? err.message : 'Fetch error',
            eventCount: 0,
          });
        }
      } else if (src.type === 'google_oauth') {
        const res = await fetchGoogleOAuthEvents(src);
        if (res.error && isPublicGoogleCalendarId(src.googleCalendarId)) {
          // Automatic public ICS fallback for public Google holiday calendars (e.g. Feiertage in Deutschland)
          const publicIcsUrl = `https://calendar.google.com/calendar/ical/${encodeURIComponent(
            src.googleCalendarId!.trim()
          )}/public/basic.ics`;
          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 8000);
            const icsRes = await fetch(publicIcsUrl, {
              headers: { 'User-Agent': 'OneHome/2.0', Accept: 'text/calendar, text/plain, */*' },
              redirect: 'follow',
              signal: controller.signal,
            });
            clearTimeout(timer);
            if (icsRes.ok) {
              const icsText = await icsRes.text();
              if (icsText.includes('BEGIN:VCALENDAR')) {
                const fallbackEvents = parseIcsFeed(icsText, src);
                allEvents.push(...fallbackEvents);
                updatedSources.push({
                  ...src,
                  ...res.updatedSourcePatch,
                  lastSynced: now,
                  eventCount: fallbackEvents.length,
                  error: undefined,
                });
                return;
              }
            }
          } catch {
            // fall through to original OAuth error
          }
        }
        allEvents.push(...res.events);
        updatedSources.push({
          ...src,
          ...res.updatedSourcePatch,
          lastSynced: now,
          eventCount: res.events.length,
          error: res.error,
        });
      } else if (src.type === 'webuntis') {
        const res = await fetchWebUntisSource(src);
        allEvents.push(...res.events);
        if (res.extras) {
          webUntisData.push(res.extras);
        }
        updatedSources.push({
          ...src,
          lastSynced: now,
          eventCount: res.events.length,
          error: res.error,
        });
      } else {
        updatedSources.push(src);
      }
    })
  );

  allEvents.sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
  return { events: allEvents, updatedSources, webUntisData };
}
