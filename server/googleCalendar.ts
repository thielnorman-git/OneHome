import type {
  CalendarEvent,
  CalendarSource,
  DiscoveredGoogleCalendar,
} from '../shared/types.js';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
/** `ONEHOME_GOOGLE_CALENDAR_API_BASE` only redirects to a local mock in tests/test instances. */
const GOOGLE_CAL_API = process.env.ONEHOME_GOOGLE_CALENDAR_API_BASE?.trim().replace(/\/+$/, '') || 'https://www.googleapis.com/calendar/v3';
const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar';

export function buildGoogleOAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set('client_id', params.clientId.trim());
  url.searchParams.set('redirect_uri', params.redirectUri.trim());
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', CALENDAR_SCOPE);
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('include_granted_scopes', 'true');
  url.searchParams.set('state', params.state);
  return url.toString();
}

export async function exchangeGoogleAuthCode(params: {
  code: string;
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
}): Promise<{
  ok: boolean;
  accessToken?: string;
  refreshToken?: string;
  tokenExpiry?: number;
  error?: string;
}> {
  try {
    const body = new URLSearchParams({
      code: params.code,
      client_id: params.clientId.trim(),
      redirect_uri: params.redirectUri.trim(),
      grant_type: 'authorization_code',
    });
    if (params.clientSecret?.trim()) {
      body.set('client_secret', params.clientSecret.trim());
    }

    const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const json = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };

    if (!res.ok || !json.access_token) {
      return {
        ok: false,
        error: json.error_description || json.error || `OAuth token exchange HTTP ${res.status}`,
      };
    }

    return {
      ok: true,
      accessToken: json.access_token,
      refreshToken: json.refresh_token,
      tokenExpiry: json.expires_in ? Date.now() + json.expires_in * 1000 : undefined,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Token exchange failed' };
  }
}

export async function refreshGoogleAccessToken(params: {
  refreshToken: string;
  clientId: string;
  clientSecret?: string;
}): Promise<{ accessToken?: string; tokenExpiry?: number; error?: string }> {
  try {
    const body = new URLSearchParams({
      refresh_token: params.refreshToken,
      client_id: params.clientId.trim(),
      grant_type: 'refresh_token',
    });
    if (params.clientSecret?.trim()) {
      body.set('client_secret', params.clientSecret.trim());
    }

    const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const json = (await res.json()) as {
      access_token?: string;
      expires_in?: number;
      error_description?: string;
      error?: string;
    };

    if (!res.ok || !json.access_token) {
      return { error: json.error_description || json.error || `Token refresh HTTP ${res.status}` };
    }

    return {
      accessToken: json.access_token,
      tokenExpiry: json.expires_in ? Date.now() + json.expires_in * 1000 : undefined,
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Token refresh failed' };
  }
}

export async function listGoogleAccountCalendars(
  accessToken: string
): Promise<{ calendars: DiscoveredGoogleCalendar[]; error?: string }> {
  const token = accessToken.trim();
  if (!token) {
    return { calendars: [], error: 'Google OAuth Access Token is required to list calendars.' };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(`${GOOGLE_CAL_API}/users/me/calendarList?minAccessRole=reader`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    clearTimeout(timer);

    const json = (await res.json()) as {
      items?: Array<{
        id: string;
        summary?: string;
        summaryOverride?: string;
        description?: string;
        backgroundColor?: string;
        primary?: boolean;
        accessRole?: string;
      }>;
      error?: { message?: string };
    };

    if (!res.ok) {
      return {
        calendars: [],
        error: json.error?.message || `Google Calendar API returned HTTP ${res.status}`,
      };
    }

    const calendars: DiscoveredGoogleCalendar[] = (json.items ?? []).map((item) => ({
      id: item.id,
      summary: item.summaryOverride || item.summary || item.id,
      description: item.description,
      backgroundColor: item.backgroundColor || '#06b6d4',
      primary: item.primary,
      accessRole: item.accessRole,
    }));

    return { calendars };
  } catch (err) {
    return {
      calendars: [],
      error: err instanceof Error ? err.message : 'Failed to list Google Calendars',
    };
  }
}

interface GoogleEventItem {
  id: string;
  summary?: string;
  description?: string;
  location?: string;
  status?: string;
  recurringEventId?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}

export function isPublicGoogleCalendarId(calId?: string): boolean {
  if (!calId) return false;
  const lower = calId.trim().toLowerCase();
  return (
    lower.includes('#holiday@group.v.calendar.google.com') ||
    lower.endsWith('@holiday.calendar.google.com')
  );
}

export async function fetchGoogleOAuthEvents(source: CalendarSource): Promise<{
  events: CalendarEvent[];
  updatedSourcePatch?: Partial<CalendarSource>;
  error?: string;
  needsReconnect?: boolean;
}> {
  let token = source.accessToken?.trim() ?? '';
  let updatedPatch: Partial<CalendarSource> | undefined;
  let alreadyRefreshed = false;

  const tryRefreshToken = async (): Promise<{ ok: boolean; error?: string; invalidGrant?: boolean }> => {
    if (!source.refreshToken?.trim() || !source.clientId?.trim()) {
      return { ok: false, error: 'Kein Refresh-Token vorhanden.' };
    }
    alreadyRefreshed = true;
    const refreshed = await refreshGoogleAccessToken({
      refreshToken: source.refreshToken.trim(),
      clientId: source.clientId.trim(),
      clientSecret: source.clientSecret?.trim(),
    });
    if (refreshed.accessToken) {
      token = refreshed.accessToken;
      updatedPatch = {
        accessToken: refreshed.accessToken,
        tokenExpiry: refreshed.tokenExpiry,
      };
      return { ok: true };
    }
    const errText = (refreshed.error ?? '').toLowerCase();
    const invalidGrant =
      errText.includes('invalid_grant') ||
      errText.includes('expired') ||
      errText.includes('revoked') ||
      errText.includes('400') ||
      errText.includes('401');
    return { ok: false, error: refreshed.error, invalidGrant };
  };

  // Proactively refresh before expiry (90s buffer) or when accessToken is empty
  if (
    (!token || (source.tokenExpiry && source.tokenExpiry < Date.now() + 90_000)) &&
    source.refreshToken &&
    source.clientId
  ) {
    const r = await tryRefreshToken();
    if (!r.ok && !token) {
      return {
        events: [],
        needsReconnect: true,
        error: r.invalidGrant
          ? 'Google-Konto-Verbindung abgelaufen oder widerrufen — bitte in den Einstellungen „Google-Konto neu verbinden“ klicken.'
          : r.error || 'Google OAuth Token konnte nicht erneuert werden — bitte „Google-Konto neu verbinden“.',
      };
    }
  }

  if (!token) {
    return {
      events: [],
      needsReconnect: true,
      error: 'Kein gültiges Google-OAuth-Token — bitte in den Einstellungen „Google-Konto neu verbinden“ klicken.',
    };
  }

  const calId = source.googleCalendarId || 'primary';
  const timeMin = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const timeMax = new Date(Date.now() + 45 * 24 * 60 * 60 * 1000).toISOString();

  const performFetch = async (bearer: string) => {
    const url = new URL(`${GOOGLE_CAL_API}/calendars/${encodeURIComponent(calId)}/events`);
    url.searchParams.set('singleEvents', 'true');
    url.searchParams.set('orderBy', 'startTime');
    url.searchParams.set('maxResults', '250');
    url.searchParams.set('timeMin', timeMin);
    url.searchParams.set('timeMax', timeMax);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${bearer}` },
        signal: controller.signal,
      });
      const json = (await res.json()) as {
        items?: GoogleEventItem[];
        error?: { message?: string };
      };
      return { res, json };
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    let { res, json } = await performFetch(token);

    // Automatic reactive refresh + single retry on HTTP 401
    if (res.status === 401 && !alreadyRefreshed && source.refreshToken && source.clientId) {
      const r = await tryRefreshToken();
      if (r.ok) {
        ({ res, json } = await performFetch(token));
      } else {
        return {
          events: [],
          needsReconnect: true,
          error: r.invalidGrant
            ? 'Google-Konto-Verbindung abgelaufen oder widerrufen — bitte in den Einstellungen „Google-Konto neu verbinden“ klicken.'
            : r.error || 'Google-Autorisierung (HTTP 401) — bitte „Google-Konto neu verbinden“.',
        };
      }
    }

    if (!res.ok) {
      const isAuthErr = res.status === 401 || res.status === 403;
      return {
        events: [],
        updatedSourcePatch: updatedPatch,
        needsReconnect: isAuthErr,
        error: isAuthErr
          ? 'Google-Autorisierung abgelaufen (HTTP 401) — bitte in den Einstellungen „Google-Konto neu verbinden“ klicken.'
          : json.error?.message || `Google Calendar API HTTP ${res.status}`,
      };
    }

    const events: CalendarEvent[] = [];
    for (const item of json.items ?? []) {
      const startRaw = item.start?.dateTime || item.start?.date;
      const endRaw = item.end?.dateTime || item.end?.date || startRaw;
      if (!startRaw || !endRaw) continue;

      const allDay = Boolean(item.start?.date && !item.start?.dateTime);
      const startIso = allDay ? new Date(`${startRaw}T00:00:00`).toISOString() : new Date(startRaw).toISOString();
      const endIso = allDay
        ? new Date(new Date(`${endRaw}T00:00:00`).getTime() - 1000).toISOString()
        : new Date(endRaw).toISOString();
      const isCancelled = item.status === 'cancelled';

      events.push({
        id: `${source.id}-${item.id}`,
        sourceId: source.id,
        sourceName: source.name,
        sourceType: 'google_oauth',
        title: isCancelled ? `[Cancelled] ${item.summary || 'Event'}` : item.summary || '(No title)',
        start: startIso,
        end: endIso,
        allDay,
        location: item.location,
        description: item.description,
        color: isCancelled ? '#f43f5e' : source.color,
        meta:
          isCancelled || item.recurringEventId
            ? {
                ...(isCancelled ? { code: 'cancelled' as const } : {}),
                ...(item.recurringEventId ? { recurringEventId: item.recurringEventId } : {}),
              }
            : undefined,
      });
    }

    return { events, updatedSourcePatch: updatedPatch };
  } catch (err) {
    return {
      events: [],
      updatedSourcePatch: updatedPatch,
      error: err instanceof Error ? err.message : 'Google Calendar fetch error',
    };
  }
}

/**
 * Deletes one event (or, with the series' own ID, the whole series) from a Google calendar.
 * `googleEventId` is Google's ID without OneHome's `<sourceId>-` prefix. Already gone (404/410) counts as done.
 */
export async function deleteGoogleCalendarEvent(
  source: CalendarSource,
  googleEventId: string
): Promise<{
  ok: boolean;
  updatedSourcePatch?: Partial<CalendarSource>;
  insufficientScope?: boolean;
  needsReconnect?: boolean;
  error?: string;
}> {
  if (source.type !== 'google_oauth' || !source.googleCalendarId?.trim()) {
    return { ok: false, error: 'Kalender ist keine verbundene Google-OAuth-Quelle.' };
  }
  const calId = source.googleCalendarId.trim();
  let token = source.accessToken?.trim() ?? '';
  let patch: Partial<CalendarSource> | undefined;
  let refreshedOnce = false;

  const refresh = async (): Promise<{ ok: boolean; error?: string }> => {
    if (!source.refreshToken?.trim() || !source.clientId?.trim()) return { ok: false, error: 'Kein Refresh-Token vorhanden.' };
    refreshedOnce = true;
    const r = await refreshGoogleAccessToken({
      refreshToken: source.refreshToken.trim(),
      clientId: source.clientId.trim(),
      clientSecret: source.clientSecret?.trim(),
    });
    if (!r.accessToken) return { ok: false, error: r.error };
    token = r.accessToken;
    patch = { accessToken: r.accessToken, tokenExpiry: r.tokenExpiry };
    return { ok: true };
  };
  const reconnect = (error?: string) => ({
    ok: false,
    needsReconnect: true,
    error: error || 'Google-Konto-Verbindung abgelaufen — bitte unter Einstellungen → Kalender neu verbinden.',
  });

  if (!token || (source.tokenExpiry && source.tokenExpiry < Date.now() + 90_000)) {
    const r = await refresh();
    if (!r.ok && !token) return reconnect(r.error);
  }
  if (!token) return reconnect();

  const send = async (bearer: string) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(
        `${GOOGLE_CAL_API}/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(googleEventId)}`,
        { method: 'DELETE', headers: { Authorization: `Bearer ${bearer}` }, signal: controller.signal }
      );
      const text = await res.text();
      let message = '';
      try {
        message = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? '';
      } catch {
        /* 204 has no body */
      }
      return { res, message };
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    let { res, message } = await send(token);
    if (res.status === 401 && !refreshedOnce) {
      const r = await refresh();
      if (!r.ok) return reconnect(r.error);
      ({ res, message } = await send(token));
    }
    if (res.ok || res.status === 404 || res.status === 410) return { ok: true, updatedSourcePatch: patch };
    const insufficientScope = res.status === 403;
    return {
      ok: false,
      updatedSourcePatch: patch,
      insufficientScope,
      needsReconnect: res.status === 401 || insufficientScope,
      error: insufficientScope
        ? 'Dieser Google-Kalender hat keine Schreibberechtigung. Bitte unter Einstellungen → Kalender einmalig neu verbinden.'
        : message || `Google Calendar API HTTP ${res.status}`,
    };
  } catch (err) {
    return { ok: false, updatedSourcePatch: patch, error: err instanceof Error ? err.message : 'Google Calendar Fehler' };
  }
}

export interface CreateGoogleEventInput {
  title: string;
  start: string;
  end: string;
  allDay?: boolean;
  description?: string;
  location?: string;
  timeZone?: string;
}

function addOneDayToDateString(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + 1));
  return dt.toISOString().slice(0, 10);
}

export async function createGoogleCalendarEvent(
  source: CalendarSource,
  input: CreateGoogleEventInput
): Promise<{
  ok: boolean;
  event?: CalendarEvent;
  updatedSourcePatch?: Partial<CalendarSource>;
  insufficientScope?: boolean;
  needsReconnect?: boolean;
  error?: string;
}> {
  if (source.type !== 'google_oauth' || !source.googleCalendarId?.trim()) {
    return { ok: false, error: 'Zielkalender ist keine verbundene Google-OAuth-Quelle.' };
  }

  let token = source.accessToken?.trim() ?? '';
  let updatedPatch: Partial<CalendarSource> | undefined;
  let alreadyRefreshed = false;

  const tryRefreshToken = async (): Promise<{ ok: boolean; error?: string; invalidGrant?: boolean }> => {
    if (!source.refreshToken?.trim() || !source.clientId?.trim()) {
      return { ok: false, error: 'Kein Refresh-Token vorhanden.' };
    }
    alreadyRefreshed = true;
    const refreshed = await refreshGoogleAccessToken({
      refreshToken: source.refreshToken.trim(),
      clientId: source.clientId.trim(),
      clientSecret: source.clientSecret?.trim(),
    });
    if (refreshed.accessToken) {
      token = refreshed.accessToken;
      updatedPatch = {
        accessToken: refreshed.accessToken,
        tokenExpiry: refreshed.tokenExpiry,
      };
      return { ok: true };
    }
    const errText = (refreshed.error ?? '').toLowerCase();
    const invalidGrant =
      errText.includes('invalid_grant') ||
      errText.includes('expired') ||
      errText.includes('revoked') ||
      errText.includes('400') ||
      errText.includes('401');
    return { ok: false, error: refreshed.error, invalidGrant };
  };

  if (
    (!token || (source.tokenExpiry && source.tokenExpiry < Date.now() + 90_000)) &&
    source.refreshToken &&
    source.clientId
  ) {
    const r = await tryRefreshToken();
    if (!r.ok && !token) {
      return {
        ok: false,
        needsReconnect: true,
        error: r.invalidGrant
          ? 'Google-Konto-Verbindung abgelaufen oder widerrufen — bitte unter Einstellungen → Kalender neu verbinden.'
          : r.error || 'Google OAuth Token konnte nicht erneuert werden.',
      };
    }
  }

  if (!token) {
    return {
      ok: false,
      needsReconnect: true,
      error: 'Kein gültiges Google-OAuth-Token — bitte unter Einstellungen → Kalender neu verbinden.',
    };
  }

  const timeZone = input.timeZone?.trim() || 'Europe/Berlin';
  const calId = source.googleCalendarId.trim();

  let startObj: { date?: string; dateTime?: string; timeZone?: string };
  let endObj: { date?: string; dateTime?: string; timeZone?: string };

  if (input.allDay) {
    const startDate = input.start.slice(0, 10);
    const rawEndDate = (input.end || input.start).slice(0, 10);
    // Google Calendar all-day end.date is exclusive; ensure at least +1 day
    const endDate = rawEndDate <= startDate ? addOneDayToDateString(startDate) : addOneDayToDateString(rawEndDate);
    startObj = { date: startDate };
    endObj = { date: endDate };
  } else {
    const startDt = new Date(input.start);
    const endDt = new Date(input.end);
    if (Number.isNaN(startDt.getTime()) || Number.isNaN(endDt.getTime())) {
      return { ok: false, error: 'Ungültiges Start- oder Enddatum.' };
    }
    if (endDt.getTime() <= startDt.getTime()) {
      return { ok: false, error: 'Das Ende muss nach dem Start liegen.' };
    }
    startObj = { dateTime: startDt.toISOString(), timeZone };
    endObj = { dateTime: endDt.toISOString(), timeZone };
  }

  const eventBody: Record<string, unknown> = {
    summary: input.title.trim(),
    start: startObj,
    end: endObj,
  };
  if (input.description?.trim()) eventBody.description = input.description.trim();
  if (input.location?.trim()) eventBody.location = input.location.trim();

  const postEvent = async (bearer: string) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(
        `${GOOGLE_CAL_API}/calendars/${encodeURIComponent(calId)}/events`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${bearer}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(eventBody),
          signal: controller.signal,
        }
      );
      const json = (await res.json()) as GoogleEventItem & {
        error?: { code?: number; message?: string; errors?: Array<{ reason?: string }> };
      };
      return { res, json };
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    let { res, json } = await postEvent(token);

    if (res.status === 401 && !alreadyRefreshed && source.refreshToken && source.clientId) {
      const r = await tryRefreshToken();
      if (r.ok) {
        ({ res, json } = await postEvent(token));
      } else {
        return {
          ok: false,
          needsReconnect: true,
          error: r.invalidGrant
            ? 'Google-Konto-Verbindung abgelaufen oder widerrufen — bitte unter Einstellungen → Kalender neu verbinden.'
            : r.error || 'Google-Autorisierung fehlgeschlagen (HTTP 401).',
        };
      }
    }

    if (!res.ok) {
      const reasons = (json.error?.errors ?? []).map((e) => e.reason ?? '').join(' ');
      const msgLower = `${json.error?.message ?? ''} ${reasons}`.toLowerCase();
      const insufficientScope =
        res.status === 403 &&
        (msgLower.includes('insufficient') ||
          msgLower.includes('scope') ||
          msgLower.includes('forbidden') ||
          msgLower.includes('permission'));
      return {
        ok: false,
        updatedSourcePatch: updatedPatch,
        insufficientScope,
        needsReconnect: res.status === 401 || insufficientScope,
        error: insufficientScope
          ? 'Dieser Google-Kalender hat noch keine Schreibberechtigung (alter readonly-Token). Bitte den Kalender unter Einstellungen → Kalender → Google Account & Calendar Picker einmalig neu verbinden.'
          : json.error?.message || `Google Calendar API HTTP ${res.status}`,
      };
    }

    const startRaw = json.start?.dateTime || json.start?.date || input.start;
    const endRaw = json.end?.dateTime || json.end?.date || input.end;
    const allDay = Boolean(json.start?.date && !json.start?.dateTime);
    const createdEvent: CalendarEvent = {
      id: `${source.id}-${json.id || Date.now()}`,
      sourceId: source.id,
      sourceName: source.name,
      sourceType: 'google_oauth',
      title: json.summary || input.title.trim(),
      start: allDay ? new Date(`${startRaw}T00:00:00`).toISOString() : new Date(startRaw).toISOString(),
      end: allDay
        ? new Date(new Date(`${endRaw}T00:00:00`).getTime() - 1000).toISOString()
        : new Date(endRaw).toISOString(),
      allDay,
      location: json.location,
      description: json.description,
      color: source.color,
    };

    return {
      ok: true,
      event: createdEvent,
      updatedSourcePatch: updatedPatch,
    };
  } catch (err) {
    return {
      ok: false,
      updatedSourcePatch: updatedPatch,
      error: err instanceof Error ? err.message : 'Google Calendar event creation error',
    };
  }
}
