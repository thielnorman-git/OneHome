import express from 'express';
import { canWriteCalendar } from '../../shared/calendarWrite.js';
import type { IntegrationSettings } from '../../shared/types.js';
import { syncAllCalendars } from '../calendars.js';
import { saveSettings } from '../configStore.js';
import type { AppContext } from '../context.js';
import {
  buildGoogleOAuthUrl,
  createGoogleCalendarEvent,
  deleteGoogleCalendarEvent,
  exchangeGoogleAuthCode,
  listGoogleAccountCalendars,
} from '../googleCalendar.js';
import { sanitizeProfileForClient, saveHubData } from '../hubStore.js';
import { escapeHtml, safeJsonForScript } from '../lib/html.js';
import { redactCalendarSources } from '../lib/settingsSanitize.js';
import { computeStats } from '../lib/snapshotStats.js';
import { logEvent } from '../logger.js';
import { extractRequestSession, saveProfilesStore } from '../profileStore.js';
import { buildWebUntisIcs } from '../webuntis.js';

interface Deps {
  broadcastSnapshot: () => void;
  runAutomationPass: () => Promise<void>;
  syncHomeworkTasks: () => void;
  persistRefreshedCalendarTokens: (updatedSources: IntegrationSettings['calendars']) => Promise<void>;
}

/** Calendar events and sources, sync, WebUntis export and the Google Calendar OAuth flow. */
export function createCalendarRouter(ctx: AppContext, deps: Deps) {
  const { state, sessionAuth } = ctx;
  const { broadcastSnapshot, runAutomationPass, persistRefreshedCalendarTokens, syncHomeworkTasks } = deps;
  const router = express.Router();

  /** Calendars this session may create events in (the target dropdown), with their kind. Guests get an empty list. */
  router.get('/api/calendars/writable', (req, res) => {
    const profiles = state.hub.familyProfiles ?? [];
    const session = extractRequestSession(req, profiles, sessionAuth);
    const calendars = (state.settings.calendars ?? [])
      .map((source) => ({ source, ...canWriteCalendar(source, session.profile, session.isAdmin, profiles) }))
      .filter((c) => c.allowed)
      .map(({ source, kind }) => ({ id: source.id, name: source.name, kind }));
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, calendars });
  });

  /**
   * Deletes a Google event. `:eventId` is OneHome's event ID from the snapshot; the Google ID and the series
   * ID are taken from the stored event, never from the request. `?scope=single` (default) removes this
   * occurrence only, `?scope=series` the whole series. Same write rule as creating (`canWriteCalendar`);
   * guests, kiosk and a bare display token have no profile and no admin session, so they get 403.
   */
  router.delete('/api/calendars/events/:sourceId/:eventId', async (req, res) => {
    const profiles = state.hub.familyProfiles ?? [];
    const session = extractRequestSession(req, profiles, sessionAuth);
    if (!session.isAdmin && !session.profile) {
      res.status(403).json({ ok: false, code: 'calendar_login_required', error: 'Forbidden: Zum Löschen ist eine Anmeldung nötig.' });
      return;
    }
    const scope = String(req.query.scope ?? 'single');
    if (scope !== 'single' && scope !== 'series') {
      res.status(400).json({ ok: false, error: 'scope muss single oder series sein.' });
      return;
    }
    const sourceId = req.params.sourceId;
    const eventId = req.params.eventId;
    const source = state.settings.calendars.find(
      (c) => c.id === sourceId && c.enabled && c.type === 'google_oauth' && Boolean(c.googleCalendarId?.trim())
    );
    const event = (state.snapshot.calendarEvents ?? []).find((e) => e.id === eventId && e.sourceId === sourceId);
    if (!source || !event) {
      res.status(404).json({ ok: false, error: 'Termin oder Kalender wurde nicht gefunden.' });
      return;
    }

    const write = canWriteCalendar(source, session.profile, session.isAdmin, profiles);
    if (!write.allowed) {
      res.status(403).json({
        ok: false,
        code: write.kind === 'readonly' ? 'calendar_read_only' : write.kind === 'foreign' ? 'calendar_foreign' : 'family_calendar_read_only',
        error:
          write.kind === 'readonly'
            ? 'Forbidden: Dieser Kalender ist schreibgeschützt.'
            : write.kind === 'foreign'
              ? 'Forbidden: Das ist der Kalender einer anderen Person.'
              : 'Forbidden: Im Familienkalender dürfen nur Admin oder Eltern Termine löschen.',
      });
      return;
    }

    const seriesId = event.meta?.recurringEventId;
    if (scope === 'series' && !seriesId) {
      res.status(400).json({ ok: false, code: 'not_a_series', error: 'Dieser Termin gehört zu keiner Serie.' });
      return;
    }
    const googleId = scope === 'series' ? (seriesId as string) : eventId.slice(sourceId.length + 1);
    if (!googleId) {
      res.status(400).json({ ok: false, error: 'Ungültige Termin-ID.' });
      return;
    }

    const deleted = await deleteGoogleCalendarEvent(source, googleId);
    if (deleted.updatedSourcePatch) {
      await persistRefreshedCalendarTokens([{ ...source, ...deleted.updatedSourcePatch }]);
    }
    if (!deleted.ok) {
      res.status(deleted.insufficientScope ? 403 : 502).json({
        ok: false,
        insufficientScope: deleted.insufficientScope,
        needsReconnect: deleted.needsReconnect,
        error: deleted.error || 'Termin konnte nicht gelöscht werden.',
      });
      return;
    }

    // Gone right away for everyone; the sync below only confirms it
    const removedIds = (state.snapshot.calendarEvents ?? [])
      .filter((e) =>
        scope === 'series' ? e.sourceId === sourceId && e.meta?.recurringEventId === seriesId : e.id === eventId
      )
      .map((e) => e.id);
    const removed = new Set(removedIds);
    const nextBase = {
      ...state.snapshot,
      calendarEvents: (state.snapshot.calendarEvents ?? []).filter((e) => !removed.has(e.id)),
    };
    state.snapshot = { ...nextBase, stats: computeStats(nextBase) };
    broadcastSnapshot();
    logEvent('info', 'calendars', `Deleted Google Calendar ${scope === 'series' ? 'series' : 'event'} in "${source.name}"`);
    res.json({ ok: true, scope, removedIds });

    void (async () => {
      try {
        const cal = await syncAllCalendars(state.settings.calendars);
        await persistRefreshedCalendarTokens(cal.updatedSources);
        const base = {
          ...state.snapshot,
          calendarEvents: cal.events,
          calendarSources: cal.updatedSources,
          webUntisData: cal.webUntisData,
        };
        state.snapshot = { ...base, stats: computeStats(base) };
        broadcastSnapshot();
      } catch {
        /* the next regular sync catches up */
      }
    })();
  });

  router.post('/api/calendars/events', async (req, res) => {
    const profiles = state.hub.familyProfiles ?? [];
    const session = extractRequestSession(req, profiles, sessionAuth);
    if (!session.isAdmin && !session.profile) {
      res.status(403).json({
        ok: false,
        error: 'Forbidden: Nur Admin oder Eltern dürfen Termine in Google Calendar erstellen.',
      });
      return;
    }

    const body = (req.body ?? {}) as {
      sourceId?: string;
      title?: string;
      start?: string;
      end?: string;
      allDay?: boolean;
      description?: string;
      location?: string;
    };

    const sourceId = String(body.sourceId ?? '').trim();
    const title = String(body.title ?? '').trim();
    const start = String(body.start ?? '').trim();
    const end = String(body.end ?? '').trim();

    if (!sourceId) {
      res.status(400).json({ ok: false, error: 'Bitte einen Ziel-Kalender auswählen.' });
      return;
    }
    if (!title) {
      res.status(400).json({ ok: false, error: 'Bitte einen Termin-Titel eingeben.' });
      return;
    }
    if (!start || !end) {
      res.status(400).json({ ok: false, error: 'Start- und Endzeitpunkt sind erforderlich.' });
      return;
    }

    const targetSource = state.settings.calendars.find(
      (c) => c.id === sourceId && c.enabled && c.type === 'google_oauth' && Boolean(c.googleCalendarId?.trim())
    );
    if (!targetSource) {
      res.status(404).json({
        ok: false,
        error: 'Aktive Google-OAuth-Kalenderquelle wurde nicht gefunden.',
      });
      return;
    }

    // Family calendar: admin/parent only; own calendar: its owner; foreign or read-only calendars stay locked
    const write = canWriteCalendar(targetSource, session.profile, session.isAdmin, profiles);
    if (!write.allowed) {
      res.status(403).json({
        ok: false,
        code: write.kind === 'readonly' ? 'calendar_read_only' : write.kind === 'foreign' ? 'calendar_foreign' : 'family_calendar_read_only',
        error:
          write.kind === 'readonly'
            ? 'Forbidden: Dieser Kalender ist schreibgeschützt.'
            : write.kind === 'foreign'
              ? 'Forbidden: Das ist der Kalender einer anderen Person.'
              : 'Forbidden: Im Familienkalender dürfen nur Admin oder Eltern Termine anlegen.',
      });
      return;
    }

    const created = await createGoogleCalendarEvent(targetSource, {
      title,
      start,
      end,
      allDay: Boolean(body.allDay),
      description: body.description,
      location: body.location,
    });

    if (created.updatedSourcePatch) {
      await persistRefreshedCalendarTokens([{ ...targetSource, ...created.updatedSourcePatch }]);
    }

    if (!created.ok) {
      res.status(created.insufficientScope ? 403 : 400).json({
        ok: false,
        insufficientScope: created.insufficientScope,
        needsReconnect: created.needsReconnect,
        error: created.error || 'Termin konnte nicht erstellt werden.',
      });
      return;
    }

    const cal = await syncAllCalendars(state.settings.calendars);
    await persistRefreshedCalendarTokens(cal.updatedSources);
    const nextBase = {
      ...state.snapshot,
      calendarEvents: cal.events,
      calendarSources: cal.updatedSources,
      webUntisData: cal.webUntisData,
    };
    state.snapshot = { ...nextBase, stats: computeStats(nextBase) };
    broadcastSnapshot();
    syncHomeworkTasks();

    logEvent('info', 'calendars', `Created Google Calendar event "${title}" in "${targetSource.name}"`);
    res.status(201).json({
      ok: true,
      event: created.event,
      calendarEvents: cal.events,
      calendarSources: redactCalendarSources(cal.updatedSources, false),
    });
  });

  // Direct Google / iCal Calendar Source CRUD (Admin & Parent) with profile assignment + creator stamping
  router.post('/api/calendars/sources', async (req, res) => {
    const profiles = state.hub.familyProfiles ?? [];
    const session = extractRequestSession(req, profiles, sessionAuth);
    const allowed =
      session.isAdmin ||
      Boolean(session.profile && (session.profile.role === 'admin' || session.profile.role === 'parent'));
    if (!allowed) {
      res.status(403).json({ ok: false, error: 'Forbidden: only Admin or Parent may add calendars.' });
      return;
    }

    const body = (req.body ?? {}) as {
      name?: string;
      googleCalendarId?: string;
      url?: string;
      color?: string;
      enabled?: boolean;
      visible?: boolean;
      assignProfileIds?: string[];
    };
    const name = String(body.name ?? '').trim();
    const googleCalendarId = String(body.googleCalendarId ?? '').trim();
    let url = String(body.url ?? '').trim();
    if (!name) {
      res.status(400).json({ ok: false, error: 'Calendar name is required.' });
      return;
    }
    if (!url && googleCalendarId) {
      url = `https://calendar.google.com/calendar/ical/${encodeURIComponent(googleCalendarId)}/public/basic.ics`;
    }
    if (!url && !googleCalendarId) {
      res.status(400).json({ ok: false, error: 'Google Calendar ID or .ics URL is required.' });
      return;
    }

    const id = `gcal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newSource: import('../../shared/types.js').CalendarSource = {
      id,
      name,
      type: 'google_ics',
      enabled: body.enabled !== false,
      visible: body.visible !== false,
      hidden: body.visible === false,
      color: typeof body.color === 'string' && body.color.startsWith('#') ? body.color : '#06b6d4',
      ...(googleCalendarId ? { googleCalendarId } : {}),
      ...(url ? { url } : {}),
      createdByProfileId: session.profile?.id ?? (session.isAdmin ? 'admin' : undefined),
      createdByName:
        session.profile?.displayName || session.profile?.name || (session.isAdmin ? 'Admin' : undefined),
    };

    state.settings = await saveSettings({
      ...state.settings,
      calendars: [...(state.settings.calendars ?? []), newSource],
    });

    if (Array.isArray(body.assignProfileIds) && body.assignProfileIds.length > 0) {
      const assignSet = new Set(body.assignProfileIds);
      const updatedProfiles = profiles.map((p) =>
        assignSet.has(p.id)
          ? { ...p, assignedCalendarIds: Array.from(new Set([...(p.assignedCalendarIds ?? []), id])) }
          : p
      );
      const persisted = await saveProfilesStore(updatedProfiles);
      state.hub = await saveHubData({ ...state.hub, familyProfiles: persisted });
    }

    const cal = await syncAllCalendars(state.settings.calendars);
    const nextBase = {
      ...state.snapshot,
      calendarEvents: cal.events,
      calendarSources: cal.updatedSources,
      webUntisData: cal.webUntisData,
    };
    state.snapshot = { ...nextBase, stats: computeStats(nextBase) };
    broadcastSnapshot();
    syncHomeworkTasks();

    res.status(201).json({
      ok: true,
      source: newSource,
      sources: redactCalendarSources(state.settings.calendars, session.isAdmin),
      profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
    });
  });

  router.delete('/api/calendars/sources/:id', async (req, res) => {
    const { id } = req.params;
    const profiles = state.hub.familyProfiles ?? [];
    const session = extractRequestSession(req, profiles, sessionAuth);
    const allowed =
      session.isAdmin ||
      Boolean(session.profile && (session.profile.role === 'admin' || session.profile.role === 'parent'));
    if (!allowed) {
      res.status(403).json({ ok: false, error: 'Forbidden.' });
      return;
    }

    const existingSources = state.settings.calendars ?? [];
    state.settings = await saveSettings({
      ...state.settings,
      calendars: existingSources.filter((s) => s.id !== id),
    });

    const updatedProfiles = profiles.map((p) => ({
      ...p,
      assignedCalendarIds: (p.assignedCalendarIds ?? []).filter((cid) => cid !== id),
    }));
    const persisted = await saveProfilesStore(updatedProfiles);
    state.hub = await saveHubData({ ...state.hub, familyProfiles: persisted });

    const cal = await syncAllCalendars(state.settings.calendars);
    const nextBase = {
      ...state.snapshot,
      calendarEvents: cal.events,
      calendarSources: cal.updatedSources,
      webUntisData: cal.webUntisData,
    };
    state.snapshot = { ...nextBase, stats: computeStats(nextBase) };
    broadcastSnapshot();
    syncHomeworkTasks();

    res.json({
      ok: true,
      sources: redactCalendarSources(state.settings.calendars, session.isAdmin),
      profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
    });
  });

  router.post('/api/calendars/sync', async (_req, res) => {
    const cal = await syncAllCalendars(state.settings.calendars);
    await persistRefreshedCalendarTokens(cal.updatedSources);
    const nextBase = {
      ...state.snapshot,
      calendarEvents: cal.events,
      calendarSources: cal.updatedSources,
      webUntisData: cal.webUntisData,
    };
    state.snapshot = { ...nextBase, stats: computeStats(nextBase) };
    broadcastSnapshot();
    syncHomeworkTasks();
    await runAutomationPass();
    res.json({
      ok: true,
      calendarEvents: cal.events,
      calendarSources: redactCalendarSources(cal.updatedSources, false),
      webUntisData: cal.webUntisData,
    });
  });

  router.get('/api/webuntis/:sourceId/export.ics', (req, res) => {
    const { sourceId } = req.params;
    const untisSources = state.settings.calendars.filter((s) => s.type === 'webuntis' && s.enabled);

    if (sourceId === 'all') {
      const enabledIds = new Set(untisSources.map((s) => s.id));
      const events = state.snapshot.calendarEvents.filter(
        (e) => e.sourceType === 'webuntis' && enabledIds.has(e.sourceId)
      );
      const allExtras = (state.snapshot.webUntisData ?? []).filter((x) => enabledIds.has(x.sourceId));
      const mergedExtras = {
        sourceId: 'all',
        sourceName: 'OneHome WebUntis',
        syncedAt: new Date().toISOString(),
        rangeStart: allExtras[0]?.rangeStart ?? '',
        rangeEnd: allExtras[0]?.rangeEnd ?? '',
        homeworks: allExtras.flatMap((x) => x.homeworks),
        exams: allExtras.flatMap((x) => x.exams),
        messages: allExtras.flatMap((x) => x.messages),
        absences: allExtras.flatMap((x) => x.absences),
        classbookEntries: allExtras.flatMap((x) => x.classbookEntries),
        capabilities: {
          homeworks: 'ok' as const,
          exams: 'ok' as const,
          messages: 'ok' as const,
          absences: 'ok' as const,
          classbook: 'ok' as const,
        },
      };
      const ics = buildWebUntisIcs('OneHome Stundenpläne', events, mergedExtras);
      res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
      res.setHeader('Content-Disposition', 'inline; filename="onehome-webuntis.ics"');
      res.send(ics);
      return;
    }

    const src = untisSources.find((s) => s.id === sourceId);
    if (!src) {
      res.status(404).json({ ok: false, error: 'WebUntis source not found' });
      return;
    }
    const events = state.snapshot.calendarEvents.filter((e) => e.sourceId === src.id);
    const extras = (state.snapshot.webUntisData ?? []).find((x) => x.sourceId === src.id);
    const safeName = src.name.replace(/[^a-z0-9_-]+/gi, '_').toLowerCase() || 'webuntis';
    const ics = buildWebUntisIcs(src.name, events, extras);
    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('Content-Disposition', `inline; filename="${safeName}.ics"`);
    res.send(ics);
  });

  // ── Google Calendar OAuth Setup Agent Endpoints ──────────────────────────────
  const pendingGoogleOAuth = new Map<
    string,
    { clientId: string; clientSecret?: string; redirectUri: string; createdAt: number }
  >();

  router.post('/api/google/auth-url', (req, res) => {
    const { clientId, clientSecret, redirectUri } = req.body as {
      clientId?: string;
      clientSecret?: string;
      redirectUri?: string;
    };
    if (!clientId?.trim() || !redirectUri?.trim()) {
      res.status(400).json({ ok: false, error: 'Google OAuth Client ID and Redirect URI are required.' });
      return;
    }
    const oauthState = `np_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    // Clients only see redacted secrets: on reconnect, an admin session reuses the stored one of this client ID
    let secret = clientSecret?.trim();
    if (!secret) {
      const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
      if (session.isAdmin) {
        secret =
          state.settings.calendars.find((c) => c.clientId?.trim() === clientId.trim() && c.clientSecret?.trim())
            ?.clientSecret?.trim() || undefined;
      }
    }
    pendingGoogleOAuth.set(oauthState, {
      clientId: clientId.trim(),
      clientSecret: secret,
      redirectUri: redirectUri.trim(),
      createdAt: Date.now(),
    });
    // Purge stale entries older than 15 minutes
    for (const [k, v] of pendingGoogleOAuth.entries()) {
      if (Date.now() - v.createdAt > 15 * 60 * 1000) pendingGoogleOAuth.delete(k);
    }
    const authUrl = buildGoogleOAuthUrl({
      clientId: clientId.trim(),
      redirectUri: redirectUri.trim(),
      state: oauthState,
    });
    res.json({ ok: true, authUrl, state: oauthState });
  });

  router.get('/api/google/oauth/callback', async (req, res) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const oauthState = typeof req.query.state === 'string' ? req.query.state : '';
    const errParam = typeof req.query.error === 'string' ? req.query.error : '';

    const renderPopupResult = (payload: Record<string, unknown>) => {
      const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const json = safeJsonForScript({ type: 'np-google-oauth', nonce, ...payload });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!doctype html><html><body style="background:#020617;color:#e2e8f0;font-family:sans-serif;padding:24px">
      <h3>${payload.ok ? 'Google Calendar Connected' : 'Authorization Failed'}</h3>
      <p>${payload.ok ? 'You can close this window and return to OneHome.' : escapeHtml(payload.error || 'Error')}</p>
      <script>
        (function() {
          var msg = ${json};
          try {
            localStorage.setItem('np_google_oauth_result', JSON.stringify(msg));
          } catch (e) {}
          try {
            if (window.opener) {
              window.opener.postMessage(msg, window.location.origin);
            }
          } catch (e) {}
          setTimeout(function() { window.close(); }, 900);
        })();
      </script>
    </body></html>`);
    };

    if (errParam) {
      const friendlyError =
        errParam === 'access_denied'
          ? 'Google Error 403 (access_denied): Your Google Cloud OAuth app is in "Testing" mode. Open Google Cloud Console → APIs & Services → OAuth consent screen → Audience / Test users → "+ Add users", add your Gmail address, and sign in again (or use the Secret iCal .ics tab).'
          : errParam;
      renderPopupResult({ ok: false, error: friendlyError });
      return;
    }

    const pending = pendingGoogleOAuth.get(oauthState);
    pendingGoogleOAuth.delete(oauthState);
    if (!pending || !code) {
      renderPopupResult({ ok: false, error: 'Missing or expired OAuth state/code.' });
      return;
    }

    const exchanged = await exchangeGoogleAuthCode({
      code,
      clientId: pending.clientId,
      clientSecret: pending.clientSecret,
      redirectUri: pending.redirectUri,
    });
    renderPopupResult({
      ...exchanged,
      clientId: pending.clientId,
    });
  });

  router.post('/api/google/calendars/list', async (req, res) => {
    const { accessToken } = (req.body ?? {}) as { accessToken?: string };
    const result = await listGoogleAccountCalendars(accessToken ?? '');
    res.json(result);
  });

  return router;
}
