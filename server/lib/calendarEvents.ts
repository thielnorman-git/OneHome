/** Creating Google Calendar events: one check chain for `POST /api/calendars/events` and the agent's confirm step. */
import { canWriteCalendar } from '../../shared/calendarWrite.js';
import type { CalendarSource, IntegrationSettings } from '../../shared/types.js';
import { syncAllCalendars } from '../calendars.js';
import type { AppContext } from '../context.js';
import { createGoogleCalendarEvent } from '../googleCalendar.js';
import { logEvent } from '../logger.js';
import type { extractRequestSession } from '../profileStore.js';
import { redactCalendarSources } from './settingsSanitize.js';
import { computeStats } from './snapshotStats.js';

export type RequestSession = ReturnType<typeof extractRequestSession>;

export interface CalendarEventInput {
  sourceId?: string;
  title?: string;
  start?: string;
  end?: string;
  allDay?: boolean;
  description?: string;
  location?: string;
}

/** HTTP-shaped result so the router can pass it straight on and other callers can map it. */
export interface CalendarCreateResult {
  status: number;
  body: Record<string, unknown>;
}

interface Deps {
  broadcastSnapshot: () => void;
  syncHomeworkTasks: () => void;
  persistRefreshedCalendarTokens: (updatedSources: IntegrationSettings['calendars']) => Promise<void>;
}

/** Why `canWriteCalendar` said no, as the 403 body the routes send. */
export function calendarWriteDenied(kind: string, verb: 'anlegen' | 'löschen' = 'anlegen'): CalendarCreateResult {
  return {
    status: 403,
    body: {
      ok: false,
      code: kind === 'readonly' ? 'calendar_read_only' : kind === 'foreign' ? 'calendar_foreign' : 'family_calendar_read_only',
      error:
        kind === 'readonly'
          ? 'Forbidden: Dieser Kalender ist schreibgeschützt.'
          : kind === 'foreign'
            ? 'Forbidden: Das ist der Kalender einer anderen Person.'
            : `Forbidden: Im Familienkalender dürfen nur Admin oder Eltern Termine ${verb}.`,
    },
  };
}

/** Google calendars this session may write to (the same list `GET /api/calendars/writable` returns). */
export function listWritableCalendars(ctx: AppContext, session: RequestSession): CalendarSource[] {
  const profiles = ctx.state.hub.familyProfiles ?? [];
  return (ctx.state.settings.calendars ?? []).filter(
    (source) =>
      source.enabled &&
      source.type === 'google_oauth' &&
      Boolean(source.googleCalendarId?.trim()) &&
      canWriteCalendar(source, session.profile, session.isAdmin, profiles).allowed
  );
}

export function createCalendarEventService(ctx: AppContext, deps: Deps) {
  const { state } = ctx;

  async function createEvent(
    session: RequestSession,
    body: CalendarEventInput,
    opts: { timeZone?: string } = {}
  ): Promise<CalendarCreateResult> {
    const profiles = state.hub.familyProfiles ?? [];
    if (!session.isAdmin && !session.profile) {
      return {
        status: 403,
        body: { ok: false, error: 'Forbidden: Nur Admin oder Eltern dürfen Termine in Google Calendar erstellen.' },
      };
    }

    const sourceId = String(body.sourceId ?? '').trim();
    const title = String(body.title ?? '').trim();
    const start = String(body.start ?? '').trim();
    const end = String(body.end ?? '').trim();

    if (!sourceId) return { status: 400, body: { ok: false, error: 'Bitte einen Ziel-Kalender auswählen.' } };
    if (!title) return { status: 400, body: { ok: false, error: 'Bitte einen Termin-Titel eingeben.' } };
    if (!start || !end) return { status: 400, body: { ok: false, error: 'Start- und Endzeitpunkt sind erforderlich.' } };

    const targetSource = state.settings.calendars.find(
      (c) => c.id === sourceId && c.enabled && c.type === 'google_oauth' && Boolean(c.googleCalendarId?.trim())
    );
    if (!targetSource) {
      return { status: 404, body: { ok: false, error: 'Aktive Google-OAuth-Kalenderquelle wurde nicht gefunden.' } };
    }

    // Family calendar: admin/parent only; own calendar: its owner; foreign or read-only calendars stay locked
    const write = canWriteCalendar(targetSource, session.profile, session.isAdmin, profiles);
    if (!write.allowed) return calendarWriteDenied(write.kind);

    const created = await createGoogleCalendarEvent(targetSource, {
      title,
      start,
      end,
      allDay: Boolean(body.allDay),
      description: body.description,
      location: body.location,
      timeZone: opts.timeZone,
    });

    if (created.updatedSourcePatch) {
      await deps.persistRefreshedCalendarTokens([{ ...targetSource, ...created.updatedSourcePatch }]);
    }

    if (!created.ok) {
      return {
        status: created.insufficientScope ? 403 : 400,
        body: {
          ok: false,
          insufficientScope: created.insufficientScope,
          needsReconnect: created.needsReconnect,
          error: created.error || 'Termin konnte nicht erstellt werden.',
        },
      };
    }

    const cal = await syncAllCalendars(state.settings.calendars);
    await deps.persistRefreshedCalendarTokens(cal.updatedSources);
    const nextBase = {
      ...state.snapshot,
      calendarEvents: cal.events,
      calendarSources: cal.updatedSources,
      webUntisData: cal.webUntisData,
    };
    state.snapshot = { ...nextBase, stats: computeStats(nextBase) };
    deps.broadcastSnapshot();
    deps.syncHomeworkTasks();

    logEvent('info', 'calendars', `Created Google Calendar event "${title}" in "${targetSource.name}"`);
    return {
      status: 201,
      body: {
        ok: true,
        event: created.event,
        calendarEvents: cal.events,
        calendarSources: redactCalendarSources(cal.updatedSources, false),
      },
    };
  }

  return { createEvent };
}
