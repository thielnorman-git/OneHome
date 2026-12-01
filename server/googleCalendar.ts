import type {
  CalendarEvent,
  CalendarSource,
  DiscoveredGoogleCalendar,
} from '../shared/types.js';

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GOOGLE_CAL_API = 'https://www.googleapis.com/calendar/v3';
const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';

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
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}

export async function fetchGoogleOAuthEvents(source: CalendarSource): Promise<{
  events: CalendarEvent[];
  updatedSourcePatch?: Partial<CalendarSource>;
  error?: string;
}> {
  let token = source.accessToken?.trim() ?? '';
  let updatedPatch: Partial<CalendarSource> | undefined;

  if (
    (!token || (source.tokenExpiry && source.tokenExpiry < Date.now() + 60_000)) &&
    source.refreshToken &&
    source.clientId
  ) {
    const refreshed = await refreshGoogleAccessToken({
      refreshToken: source.refreshToken,
      clientId: source.clientId,
      clientSecret: source.clientSecret,
    });
    if (refreshed.accessToken) {
      token = refreshed.accessToken;
      updatedPatch = {
        accessToken: refreshed.accessToken,
        tokenExpiry: refreshed.tokenExpiry,
      };
    } else if (!token) {
      return { events: [], error: refreshed.error || 'Could not refresh Google OAuth token' };
    }
  }

  if (!token) {
    return {
      events: [],
      error: 'Missing Google OAuth token — open Google Calendar Setup Agent to re-authorize.',
    };
  }

  const calId = source.googleCalendarId || 'primary';
  const timeMin = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const timeMax = new Date(Date.now() + 45 * 24 * 60 * 60 * 1000).toISOString();

  try {
    const url = new URL(`${GOOGLE_CAL_API}/calendars/${encodeURIComponent(calId)}/events`);
    url.searchParams.set('singleEvents', 'true');
    url.searchParams.set('orderBy', 'startTime');
    url.searchParams.set('maxResults', '250');
    url.searchParams.set('timeMin', timeMin);
    url.searchParams.set('timeMax', timeMax);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(url.toString(), {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    });
    clearTimeout(timer);

    const json = (await res.json()) as {
      items?: GoogleEventItem[];
      error?: { message?: string };
    };

    if (!res.ok) {
      return {
        events: [],
        updatedSourcePatch: updatedPatch,
        error: json.error?.message || `Google Calendar API HTTP ${res.status}`,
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
        meta: isCancelled ? { code: 'cancelled' } : undefined,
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
