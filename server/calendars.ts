import type { CalendarEvent, CalendarSource } from '../shared/types.js';
import { fetchGoogleOAuthEvents } from './googleCalendar.js';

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
      // Iterate Mon..Sun (or Sun..Sat) within the cursor's week
      const weekBase = new Date(cursor);
      weekBase.setDate(weekBase.getDate() - weekBase.getDay());
      const sortedDays = [...byDays].sort((a, b) => a - b);
      for (const wd of sortedDays) {
        const candidate = new Date(weekBase);
        candidate.setDate(weekBase.getDate() + wd);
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

function formatUntisDate(d: Date): number {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return Number(`${y}${m}${day}`);
}

function untisDateTimeToIso(dateNum: number, timeNum: number): string {
  const ds = String(dateNum);
  const ts = String(timeNum).padStart(4, '0');
  const y = Number(ds.slice(0, 4));
  const m = Number(ds.slice(4, 6)) - 1;
  const d = Number(ds.slice(6, 8));
  const hh = Number(ts.slice(0, 2));
  const mm = Number(ts.slice(2, 4));
  return new Date(y, m, d, hh, mm, 0).toISOString();
}

interface UntisPeriod {
  id: number;
  date: number;
  startTime: number;
  endTime: number;
  code?: 'cancelled' | 'irregular';
  kl?: Array<{ name: string; longname?: string }>;
  te?: Array<{ name: string; longname?: string }>;
  su?: Array<{ name: string; longname?: string }>;
  ro?: Array<{ name: string; longname?: string }>;
}

async function untisRpc<T>(endpoint: string, method: string, params: Record<string, unknown>, cookie?: string): Promise<{ result?: T; cookie?: string; error?: string }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'OneHome/2.0',
  };
  if (cookie) headers['Cookie'] = cookie;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      id: `np-${Date.now()}`,
      method,
      params,
      jsonrpc: '2.0',
    }),
  });

  const setCookie = res.headers.get('set-cookie');
  const nextCookie = setCookie ? setCookie.split(';')[0] : cookie;
  const json = (await res.json()) as { result?: T; error?: { message?: string } };
  if (json.error) {
    return { error: json.error.message || 'WebUntis RPC error', cookie: nextCookie };
  }
  return { result: json.result, cookie: nextCookie };
}

/**
 * Normalise a user-supplied WebUntis server URL.
 */
function normalizeWebUntisUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

/**
 * Derive a short school identifier from a WebUntis URL hostname when the
 * user left the school field empty.
 */
function deriveSchoolId(normalizedUrl: string, explicitSchool: string): string {
  if (explicitSchool.trim()) return explicitSchool.trim();
  try {
    const hostname = new URL(normalizedUrl).hostname;
    return hostname.replace(/\.webuntis\.com$/i, '');
  } catch {
    return '';
  }
}

async function fetchWebUntisSource(source: CalendarSource): Promise<{ events: CalendarEvent[]; error?: string }> {
  if (!source.url) {
    return { events: [], error: 'WebUntis server URL is required.' };
  }

  const baseUrl = normalizeWebUntisUrl(source.url);
  const schoolId = deriveSchoolId(baseUrl, source.school ?? '');

  if (!schoolId) {
    return { events: [], error: 'WebUntis school identifier is required. Enter the short school name (e.g. "lasker-schule"), not the full domain.' };
  }

  const base = baseUrl.replace(/\/+$/, '');
  const endpoint = `${base}/WebUntis/jsonrpc.do?school=${encodeURIComponent(schoolId)}`;
  let cookie: string | undefined;

  try {
    if (!source.username || !source.password) {
      return { events: [], error: 'WebUntis username and password are required for live timetable sync.' };
    }

    const auth = await untisRpc<{
      sessionId: string;
      personType: number;
      personId: number;
      klasseId?: number;
    }>(endpoint, 'authenticate', {
      user: source.username,
      password: source.password,
      client: 'OneHome',
    });

    if (auth.error || !auth.result) {
      return { events: [], error: auth.error || 'WebUntis authentication failed' };
    }
    cookie = auth.cookie || `JSESSIONID=${auth.result.sessionId}`;

    // Determine timetable element (explicit override -> valid auth personType 1..5 -> parent/klasseId fallback)
    const validElementType = (t?: number): t is number =>
      typeof t === 'number' && Number.isInteger(t) && t >= 1 && t <= 5;

    let targetType: number | undefined;
    let targetId: number | undefined;

    if (validElementType(source.elementType) && typeof source.elementId === 'number' && source.elementId > 0) {
      targetType = source.elementType;
      targetId = source.elementId;
    } else if (validElementType(auth.result.personType) && auth.result.personId > 0) {
      targetType = auth.result.personType;
      targetId = auth.result.personId;
    } else if (typeof auth.result.klasseId === 'number' && auth.result.klasseId > 0) {
      targetType = 1;
      targetId = auth.result.klasseId;
    } else {
      // Parent / legal guardian accounts (personType 12) can query their linked children via WebUntis mobile/pageconfig API
      try {
        const cfgRes = await fetch(`${base}/WebUntis/api/rest/view/v1/mobile/data`, {
          headers: {
            Cookie: cookie,
            Accept: 'application/json',
            'User-Agent': 'OneHome/2.0',
          },
        });
        if (cfgRes.ok) {
          const cfgJson = (await cfgRes.json()) as {
            userData?: {
              elemType?: string;
              elemId?: number;
              children?: Array<{ id?: number; klasseId?: number }>;
            };
          };
          const firstChild = cfgJson.userData?.children?.[0];
          if (firstChild?.id && firstChild.id > 0) {
            targetType = 5;
            targetId = firstChild.id;
          } else if (firstChild?.klasseId && firstChild.klasseId > 0) {
            targetType = 1;
            targetId = firstChild.klasseId;
          }
        }
      } catch {
        // ignore optional mobile endpoint probe
      }

      if (!targetType && source.className?.trim()) {
        const kl = await untisRpc<Array<{ id: number; name: string; longname?: string }>>(
          endpoint,
          'getKlassen',
          {},
          cookie
        );
        const wanted = source.className.trim().toLowerCase();
        const found = (kl.result ?? []).find(
          (k) => k.name.toLowerCase() === wanted || (k.longname ?? '').toLowerCase() === wanted
        );
        if (found) {
          targetType = 1;
          targetId = found.id;
        }
      }
    }

    if (!targetType || !targetId) {
      await untisRpc(endpoint, 'logout', {}, cookie).catch(() => {});
      return {
        events: [],
        error: `WebUntis account returned personType ${auth.result.personType} (e.g. parent/guardian account). Please set Element Type (e.g. 1 = Class or 5 = Student) and Element ID (e.g. 511) in the WebUntis dialog.`,
      };
    }

    const startDate = new Date();
    const endDate = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);

    const tt = await untisRpc<UntisPeriod[]>(
      endpoint,
      'getTimetable',
      {
        options: {
          element: {
            id: targetId,
            type: targetType,
          },
          startDate: formatUntisDate(startDate),
          endDate: formatUntisDate(endDate),
          showInfo: true,
          klasseFields: ['id', 'name', 'longname'],
          roomFields: ['id', 'name', 'longname'],
          subjectFields: ['id', 'name', 'longname'],
          teacherFields: ['id', 'name', 'longname'],
        },
      },
      cookie
    );

    await untisRpc(endpoint, 'logout', {}, cookie).catch(() => {});

    if (tt.error || !tt.result) {
      return { events: [], error: tt.error || 'Could not fetch WebUntis timetable' };
    }

    const events: CalendarEvent[] = tt.result.map((p) => {
      const subject = p.su?.map((s) => s.longname || s.name).join(', ') || 'Lesson';
      const teacher = p.te?.map((t) => t.longname || t.name).join(', ');
      const room = p.ro?.map((r) => r.name).join(', ');
      const className = p.kl?.map((k) => k.name).join(', ');

      return {
        id: `${source.id}-${p.id}-${p.date}-${p.startTime}`,
        sourceId: source.id,
        sourceName: source.name,
        sourceType: 'webuntis',
        title: p.code === 'cancelled' ? `[Cancelled] ${subject}` : subject,
        start: untisDateTimeToIso(p.date, p.startTime),
        end: untisDateTimeToIso(p.date, p.endTime),
        location: room ? `Room ${room}` : undefined,
        description: [teacher ? `Teacher: ${teacher}` : '', className ? `Class: ${className}` : ''].filter(Boolean).join(' · '),
        color: p.code === 'cancelled' ? '#f43f5e' : source.color,
        meta: {
          subject,
          teacher,
          room,
          className,
          code: p.code ?? 'regular',
        },
      };
    });

    events.sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
    return { events };
  } catch (err) {
    return {
      events: [],
      error: `WebUntis sync failed: ${err instanceof Error ? err.message : 'network error'}`,
    };
  }
}

export async function syncAllCalendars(sources: CalendarSource[]): Promise<{
  events: CalendarEvent[];
  updatedSources: CalendarSource[];
}> {
  const updatedSources: CalendarSource[] = [];
  const allEvents: CalendarEvent[] = [];
  const now = new Date().toISOString();

  await Promise.all(
    sources.map(async (src) => {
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
  return { events: allEvents, updatedSources };
}
