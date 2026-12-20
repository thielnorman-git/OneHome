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
}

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
  };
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
  'transit_delay',
  'daily_briefing',
  'create_calendar_event',
];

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
}

export const AGENT_MAX_INPUT_CHARS = 500;

export function isAgentChatResponse(value: unknown): value is AgentChatResponse {
  if (!value || typeof value !== 'object') return false;
  const o = value as Record<string, unknown>;
  return o.ok === true && typeof o.reply === 'string' && typeof o.stage === 'string';
}
