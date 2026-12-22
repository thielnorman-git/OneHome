import { createHash } from 'node:crypto';
import express from 'express';
import {
  agentReplyTimeoutMs,
  AGENT_MAX_INPUT_CHARS,
  normalizeAgentSettings,
  sanitizeAgentHistory,
  type AgentPendingActionView,
  type AgentStatusResponse,
} from '../../shared/agent.js';
import { isRedactedOrEmptySecret, saveSettings } from '../configStore.js';
import type { AppContext } from '../context.js';
import { isAgentEnabled, isAgentHardDisabled } from '../lib/agent/flag.js';
import { isGeminiConfigured } from '../lib/agent/gemini.js';
import { isOllamaConfigured } from '../lib/agent/ollama.js';
import { createPendingActionStore } from '../lib/agent/pendingActions.js';
import { AgentAbortedError, AgentBusyError, createAgentOrchestrator } from '../lib/agent/router.js';
import { createAgentToolbox, householdZone, type AgentToolDeps } from '../lib/agent/tools.js';
import type { CalendarCreateResult, CalendarEventInput, RequestSession } from '../lib/calendarEvents.js';
import { logEvent } from '../logger.js';
import { extractRequestSession, getAdminCookieToken, getDisplayDeviceToken, getProfileSessionToken } from '../profileStore.js';

export interface AgentRouterDeps {
  performEntityActionOnSnapshot: AgentToolDeps['performEntityActionOnSnapshot'];
  scheduleHueLiveRefresh: AgentToolDeps['scheduleHueLiveRefresh'];
  activateHueScene: AgentToolDeps['activateHueScene'];
  dimHueScene: AgentToolDeps['dimHueScene'];
  /** Pushes a freshly added shopping item to Bring! (background, like the recipe route). */
  afterShoppingAdded: AgentToolDeps['afterShoppingAdded'];
  /** The same check chain as `POST /api/calendars/events` (`canWriteCalendar` inside). */
  createCalendarEvent: (
    session: RequestSession,
    input: CalendarEventInput,
    opts?: { timeZone?: string }
  ) => Promise<CalendarCreateResult>;
  requireAdminProfile: (req: express.Request, res: express.Response) => boolean;
}

/** Stable per-session key for pending actions and the one-request-per-session limit; never the raw token. */
function sessionKeyOf(req: express.Request, session: RequestSession): string {
  const h = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 24);
  if (session.isAdmin) return `a:${h(getAdminCookieToken(req))}:${session.profile?.id ?? ''}`;
  if (session.profile) return `p:${session.profile.id}:${h(getProfileSessionToken(req))}`;
  return `d:${h(getDisplayDeviceToken(req))}`;
}

/**
 * The KI agent: `GET /api/agent/status`, `POST /api/agent/toggle`, `POST /api/agent/chat`,
 * `POST /api/agent/confirm`, `GET /api/agent/pending/:id`, `POST /api/agent/test` (admin).
 *
 * Who may use it: admin session, a signed-in profile, or a paired wall display ("Familie", kiosk).
 * Guests get 403 on everything. Switched off (settings or `ONEHOME_AGENT_ENABLED=0`): `status` still
 * answers, the rest is 503 `agent_disabled`. Switching off drops running model calls and pending actions.
 * Returns `shutdown` for the settings route: it must call it whenever settings were saved.
 */
export function createAgentRouter(ctx: AppContext, deps: AgentRouterDeps) {
  const { state, sessionAuth } = ctx;
  const router = express.Router();
  const pending = createPendingActionStore();
  const orchestrator = createAgentOrchestrator({ getSettings: () => normalizeAgentSettings(state.settings.agent) });
  const enabled = () => isAgentEnabled(state.settings);

  /** Aborts running requests and forgets every pending action. Cheap and safe to call when already off. */
  function onSettingsSaved(): void {
    if (enabled()) return;
    const aborted = orchestrator.abortAll();
    const dropped = pending.clearAll();
    if (aborted > 0 || dropped > 0) {
      logEvent('info', 'agent', `Agent switched off: ${aborted} request(s) aborted, ${dropped} pending action(s) dropped`);
    }
  }

  const status = (): AgentStatusResponse => {
    const settings = normalizeAgentSettings(state.settings.agent);
    return {
      ok: true,
      enabled: enabled(),
      ollamaConfigured: isOllamaConfigured(settings),
      geminiConfigured: isGeminiConfigured(settings),
      wakeWordEnabled: enabled() && settings.wakeWordEnabled,
      wakeWordThreshold: settings.wakeWordThreshold,
      replyTimeoutMs: agentReplyTimeoutMs(
        isOllamaConfigured(settings) ? settings.ollamaTimeoutMs : 0,
        isGeminiConfigured(settings) ? settings.geminiTimeoutMs : 0
      ),
    };
  };

  /** Session check, then the on/off check. Answers itself and returns null when the request must stop. */
  function gate(req: express.Request, res: express.Response, options: { allowDisabled?: boolean } = {}) {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    if (!session.isAdmin && !session.profile && !session.familyDisplay) {
      res.status(403).json({ ok: false, code: 'agent_forbidden', error: 'Forbidden: Dafür ist eine Anmeldung nötig.' });
      return null;
    }
    if (!options.allowDisabled && !enabled()) {
      res.status(503).json({ ok: false, code: 'agent_disabled', error: 'Der Assistent ist ausgeschaltet.' });
      return null;
    }
    return { session, key: sessionKeyOf(req, session) };
  }

  router.get('/api/agent/status', (req, res) => {
    if (!gate(req, res, { allowDisabled: true })) return;
    res.setHeader('Cache-Control', 'no-store');
    res.json(status());
  });

  router.post('/api/agent/toggle', async (req, res) => {
    // Guests get 403 from the gate, everybody but the admin session from the admin guard
    if (!gate(req, res, { allowDisabled: true })) return;
    if (!deps.requireAdminProfile(req, res)) return;
    const next = (req.body as { enabled?: unknown } | undefined)?.enabled;
    if (typeof next !== 'boolean') {
      res.status(400).json({ ok: false, error: 'enabled muss true oder false sein.' });
      return;
    }
    if (next && isAgentHardDisabled()) {
      res.status(409).json({ ok: false, code: 'agent_env_disabled', error: 'Per ONEHOME_AGENT_ENABLED=0 abgeschaltet.' });
      return;
    }
    state.settings = await saveSettings({
      ...state.settings,
      agent: { ...normalizeAgentSettings(state.settings.agent), enabled: next },
    });
    onSettingsSaved();
    logEvent('info', 'agent', `Agent ${next ? 'enabled' : 'disabled'}`);
    res.json(status());
  });

  /**
   * Connection test of the admin card, with the form's (also unsaved) values. Admin session only. The stored Gemini
   * key is only used for the stored base URL, so a typed URL never receives it.
   */
  router.post('/api/agent/test', async (req, res) => {
    const g = gate(req, res);
    if (!g) return;
    if (!deps.requireAdminProfile(req, res)) return;
    const body = (req.body ?? {}) as { target?: unknown; agent?: unknown };
    if (body.target !== 'ollama' && body.target !== 'gemini') {
      res.status(400).json({ ok: false, error: 'target muss ollama oder gemini sein.' });
      return;
    }
    const stored = normalizeAgentSettings(state.settings.agent);
    const form = normalizeAgentSettings({ ...stored, ...(body.agent && typeof body.agent === 'object' ? body.agent : {}) });
    const typed = (body.agent as { geminiApiKey?: unknown } | undefined)?.geminiApiKey;
    const geminiApiKey =
      typeof typed === 'string' && !isRedactedOrEmptySecret(typed)
        ? typed.trim()
        : form.geminiBaseUrl === stored.geminiBaseUrl
          ? stored.geminiApiKey
          : '';
    try {
      const result = await orchestrator.testBackend(body.target, { ...form, geminiApiKey }, g.key);
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    } catch (e) {
      if (e instanceof AgentAbortedError) {
        res.status(503).json({ ok: false, code: 'agent_disabled', error: 'Der Assistent ist ausgeschaltet.' });
        return;
      }
      if (e instanceof AgentBusyError) {
        res.status(429).json({ ok: false, code: 'agent_busy', error: 'Es läuft schon eine Anfrage, bitte kurz warten.' });
        return;
      }
      logEvent('warn', 'agent', `Agent backend test failed: ${e instanceof Error ? e.message : String(e)}`);
      res.status(500).json({ ok: false, code: 'agent_error', error: 'Der Test ist fehlgeschlagen.' });
    }
  });

  router.post('/api/agent/chat', async (req, res) => {
    const g = gate(req, res);
    if (!g) return;
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text || text.length > AGENT_MAX_INPUT_CHARS) {
      res.status(400).json({ ok: false, error: `Bitte Text mit 1 bis ${AGENT_MAX_INPUT_CHARS} Zeichen senden.` });
      return;
    }
    const started = Date.now();
    try {
      const toolbox = createAgentToolbox(ctx, { ...deps, pending }, g.session, g.key);
      // Short context of a running conversation: validated, bounded, used for this one call and never stored
      const answer = await orchestrator.handle(text, toolbox, g.key, sanitizeAgentHistory(req.body?.history));
      // Switched off while the answer was being made: nothing of it may survive
      if (!enabled()) {
        onSettingsSaved();
        res.status(503).json({ ok: false, code: 'agent_disabled', error: 'Der Assistent ist ausgeschaltet.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Server-Timing', `agent;dur=${Date.now() - started}`);
      res.json(answer);
    } catch (e) {
      if (e instanceof AgentAbortedError) {
        res.status(503).json({ ok: false, code: 'agent_disabled', error: 'Der Assistent ist ausgeschaltet.' });
        return;
      }
      if (e instanceof AgentBusyError) {
        res.status(429).json({ ok: false, code: e.code === 'busy' ? 'agent_busy' : 'agent_session_busy', error: 'Ich bin noch beschäftigt, bitte gleich nochmal.' });
        return;
      }
      logEvent('warn', 'agent', `Agent chat failed: ${e instanceof Error ? e.message : String(e)}`);
      res.status(500).json({ ok: false, code: 'agent_error', error: 'Das hat nicht geklappt.' });
    }
  });

  const pendingView = (a: ReturnType<typeof pending.create>): AgentPendingActionView => ({
    id: a.id,
    kind: a.kind,
    summary: `${a.payload.title} · ${a.payload.calendarName}`,
    calendarName: a.payload.calendarName,
    title: a.payload.title,
    start: a.payload.start,
    end: a.payload.end,
    allDay: a.payload.allDay,
    expiresAt: new Date(a.expiresAt).toISOString(),
  });

  /** Is this proposal still open? 410: gone (expired, restart, unknown, not yours), 409: already decided. */
  router.get('/api/agent/pending/:id', (req, res) => {
    const g = gate(req, res);
    if (!g) return;
    const found = pending.peek(req.params.id, g.key);
    if (found.state === 'gone') {
      res.status(410).json({ ok: false, code: 'pending_gone', error: 'Der Vorschlag ist abgelaufen.' });
      return;
    }
    if (found.state === 'consumed') {
      res.status(409).json({ ok: false, code: 'pending_consumed', error: 'Dazu gibt es schon eine Entscheidung.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, pendingAction: pendingView(found.action) });
  });

  router.post('/api/agent/confirm', async (req, res) => {
    const g = gate(req, res);
    if (!g) return;
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    const decision = req.body?.decision === 'discard' ? 'discard' : 'confirm';
    if (!id) {
      res.status(400).json({ ok: false, error: 'id fehlt.' });
      return;
    }
    // Consumed here, synchronously: a second tap on the same card finds the tombstone
    const taken = pending.take(id, g.key);
    if (taken.state === 'gone') {
      res.status(410).json({ ok: false, code: 'pending_gone', error: 'Der Vorschlag ist abgelaufen.' });
      return;
    }
    if (taken.state === 'consumed') {
      res.status(409).json({ ok: false, code: 'pending_consumed', error: 'Dazu gibt es schon eine Entscheidung.' });
      return;
    }
    if (decision === 'discard') {
      res.json({ ok: true, discarded: true });
      return;
    }
    const p = taken.action.payload;
    // Same chain as the calendar route: session must be allowed to write this very calendar, right now
    const result = await deps.createCalendarEvent(
      g.session,
      { sourceId: p.sourceId, title: p.title, start: p.start, end: p.end, allDay: p.allDay },
      { timeZone: p.timeZone || householdZone(ctx) }
    );
    if (result.status >= 400) {
      res.status(result.status).json(result.body);
      return;
    }
    res.json({ ok: true, created: true, title: p.title, calendarName: p.calendarName });
  });

  return { router, onSettingsSaved };
}
