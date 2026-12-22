/**
 * Orchestrates the three stages:
 *   1. `intents.ts`  deterministic regex router (0 ms, no model)
 *   2. `ollama.ts`   local model, strict JSON, timeout
 *   3. `gemini.ts`   cloud model (only with a key), input sanitized
 * and falls back to `templates.ts` when every model fails (timeout, network, HTTP 429, nothing usable).
 * At most 2 LLM requests run at once globally and 1 per session; stage 1 never waits for a slot.
 * Everything that touches data goes through the `AgentToolbox`, which enforces the session's rights.
 */
import { logEvent } from '../../logger.js';
import {
  cleanSpokenAnswer,
  type AgentBackendTarget,
  type AgentBackendTestResult,
  type AgentChatResponse,
  type AgentClientAction,
  type AgentHistoryTurn,
  type AgentIntent,
  type AgentPendingActionView,
  type AgentSettings,
  type AgentStage,
} from '../../../shared/agent.js';
import { geminiBriefing, geminiClassify, geminiSearchAnswer, isGeminiConfigured } from './gemini.js';
import { parseLocalIntent, resolveDayFollowUp, type LocalParse, type SceneRef } from './intents.js';
import { chatCompletion, LlmError } from './llmClient.js';
import { isOllamaConfigured, ollamaBriefing, ollamaClassify, ollamaSearchAnswer } from './ollama.js';
import { buildIntentMessages, parseIntentAnswer, type PromptContext } from './prompts.js';
import { checkSearchQuery, geminiGroundedAnswer, searxngSearch, webSearchBackend } from './webSearch.js';
import { createCloudSanitizer, type CloudSanitizer } from './sanitize.js';
import { briefingTemplate, reply, type BriefingFacts } from './templates.js';

export interface ToolOutcome {
  reply: string;
  clientAction?: AgentClientAction;
  pendingAction?: AgentPendingActionView;
}

/** What the session may address and do. Implemented in `tools.ts` with the same guards as the HTTP routes. */
export interface AgentToolbox {
  scope: {
    rooms: string[];
    stations: string[];
    stops: string[];
    /** Scenes the session may activate (name plus room as displayed). */
    scenes: SceneRef[];
    /** Calendars the session may write to. */
    calendars: string[];
    /** Profile and calendar names (what the cloud sanitizer hides). */
    names: string[];
    nowLabel: string;
  };
  setLight(intent: Extract<AgentIntent, { type: 'set_light' }>): Promise<ToolOutcome>;
  setHeating(intent: Extract<AgentIntent, { type: 'set_heating' }>): Promise<ToolOutcome>;
  playRadio(intent: Extract<AgentIntent, { type: 'play_radio' }>): Promise<ToolOutcome>;
  activateScene(intent: Extract<AgentIntent, { type: 'activate_scene' }>): Promise<ToolOutcome>;
  transitDelay(intent: Extract<AgentIntent, { type: 'transit_delay' }>): Promise<ToolOutcome>;
  weather(intent: Extract<AgentIntent, { type: 'weather' }>): Promise<ToolOutcome>;
  setSceneBrightness(intent: Extract<AgentIntent, { type: 'set_scene_brightness' }>): Promise<ToolOutcome>;
  listEvents(intent: Extract<AgentIntent, { type: 'list_events' }>): Promise<ToolOutcome>;
  listTodos(intent: Extract<AgentIntent, { type: 'list_todos' }>): Promise<ToolOutcome>;
  listShopping(): Promise<ToolOutcome>;
  addShoppingItems(intent: Extract<AgentIntent, { type: 'add_shopping_item' }>): Promise<ToolOutcome>;
  pauseMedia(): Promise<ToolOutcome>;
  resumeMedia(): Promise<ToolOutcome>;
  collectBriefing(): Promise<BriefingFacts>;
  proposeCalendarEvent(intent: Extract<AgentIntent, { type: 'create_calendar_event' }>): Promise<ToolOutcome>;
}

/** No free LLM slot (global limit 2, one per session). */
export class AgentBusyError extends Error {
  constructor(readonly code: 'busy' | 'session_busy') {
    super(code);
    this.name = 'AgentBusyError';
  }
}

/** The agent was switched off while this request ran. */
export class AgentAbortedError extends Error {
  constructor() {
    super('agent aborted');
    this.name = 'AgentAbortedError';
  }
}

/**
 * A failed model or search call, in the in-app log and on stdout (`docker logs`): kind, HTTP status and an excerpt of
 * the error body or network cause. Never the question, never a key.
 */
function logLlmFailure(stage: string, e: LlmError): void {
  const message = `${stage} failed: ${e.kind}${e.status ? ` HTTP ${e.status}` : ''} - ${e.message}`;
  logEvent('warn', 'agent', message, e.detail || undefined);
  console.warn(`[agent] ${message}${e.detail ? ` | ${e.detail}` : ''}`);
}

export const MAX_GLOBAL_LLM = 2;
export const MAX_SESSION_LLM = 1;

/** The facts of a briefing as plain lines for a model. */
export function factsToText(f: BriefingFacts, sanitizer?: CloudSanitizer): string {
  const clean = (s: string) => (sanitizer ? sanitizer.clean(s) : s);
  const lines = [`Heute: ${f.dayLabel}.`];
  if (f.weather) {
    const w = f.weather;
    lines.push(
      `Wetter: ${w.condition}, jetzt ${Math.round(w.tempNow)} Grad, heute ${Math.round(w.min)} bis ${Math.round(w.max)} Grad, Regenwahrscheinlichkeit ${Math.round(w.precipProb)} Prozent.`
    );
  }
  lines.push(
    f.events.length === 0
      ? 'Termine: keine.'
      : `Termine: ${f.events.map((e) => (sanitizer ? sanitizer.event({ title: e.title, time: e.time }) : `${e.time} ${e.title}`.trim())).join('; ')}.`
  );
  if (f.tasks.length > 0) lines.push(`Aufgaben heute: ${f.tasks.map((t) => clean(t.title)).join('; ')}.`);
  if (f.transit) {
    const bad = f.transit.delays.map((d) =>
      d.cancelled ? `${d.line} nach ${d.direction} fällt aus` : `${d.line} nach ${d.direction} +${d.delayMinutes} Minuten`
    );
    if (bad.length > 0) lines.push(`Nahverkehr: ${bad.join('; ')}.`);
  }
  if (f.shopping && f.shopping.openCount > 0) {
    lines.push(`Einkaufsliste (${f.shopping.openCount}): ${f.shopping.sample.map(clean).join(', ')}.`);
  }
  return lines.join('\n');
}

/** Gives back what the sanitizer hid, in every text field of an intent the cloud returned. */
export function restoreIntent(intent: AgentIntent, restore: (s: string) => string): AgentIntent {
  switch (intent.type) {
    case 'set_light':
    case 'set_heating':
      return { ...intent, room: intent.room ? restore(intent.room) : null };
    case 'play_radio':
      return { ...intent, station: intent.station ? restore(intent.station) : null };
    case 'activate_scene':
      return { ...intent, room: intent.room ? restore(intent.room) : null, scene: restore(intent.scene) };
    case 'set_scene_brightness':
      return { ...intent, room: intent.room ? restore(intent.room) : null, scene: restore(intent.scene) };
    case 'chat':
      return { ...intent, text: restore(intent.text) };
    // A search query stays as the model wrote it: a placeholder in it is a reason to refuse, never to restore
    case 'add_shopping_item':
      return { ...intent, items: intent.items.map((i) => ({ name: restore(i.name), quantity: i.quantity })) };
    case 'transit_delay':
      return { ...intent, line: intent.line, stop: intent.stop ? restore(intent.stop) : null };
    case 'create_calendar_event':
      return { ...intent, title: restore(intent.title), calendar: intent.calendar ? restore(intent.calendar) : null };
    default:
      return intent;
  }
}

/** Answer for a command stage 1 understood but must not or cannot carry out. Nothing was switched. */
export function localFailure(failure: Extract<LocalParse, { ok: false }>): Pick<AgentChatResponse, 'intent' | 'reply'> {
  switch (failure.code) {
    case 'heating_out_of_range':
      return { intent: 'set_heating', reply: reply.heatingOutOfRange(failure.temperature) };
    case 'scene_room_unknown':
      return { intent: 'activate_scene', reply: reply.noRoomMatch(failure.room) };
    case 'scene_unknown':
      return { intent: 'activate_scene', reply: reply.sceneUnknown(failure.scene, failure.room, failure.available) };
    case 'scene_ambiguous':
      return { intent: 'activate_scene', reply: reply.sceneAmbiguous(failure.scene, failure.rooms) };
    case 'timer_out_of_range':
      return { intent: 'set_timer', reply: reply.timerOutOfRange };
    case 'timer_duration_missing':
      return { intent: 'set_timer', reply: reply.timerDurationMissing };
  }
}
export interface AgentOrchestrator {
  /** `history`: the last turns of a running conversation (context for a follow-up question), memory only. */
  handle(text: string, toolbox: AgentToolbox, sessionKey: string, history?: AgentHistoryTurn[]): Promise<AgentChatResponse>;
  /** Connection test of one backend with the given (also unsaved) settings; same prompt path as a real question. */
  testBackend(target: AgentBackendTarget, settings: AgentSettings, sessionKey: string): Promise<AgentBackendTestResult>;
  /** Cancels every running model call (the agent was switched off). */
  abortAll(): number;
  stats(): { running: number };
}

export function createAgentOrchestrator(deps: { getSettings: () => AgentSettings }): AgentOrchestrator {
  const inflight = new Set<AbortController>();
  const busySessions = new Set<string>();

  async function withSlot<T>(sessionKey: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (busySessions.has(sessionKey)) throw new AgentBusyError('session_busy');
    if (inflight.size >= MAX_GLOBAL_LLM) throw new AgentBusyError('busy');
    const controller = new AbortController();
    inflight.add(controller);
    busySessions.add(sessionKey);
    try {
      return await fn(controller.signal);
    } catch (e) {
      if (e instanceof LlmError && e.kind === 'aborted') throw new AgentAbortedError();
      throw e;
    } finally {
      inflight.delete(controller);
      busySessions.delete(sessionKey);
    }
  }

  const respond = (stage: AgentStage, intent: AgentChatResponse['intent'], outcome: ToolOutcome): AgentChatResponse => ({
    ok: true,
    stage,
    intent,
    reply: outcome.reply,
    ...(outcome.clientAction ? { clientAction: outcome.clientAction } : {}),
    ...(outcome.pendingAction ? { pendingAction: outcome.pendingAction } : {}),
  });

  async function execute(intent: AgentIntent, toolbox: AgentToolbox, stage: AgentStage): Promise<AgentChatResponse> {
    switch (intent.type) {
      case 'set_light':
        return respond(stage, intent.type, await toolbox.setLight(intent));
      case 'set_heating':
        return respond(stage, intent.type, await toolbox.setHeating(intent));
      case 'play_radio':
        return respond(stage, intent.type, await toolbox.playRadio(intent));
      case 'activate_scene':
        return respond(stage, intent.type, await toolbox.activateScene(intent));
      case 'transit_delay':
        return respond(stage, intent.type, await toolbox.transitDelay(intent));
      case 'weather':
        return respond(stage, intent.type, await toolbox.weather(intent));
      case 'set_scene_brightness':
        return respond(stage, intent.type, await toolbox.setSceneBrightness(intent));
      case 'list_events':
        return respond(stage, intent.type, await toolbox.listEvents(intent));
      case 'list_todos':
        return respond(stage, intent.type, await toolbox.listTodos(intent));
      case 'list_shopping':
        return respond(stage, intent.type, await toolbox.listShopping());
      case 'add_shopping_item':
        return respond(stage, intent.type, await toolbox.addShoppingItems(intent));
      case 'pause_media':
        return respond(stage, intent.type, await toolbox.pauseMedia());
      case 'resume_media':
        return respond(stage, intent.type, await toolbox.resumeMedia());
      case 'set_timer':
        // The timers live in the browser: the server validated the range, the client starts the countdown
        return respond(stage, intent.type, {
          reply: reply.timerSet(intent.seconds),
          clientAction: { type: 'set_timer', seconds: intent.seconds },
        });
      case 'stop_timer':
        return respond(stage, intent.type, { reply: reply.timerStop, clientAction: { type: 'stop_timer' } });
      case 'timer_status':
        return respond(stage, intent.type, { reply: reply.timerStatus, clientAction: { type: 'timer_status' } });
      case 'help':
        return respond(stage, intent.type, { reply: reply.help });
      case 'chat': {
        // Free answer of a model: made speakable (no markdown, at most three sentences); an empty one is "not understood"
        const text = cleanSpokenAnswer(intent.text);
        return text ? respond(stage, intent.type, { reply: text }) : { ok: true, stage: 'fallback', intent: 'unknown', reply: reply.fallback };
      }
      case 'web_search':
        throw new Error('web search is handled by the model stage');
      case 'create_calendar_event':
        return respond(stage, intent.type, await toolbox.proposeCalendarEvent(intent));
      case 'daily_briefing':
        throw new Error('briefing is handled by the caller');
    }
  }

  function promptContext(toolbox: AgentToolbox, sanitizer?: CloudSanitizer): PromptContext {
    const s = toolbox.scope;
    const c = (v: string) => (sanitizer ? sanitizer.clean(v) : v);
    return {
      nowLabel: s.nowLabel,
      rooms: s.rooms.map(c),
      stations: s.stations,
      calendars: s.calendars.map(c),
      scenes: s.scenes.map((x) => ({ name: c(x.name), room: c(x.room) })),
      webSearch: webSearchBackend(deps.getSettings()) !== null,
    };
  }

  async function briefing(toolbox: AgentToolbox, sessionKey: string): Promise<AgentChatResponse> {
    const facts = await toolbox.collectBriefing();
    const template = briefingTemplate(facts);
    const settings = deps.getSettings();
    const done = (stage: AgentStage, text: string): AgentChatResponse => ({
      ok: true,
      stage,
      intent: 'daily_briefing',
      reply: text,
      speech: text,
    });
    try {
      return await withSlot(sessionKey, async (signal) => {
        if (isOllamaConfigured(settings)) {
          try {
            return done('ollama', await ollamaBriefing(settings, factsToText(facts), signal));
          } catch (e) {
            if (e instanceof LlmError && e.kind === 'aborted') throw e;
            if (e instanceof LlmError) logLlmFailure('ollama briefing', e);
          }
        }
        if (isGeminiConfigured(settings)) {
          const sanitizer = createCloudSanitizer(
            { names: toolbox.scope.names, rooms: toolbox.scope.rooms },
            settings.cloudSanitize !== false
          );
          try {
            const text = await geminiBriefing(settings, factsToText(facts, sanitizer), signal);
            return done('gemini', sanitizer.restore(text));
          } catch (e) {
            if (e instanceof LlmError && e.kind === 'aborted') throw e;
            if (e instanceof LlmError) logLlmFailure('gemini briefing', e);
          }
        }
        return done('fallback', template);
      });
    } catch (e) {
      // No free slot: the template answers right away
      if (e instanceof AgentBusyError) return done('fallback', template);
      throw e;
    }
  }

  async function handle(
    text: string,
    toolbox: AgentToolbox,
    sessionKey: string,
    history: AgentHistoryTurn[] = []
  ): Promise<AgentChatResponse> {
    const intentCtx = {
      rooms: toolbox.scope.rooms,
      stations: toolbox.scope.stations,
      stops: toolbox.scope.stops,
      scenes: toolbox.scope.scenes,
    };
    // A bare day after a weather/appointment/to-do question ("Und übermorgen?") repeats that question without a model
    const dayFollowUp = history.length > 0 ? resolveDayFollowUp(text, history, intentCtx) : null;
    if (dayFollowUp) return execute(dayFollowUp, toolbox, 'local');

    // Stage 1
    const local = parseLocalIntent(text, intentCtx);
    if (local) {
      if (!local.ok) return { ok: true, stage: 'local', ...localFailure(local) };
      if (local.intent.type === 'daily_briefing') return briefing(toolbox, sessionKey);
      return execute(local.intent, toolbox, 'local');
    }

    // Stages 2 and 3
    const settings = deps.getSettings();
    return withSlot(sessionKey, async (signal): Promise<AgentChatResponse> => {
        if (isOllamaConfigured(settings)) {
          try {
            const intent = await ollamaClassify(settings, text, promptContext(toolbox), signal, history);
            if (intent) return await runModelIntent(intent, toolbox, 'ollama', signal);
          } catch (e) {
            // Timeout, network error, HTTP 429 or a broken answer: the next stage takes over
            if (e instanceof LlmError && e.kind === 'aborted') throw e;
            if (!(e instanceof LlmError)) throw e;
            logLlmFailure('ollama classify', e);
          }
        }
        if (isGeminiConfigured(settings)) {
          const sanitizer = createCloudSanitizer(
            { names: toolbox.scope.names, rooms: toolbox.scope.rooms },
            settings.cloudSanitize !== false
          );
          try {
            const raw = await geminiClassify(
              settings,
              sanitizer.clean(text),
              promptContext(toolbox, sanitizer),
              signal,
              // The earlier turns leave the house like the question itself: pseudonymised the same way
              history.map((t) => ({ role: t.role, text: sanitizer.clean(t.text) }))
            );
            if (raw) return await runModelIntent(restoreIntent(raw, sanitizer.restore), toolbox, 'gemini', signal);
          } catch (e) {
            if (e instanceof LlmError && e.kind === 'aborted') throw e;
            if (!(e instanceof LlmError)) throw e;
            logLlmFailure('gemini classify', e);
          }
        }
        return { ok: true, stage: 'fallback', intent: 'unknown', reply: reply.fallback };
    });
  }

  /**
   * A search turn: the model asked for it, the server decides. Off or nothing configured: a short refusal. A query
   * naming a person, room, scene, calendar or carrying an address/number/link: refused, nothing leaves the house.
   * Otherwise the hits (SearXNG) or Gemini's grounded answer become one speakable answer. The classify call plus this
   * answer are the two model calls a search turn may use; a timeout or 429 here falls back to the best hit's title.
   */
  async function answerWithSearch(
    query: string,
    toolbox: AgentToolbox,
    stage: AgentStage,
    signal: AbortSignal | undefined
  ): Promise<AgentChatResponse> {
    const settings = deps.getSettings();
    const done = (text: string, as: AgentStage = stage): AgentChatResponse => ({
      ok: true,
      stage: as,
      intent: 'web_search',
      reply: cleanSpokenAnswer(text) || reply.searchFailed,
    });
    const backend = webSearchBackend(settings);
    if (!backend) return done(reply.searchOff);
    const s = toolbox.scope;
    const check = checkSearchQuery(query, {
      names: s.names,
      rooms: s.rooms,
      scenes: s.scenes.map((x) => x.name),
      calendars: s.calendars,
    });
    if (!check.ok) return done(reply.searchPersonal);

    const rethrowAbort = (e: unknown) => {
      if (e instanceof LlmError && e.kind === 'aborted') throw e;
      if (!(e instanceof LlmError)) throw e;
      logLlmFailure('web search', e);
    };
    try {
      if (backend === 'gemini_grounding') return done(await geminiGroundedAnswer(settings, check.query, signal), 'gemini');
      const results = await searxngSearch(settings.searxngUrl, check.query, signal);
      if (results.length === 0) return done(reply.searchFailed);
      try {
        const text =
          stage === 'ollama'
            ? await ollamaSearchAnswer(settings, check.query, results, signal)
            : await geminiSearchAnswer(settings, check.query, results, signal);
        return done(text);
      } catch (e) {
        rethrowAbort(e);
        return done(reply.searchBestHit(results[0].title, results[0].host));
      }
    } catch (e) {
      rethrowAbort(e);
      return done(reply.searchFailed);
    }
  }

  /** A model's intent goes through the same tools as a typed command; a briefing is built here. */
  async function runModelIntent(
    intent: AgentIntent,
    toolbox: AgentToolbox,
    stage: AgentStage,
    signal?: AbortSignal
  ): Promise<AgentChatResponse> {
    if (intent.type === 'web_search') return answerWithSearch(intent.query, toolbox, stage, signal);
    if (intent.type === 'daily_briefing') {
      // Already inside a slot: no second model call, the facts become the template briefing
      const facts = await toolbox.collectBriefing();
      const text = briefingTemplate(facts);
      return { ok: true, stage, intent: 'daily_briefing', reply: text, speech: text };
    }
    return execute(intent, toolbox, stage);
  }

  async function testBackend(
    target: AgentBackendTarget,
    settings: AgentSettings,
    sessionKey: string
  ): Promise<AgentBackendTestResult> {
    const gemini = target === 'gemini';
    const model = gemini ? settings.geminiModel : settings.ollamaModel;
    let jsonMode: AgentBackendTestResult['jsonMode'] = 'json_object';
    return withSlot(sessionKey, async (signal) => {
      const started = Date.now();
      try {
        if (gemini && !settings.geminiApiKey) {
          throw new LlmError('config', 'Kein API-Schlüssel (nach geänderter Basis-URL bitte neu eingeben).');
        }
        // A fixed question without any household data, through the real classification prompt
        const answer = await chatCompletion({
          baseUrl: gemini ? settings.geminiBaseUrl : settings.ollamaBaseUrl,
          model,
          ...(gemini ? { apiKey: settings.geminiApiKey } : {}),
          timeoutMs: gemini ? settings.geminiTimeoutMs : settings.ollamaTimeoutMs,
          messages: buildIntentMessages('Wie wird das Wetter morgen?', { nowLabel: new Date().toISOString(), rooms: [], stations: [], calendars: [] }),
          json: true,
          maxTokens: 250,
          signal,
          onJsonFallback: () => {
            jsonMode = 'plain';
          },
        });
        const intentRecognized = parseIntentAnswer(answer)?.type === 'weather';
        return { ok: true, target, model, durationMs: Date.now() - started, jsonMode, intentRecognized };
      } catch (e) {
        if (!(e instanceof LlmError) || e.kind === 'aborted') throw e;
        logLlmFailure(`${target} test`, e);
        return {
          ok: false,
          target,
          model,
          durationMs: Date.now() - started,
          jsonMode,
          errorKind: e.kind,
          message: e.message,
          ...(e.status ? { status: e.status } : {}),
          ...(e.detail ? { detail: e.detail } : {}),
        };
      }
    });
  }

  return {
    handle,
    testBackend,
    abortAll() {
      const n = inflight.size;
      for (const controller of inflight) controller.abort();
      return n;
    },
    stats: () => ({ running: inflight.size }),
  };
}
