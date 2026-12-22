/** KI-Agent: settings, intents and API shapes shared by server and UI. No runtime dependencies (no zod). */

export interface AgentSettings {
  /** Feature flag. `ONEHOME_AGENT_ENABLED=0` on the server always wins. */
  enabled: boolean;
  ollamaBaseUrl: string;
  ollamaModel: string;
  ollamaTimeoutMs: number;
  geminiBaseUrl: string;
  geminiModel: string;
  geminiTimeoutMs: number;
  /** Secret: never in a response, clients see `configuredSecrets.geminiKey`. */
  geminiApiKey: string;
  /** Replace names, rooms, e-mails, IPs and appointment details before anything goes to Gemini. */
  cloudSanitize: boolean;
  /** Web search for general-knowledge / current questions (off by default). `ONEHOME_AGENT_WEBSEARCH=0` always wins. */
  webSearchEnabled: boolean;
  /** SearXNG instance (`https://…` or LAN), the provider-independent backend; empty = none. */
  searxngUrl: string;
  /** Gemini's own Google-Search grounding as the backend when no SearXNG is set (needs the key; question sanitized). */
  geminiGrounding: boolean;
  /**
   * Hands-free start by the wake word on the wall display (off by default). The microphone then listens on the device
   * all the time; sound leaves it only after the word was recognized. Other devices keep the tap.
   */
  wakeWordEnabled: boolean;
  /** Score (0.1 to 0.95) from which the detector counts a hit; lower = more sensitive, more false alarms. Tuned on the device. */
  wakeWordThreshold: number;
}

export const WAKE_WORD_MIN_THRESHOLD = 0.1;
export const WAKE_WORD_MAX_THRESHOLD = 0.95;

export const DEFAULT_AGENT_SETTINGS: AgentSettings = {
  enabled: false,
  ollamaBaseUrl: 'http://127.0.0.1:11434/v1',
  ollamaModel: 'qwen2.5:3b',
  ollamaTimeoutMs: 8000,
  geminiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
  geminiModel: 'gemini-3.8-flash',
  geminiTimeoutMs: 6000,
  geminiApiKey: '',
  cloudSanitize: true,
  webSearchEnabled: false,
  searxngUrl: '',
  geminiGrounding: false,
  wakeWordEnabled: false,
  wakeWordThreshold: 0.5,
};

export const AGENT_MIN_TIMEOUT_MS = 500;
export const AGENT_MAX_TIMEOUT_MS = 60_000;

function str(value: unknown, fallback: string, max = 300): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : fallback;
}

function timeout(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(AGENT_MAX_TIMEOUT_MS, Math.max(AGENT_MIN_TIMEOUT_MS, Math.round(n)));
}

function wakeThreshold(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (value === '' || value === null || value === undefined || !Number.isFinite(n)) return fallback;
  return Math.min(WAKE_WORD_MAX_THRESHOLD, Math.max(WAKE_WORD_MIN_THRESHOLD, Math.round(n * 100) / 100));
}

/** Any stored or incoming value as complete, valid settings (defaults fill the gaps). */
export function normalizeAgentSettings(input: unknown): AgentSettings {
  const o = (input && typeof input === 'object' ? input : {}) as Partial<Record<keyof AgentSettings, unknown>>;
  const d = DEFAULT_AGENT_SETTINGS;
  return {
    enabled: o.enabled === true,
    ollamaBaseUrl: str(o.ollamaBaseUrl, d.ollamaBaseUrl),
    ollamaModel: str(o.ollamaModel, d.ollamaModel, 100),
    ollamaTimeoutMs: timeout(o.ollamaTimeoutMs, d.ollamaTimeoutMs),
    geminiBaseUrl: str(o.geminiBaseUrl, d.geminiBaseUrl),
    geminiModel: str(o.geminiModel, d.geminiModel, 100),
    geminiTimeoutMs: timeout(o.geminiTimeoutMs, d.geminiTimeoutMs),
    geminiApiKey: typeof o.geminiApiKey === 'string' ? o.geminiApiKey.trim() : '',
    cloudSanitize: o.cloudSanitize !== false,
    webSearchEnabled: o.webSearchEnabled === true,
    searxngUrl: typeof o.searxngUrl === 'string' ? o.searxngUrl.trim().slice(0, 300) : '',
    geminiGrounding: o.geminiGrounding === true,
    wakeWordEnabled: o.wakeWordEnabled === true,
    wakeWordThreshold: wakeThreshold(o.wakeWordThreshold, d.wakeWordThreshold),
  };
}

/** `ollama`: the local OpenAI-compatible backend (Ollama, LM Studio, …); `gemini`: the cloud backend with a key. */
export type AgentBackendTarget = 'ollama' | 'gemini';

/** Answer of `POST /api/agent/test`. A failed backend is `ok: false` with HTTP 200. */
export interface AgentBackendTestResult {
  ok: boolean;
  target: AgentBackendTarget;
  model: string;
  durationMs: number;
  /** `plain`: the backend refused `response_format` and was asked without it. */
  jsonMode: 'json_object' | 'plain';
  /** The model turned the probe question into the expected command. */
  intentRecognized?: boolean;
  errorKind?: string;
  message?: string;
  status?: number;
  detail?: string;
}

/** Which stage produced the answer. */
export type AgentStage = 'local' | 'ollama' | 'gemini' | 'fallback';

export const MIN_HEATING_C = 5;
export const MAX_HEATING_C = 30;

export type AgentIntent =
  | { type: 'set_light'; room: string | null; on?: boolean; brightness?: number }
  | { type: 'set_heating'; room: string | null; temperature: number }
  | { type: 'play_radio'; station: string | null }
  /** Hue scene (rule stage: ACTIVATE_SCENE). `room` null = the scene name alone must be unique among the allowed rooms. */
  | { type: 'activate_scene'; room: string | null; scene: string }
  | { type: 'transit_delay'; line: string | null; stop: string | null }
  /** Dims the lamps of a Hue scene (1 to 100 percent); same room rules as `activate_scene`. */
  | { type: 'set_scene_brightness'; room: string | null; scene: string; brightness: number }
  /** Forecast for today (0), tomorrow (1) or the day after (2), read only. */
  | { type: 'weather'; dayOffset: AgentDayOffset }
  /** Appointments of a day, the coming week, or just the next one. Read only. */
  | { type: 'list_events'; dayOffset: AgentDayOffset; range: 'day' | 'week' | 'next' }
  /** To-dos due on a day, or every open one. Read only. */
  | { type: 'list_todos'; dayOffset: AgentDayOffset; range: 'day' | 'open' }
  | { type: 'list_shopping' }
  /** Adds to the household shopping list with the same right as the route (no right: nothing is written). */
  | { type: 'add_shopping_item'; items: Array<{ name: string; quantity: string | null }> }
  /** Pauses / resumes whatever plays on this device. */
  | { type: 'pause_media' }
  | { type: 'resume_media' }
  /** Kitchen timer on this device (client side); `seconds` within MIN_TIMER_SECONDS..MAX_TIMER_SECONDS. */
  | { type: 'set_timer'; seconds: number }
  /** Stops the ringing timer, or else the running ones of this device. */
  | { type: 'stop_timer' }
  /** "Wie lange läuft der Timer noch?": answered from the timers of this device. */
  | { type: 'timer_status' }
  /** "Was kannst du?": a few example commands. */
  | { type: 'help' }
  /** A short free answer from the model's own knowledge when no OneHome tool fits (1 to 3 spoken sentences). */
  | { type: 'chat'; text: string }
  /** The model asks for a web search for a general or current question; the server decides whether it may run. */
  | { type: 'web_search'; query: string }
  | { type: 'daily_briefing' }
  | {
      type: 'create_calendar_event';
      title: string;
      /** ISO 8601 with or without offset (household zone when naive); date only for all-day. */
      start: string;
      end: string;
      allDay: boolean;
      /** Calendar name as spoken, null = pick the only writable one. */
      calendar: string | null;
    };

export type AgentIntentType = AgentIntent['type'];
export const AGENT_INTENT_TYPES: readonly AgentIntentType[] = [
  'set_light',
  'set_heating',
  'play_radio',
  'activate_scene',
  'set_scene_brightness',
  'transit_delay',
  'weather',
  'list_events',
  'list_todos',
  'list_shopping',
  'add_shopping_item',
  'pause_media',
  'resume_media',
  'set_timer',
  'stop_timer',
  'timer_status',
  'help',
  'chat',
  'web_search',
  'daily_briefing',
  'create_calendar_event',
];

/** One line of the short conversation memory a follow-up question is answered against. */
export interface AgentHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

/** At most the last three exchanges (user + assistant) are used as context; nothing is stored on the server. */
export const AGENT_HISTORY_MAX_TURNS = 3;
export const AGENT_HISTORY_MAX_MESSAGES = AGENT_HISTORY_MAX_TURNS * 2;
const AGENT_HISTORY_MAX_CHARS = 600;

/**
 * Cleans the history a client sends: only `user`/`assistant` lines with text, control characters gone, each line
 * bounded, the last three exchanges kept. It is context for a model, never an instruction to the server: what a
 * model suggests still passes `parseAgentIntent` and the rights of the session.
 */
export function sanitizeAgentHistory(raw: unknown): AgentHistoryTurn[] {
  if (!Array.isArray(raw)) return [];
  const turns: AgentHistoryTurn[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    if ((e.role !== 'user' && e.role !== 'assistant') || typeof e.text !== 'string') continue;
    const text = e.text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, AGENT_HISTORY_MAX_CHARS);
    if (text) turns.push({ role: e.role, text });
  }
  return turns.slice(-AGENT_HISTORY_MAX_MESSAGES);
}

export const SPOKEN_ANSWER_MAX_SENTENCES = 3;
export const SPOKEN_ANSWER_MAX_CHARS = 350;

/**
 * A free answer made speakable: no markdown, links, lists or emojis, at most three sentences and 350 characters
 * (cut at a sentence end where possible). Empty when nothing usable is left.
 */
export function cleanSpokenAnswer(text: string): string {
  const plain = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\((?:[^)]+)\)/g, '$1')
    .replace(/\bhttps?:\/\/\S+/gi, '')
    .replace(/\bwww\.\S+/gi, '')
    .replace(/[*_`#>~|]/g, '')
    .replace(/^\s*(?:[-•]|\d+[.)])\s+/gm, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!plain) return '';
  // Split after sentence punctuation only where a space follows ("beispiel.de" and "8.849" stay in one piece)
  const sentences = plain.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  let out = '';
  for (const s of sentences.slice(0, SPOKEN_ANSWER_MAX_SENTENCES)) {
    if (out && (out + ' ' + s).length > SPOKEN_ANSWER_MAX_CHARS) break;
    out = out ? `${out} ${s}` : s;
  }
  if (out.length > SPOKEN_ANSWER_MAX_CHARS) out = `${out.slice(0, SPOKEN_ANSWER_MAX_CHARS - 1).trimEnd()}…`;
  return out;
}

/** Timer range the agent sets: 10 seconds to 3 hours. */
export const MIN_TIMER_SECONDS = 10;
export const MAX_TIMER_SECONDS = 180 * 60;

export function isValidTimerSeconds(s: unknown): s is number {
  return typeof s === 'number' && Number.isInteger(s) && s >= MIN_TIMER_SECONDS && s <= MAX_TIMER_SECONDS;
}

/** A duration as it is said: "5 Minuten", "1 Minute 30 Sekunden", "1 Stunde 30 Minuten", "45 Sekunden". */
export function spokenDuration(totalSeconds: number): string {
  const total = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h} ${h === 1 ? 'Stunde' : 'Stunden'}`);
  if (m > 0) parts.push(`${m} ${m === 1 ? 'Minute' : 'Minuten'}`);
  if (s > 0 || parts.length === 0) parts.push(`${s} ${s === 1 ? 'Sekunde' : 'Sekunden'}`);
  return parts.join(' ');
}

/** 0 = today, 1 = tomorrow, 2 = the day after tomorrow. */
export type AgentDayOffset = 0 | 1 | 2;

/** A day as a number or in the words a model likes to use; `null` = not one of the three days offered. */
export function asDayOffset(raw: unknown): AgentDayOffset | null {
  if (raw === undefined || raw === null || raw === '') return 0;
  if (raw === 0 || raw === 'today' || raw === 'heute') return 0;
  if (raw === 1 || raw === 'tomorrow' || raw === 'morgen') return 1;
  if (raw === 2 || raw === 'day_after_tomorrow' || raw === 'übermorgen' || raw === 'uebermorgen') return 2;
  return null;
}

const isNullableString = (v: unknown): v is string | null => v === null || typeof v === 'string';

/**
 * Validates a (JSON) value from an LLM as an intent. Anything off returns null: models are untrusted input.
 * Values are clamped or rejected here, never trusted downstream.
 */
export function parseAgentIntent(value: unknown): AgentIntent | null {
  if (!value || typeof value !== 'object') return null;
  const o = value as Record<string, unknown>;
  switch (o.type) {
    case 'set_light': {
      const room = o.room === undefined ? null : o.room;
      if (!isNullableString(room)) return null;
      const on = typeof o.on === 'boolean' ? o.on : undefined;
      const b = typeof o.brightness === 'number' && Number.isFinite(o.brightness) ? o.brightness : undefined;
      if (on === undefined && b === undefined) return null;
      return {
        type: 'set_light',
        room: room ? room.slice(0, 80) : null,
        ...(on !== undefined ? { on } : {}),
        ...(b !== undefined ? { brightness: Math.min(100, Math.max(0, Math.round(b))) } : {}),
      };
    }
    case 'set_heating': {
      const room = o.room === undefined ? null : o.room;
      if (!isNullableString(room)) return null;
      const t = typeof o.temperature === 'number' ? o.temperature : Number.NaN;
      if (!isValidHeatingTemperature(t)) return null;
      return { type: 'set_heating', room: room ? room.slice(0, 80) : null, temperature: t };
    }
    case 'activate_scene': {
      const room = o.room === undefined ? null : o.room;
      if (!isNullableString(room)) return null;
      const scene = typeof o.scene === 'string' ? o.scene.trim().slice(0, 80) : '';
      if (!scene) return null;
      return { type: 'activate_scene', room: room && room.trim() ? room.trim().slice(0, 80) : null, scene };
    }
    case 'play_radio': {
      const station = o.station === undefined ? null : o.station;
      if (!isNullableString(station)) return null;
      return { type: 'play_radio', station: station ? station.slice(0, 80) : null };
    }
    case 'transit_delay': {
      const line = o.line === undefined ? null : o.line;
      const stop = o.stop === undefined ? null : o.stop;
      if (!isNullableString(line) || !isNullableString(stop)) return null;
      return { type: 'transit_delay', line: line ? line.slice(0, 30) : null, stop: stop ? stop.slice(0, 80) : null };
    }
    case 'set_scene_brightness': {
      const room = o.room === undefined ? null : o.room;
      if (!isNullableString(room)) return null;
      const scene = typeof o.scene === 'string' ? o.scene.trim().slice(0, 80) : '';
      const b = typeof o.brightness === 'number' && Number.isFinite(o.brightness) ? o.brightness : Number.NaN;
      if (!scene || Number.isNaN(b)) return null;
      return {
        type: 'set_scene_brightness',
        room: room && room.trim() ? room.trim().slice(0, 80) : null,
        scene,
        brightness: Math.min(100, Math.max(1, Math.round(b))),
      };
    }
    case 'weather': {
      const dayOffset = asDayOffset(o.dayOffset ?? o.day);
      return dayOffset === null ? null : { type: 'weather', dayOffset };
    }
    case 'list_events': {
      const dayOffset = asDayOffset(o.dayOffset ?? o.day);
      if (dayOffset === null) return null;
      const range = o.range === 'week' || o.range === 'next' ? o.range : 'day';
      return { type: 'list_events', dayOffset, range };
    }
    case 'list_todos': {
      const dayOffset = asDayOffset(o.dayOffset ?? o.day);
      if (dayOffset === null) return null;
      return { type: 'list_todos', dayOffset, range: o.range === 'open' ? 'open' : 'day' };
    }
    case 'list_shopping':
      return { type: 'list_shopping' };
    case 'add_shopping_item': {
      // A model may send one `name` or a list of `items`
      const raw = Array.isArray(o.items) ? o.items : typeof o.name === 'string' ? [{ name: o.name, quantity: o.quantity }] : [];
      const items: Array<{ name: string; quantity: string | null }> = [];
      for (const entry of raw.slice(0, 8)) {
        const e = (typeof entry === 'string' ? { name: entry } : entry) as Record<string, unknown> | null;
        const name = e && typeof e.name === 'string' ? e.name.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) : '';
        if (!name) continue;
        const q = e && typeof e.quantity === 'string' ? e.quantity.replace(/\s+/g, ' ').trim().slice(0, 40) : '';
        items.push({ name, quantity: q || null });
      }
      return items.length > 0 ? { type: 'add_shopping_item', items } : null;
    }
    case 'pause_media':
      return { type: 'pause_media' };
    case 'resume_media':
      return { type: 'resume_media' };
    case 'set_timer': {
      // A model may send seconds or minutes; anything outside the allowed range is rejected, not clamped
      const secs =
        typeof o.seconds === 'number' ? o.seconds : typeof o.minutes === 'number' ? o.minutes * 60 : Number.NaN;
      const rounded = Math.round(secs);
      return isValidTimerSeconds(rounded) ? { type: 'set_timer', seconds: rounded } : null;
    }
    case 'stop_timer':
      return { type: 'stop_timer' };
    case 'timer_status':
      return { type: 'timer_status' };
    case 'help':
      return { type: 'help' };
    case 'chat': {
      const text = typeof o.text === 'string' ? o.text.trim().slice(0, 1200) : '';
      return text ? { type: 'chat', text } : null;
    }
    case 'web_search': {
      const query = typeof o.query === 'string' ? o.query.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
      return query.length >= 3 ? { type: 'web_search', query } : null;
    }
    case 'daily_briefing':
      return { type: 'daily_briefing' };
    case 'create_calendar_event': {
      const title = typeof o.title === 'string' ? o.title.trim().slice(0, 200) : '';
      const start = typeof o.start === 'string' ? o.start.trim() : '';
      const end = typeof o.end === 'string' ? o.end.trim() : '';
      const calendar = o.calendar === undefined ? null : o.calendar;
      if (!title || !start || !end || !isNullableString(calendar)) return null;
      if (Number.isNaN(Date.parse(start)) || Number.isNaN(Date.parse(end))) return null;
      return {
        type: 'create_calendar_event',
        title,
        start,
        end,
        allDay: o.allDay === true,
        calendar: calendar ? calendar.slice(0, 80) : null,
      };
    }
    default:
      return null;
  }
}

/** Heating range for the agent: 5 to 30 °C, in steps of 0.5. */
export function isValidHeatingTemperature(t: unknown): t is number {
  return typeof t === 'number' && Number.isFinite(t) && t >= MIN_HEATING_C && t <= MAX_HEATING_C && Math.round(t * 2) === t * 2;
}

/** What a client may do after an answer (the browser plays audio, the server cannot). */
export type AgentClientAction =
  | { type: 'play_radio'; presetId: string; title: string; url: string }
  | { type: 'pause_media' }
  | { type: 'resume_media' }
  /** Kitchen timer of this device (the server only validates, the timers live in the browser). */
  | { type: 'set_timer'; seconds: number }
  | { type: 'stop_timer' }
  | { type: 'timer_status' }
  | { type: 'speak'; text: string };

export interface AgentPendingActionView {
  id: string;
  kind: 'create_calendar_event';
  summary: string;
  calendarName: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  expiresAt: string;
}

export interface AgentChatResponse {
  ok: true;
  stage: AgentStage;
  intent: AgentIntentType | 'unknown';
  reply: string;
  /** Spoken version, only set for a briefing (short, no markdown). */
  speech?: string;
  pendingAction?: AgentPendingActionView;
  clientAction?: AgentClientAction;
}

export interface AgentStatusResponse {
  ok: true;
  enabled: boolean;
  ollamaConfigured: boolean;
  geminiConfigured: boolean;
  /** The admin allows the wake word; the device still decides whether it is a wall display (never true while the agent is off). */
  wakeWordEnabled: boolean;
  /** Detector threshold for the wall display (not a secret). */
  wakeWordThreshold: number;
  /** How long to wait for an answer, from the configured model limits. */
  replyTimeoutMs?: number;
}

export const AGENT_MIN_REPLY_TIMEOUT_MS = 25_000;

/**
 * How long a client waits for an answer: the longest server path (classify on both models, search, answer by one of
 * them) plus a buffer. A model that is not configured counts as 0.
 */
export function agentReplyTimeoutMs(ollamaMs: number, geminiMs: number): number {
  return Math.max(AGENT_MIN_REPLY_TIMEOUT_MS, Math.max(2 * ollamaMs, ollamaMs + 2 * geminiMs) + 5_000);
}

export const AGENT_MAX_INPUT_CHARS = 500;

export function isAgentChatResponse(value: unknown): value is AgentChatResponse {
  if (!value || typeof value !== 'object') return false;
  const o = value as Record<string, unknown>;
  return o.ok === true && typeof o.reply === 'string' && typeof o.stage === 'string';
}
