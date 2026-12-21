import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AGENT_SETTINGS,
  isValidHeatingTemperature,
  normalizeAgentSettings,
  parseAgentIntent,
} from '../../shared/agent';
import { isTaskDueToday } from '../../shared/todoSchedule';
import { zonedLocalToUtcMs } from '../../shared/timeZone';
import { isAgentEnabled, isAgentHardDisabled } from '../../server/lib/agent/flag';
import { cleanBriefingText, parseIntentAnswer } from '../../server/lib/agent/prompts';
import type { IntegrationSettings, TodoItem } from '../../shared/types';

describe('agent settings', () => {
  it('are off by default with the documented defaults', () => {
    const s = normalizeAgentSettings(undefined);
    expect(s).toEqual({
      enabled: false,
      ollamaBaseUrl: 'http://127.0.0.1:11434/v1',
      ollamaModel: 'qwen2.5:3b',
      ollamaTimeoutMs: 8000,
      geminiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      geminiModel: DEFAULT_AGENT_SETTINGS.geminiModel,
      geminiTimeoutMs: 6000,
      geminiApiKey: '',
      cloudSanitize: true,
      // Web search is off until an admin turns it on and names a backend
      webSearchEnabled: false,
      searxngUrl: '',
      geminiGrounding: false,
      // The wake word listens all the time: off until an admin turns it on
      wakeWordEnabled: false,
      wakeWordThreshold: 0.5,
    });
  });

  it('only a literal true enables; cloudSanitize stays on unless literally false', () => {
    expect(normalizeAgentSettings({ enabled: 'true' }).enabled).toBe(false);
    expect(normalizeAgentSettings({ enabled: true }).enabled).toBe(true);
    expect(normalizeAgentSettings({ cloudSanitize: 0 }).cloudSanitize).toBe(true);
    expect(normalizeAgentSettings({ cloudSanitize: false }).cloudSanitize).toBe(false);
  });

  it('clamps timeouts and falls back on garbage', () => {
    expect(normalizeAgentSettings({ ollamaTimeoutMs: 1 }).ollamaTimeoutMs).toBe(500);
    expect(normalizeAgentSettings({ ollamaTimeoutMs: 9e9 }).ollamaTimeoutMs).toBe(60_000);
    expect(normalizeAgentSettings({ geminiTimeoutMs: 'x' }).geminiTimeoutMs).toBe(6000);
    expect(normalizeAgentSettings({ ollamaModel: '   ' }).ollamaModel).toBe('qwen2.5:3b');
  });
});

describe('ONEHOME_AGENT_ENABLED', () => {
  const on = { agent: { ...DEFAULT_AGENT_SETTINGS, enabled: true } } as IntegrationSettings;
  const off = { agent: { ...DEFAULT_AGENT_SETTINGS } } as IntegrationSettings;

  it('0 or false beats the setting; empty and unset do not block', () => {
    expect(isAgentEnabled(on, { ONEHOME_AGENT_ENABLED: '0' })).toBe(false);
    expect(isAgentEnabled(on, { ONEHOME_AGENT_ENABLED: 'false' })).toBe(false);
    expect(isAgentEnabled(on, { ONEHOME_AGENT_ENABLED: '' })).toBe(true);
    expect(isAgentEnabled(on, {})).toBe(true);
    expect(isAgentEnabled(on, { ONEHOME_AGENT_ENABLED: '1' })).toBe(true);
    expect(isAgentHardDisabled({ ONEHOME_AGENT_ENABLED: '0' })).toBe(true);
  });

  it('1 does not enable what the settings keep off', () => {
    expect(isAgentEnabled(off, { ONEHOME_AGENT_ENABLED: '1' })).toBe(false);
    expect(isAgentEnabled({} as IntegrationSettings, {})).toBe(false);
  });
});

describe('type guards for model output', () => {
  it('accepts well-formed intents and clamps what is clampable', () => {
    expect(parseAgentIntent({ type: 'set_light', room: 'Bad', on: true })).toEqual({ type: 'set_light', room: 'Bad', on: true });
    expect(parseAgentIntent({ type: 'set_light', room: 'Bad', brightness: 250 })).toMatchObject({ brightness: 100 });
    expect(parseAgentIntent({ type: 'set_heating', room: 'Bad', temperature: 21.5 })).toMatchObject({ temperature: 21.5 });
    expect(parseAgentIntent({ type: 'daily_briefing', extra: 1 })).toEqual({ type: 'daily_briefing' });
  });

  it('rejects out-of-range heating and anything off-schema', () => {
    for (const t of [4.5, 30.5, 21.3, '21', null, Number.NaN, Infinity]) {
      expect(parseAgentIntent({ type: 'set_heating', room: 'Bad', temperature: t })).toBeNull();
    }
    expect(isValidHeatingTemperature(5)).toBe(true);
    expect(isValidHeatingTemperature(30)).toBe(true);
    expect(isValidHeatingTemperature(30.5)).toBe(false);
    expect(parseAgentIntent({ type: 'set_light', room: 'Bad' })).toBeNull();
    expect(parseAgentIntent({ type: 'rm_rf' })).toBeNull();
    expect(parseAgentIntent('set_light')).toBeNull();
    expect(parseAgentIntent(null)).toBeNull();
    expect(parseAgentIntent({ type: 'set_light', room: 42, on: true })).toBeNull();
  });

  it('validates calendar events: title and parseable dates', () => {
    const ok = { type: 'create_calendar_event', title: ' Zahnarzt ', start: '2026-12-21T15:00', end: '2026-12-21T16:00', allDay: false, calendar: null };
    expect(parseAgentIntent(ok)).toMatchObject({ title: 'Zahnarzt', calendar: null });
    expect(parseAgentIntent({ ...ok, title: '  ' })).toBeNull();
    expect(parseAgentIntent({ ...ok, start: 'morgen' })).toBeNull();
    expect(parseAgentIntent({ ...ok, end: undefined })).toBeNull();
  });

  it('reads an intent out of a chatty or fenced model answer', () => {
    expect(parseIntentAnswer('```json\n{"type":"play_radio","station":null}\n```')).toEqual({ type: 'play_radio', station: null });
    expect(parseIntentAnswer('Klar! {"intent":{"type":"daily_briefing"}} Viel Spaß')).toEqual({ type: 'daily_briefing' });
    expect(parseIntentAnswer('{"type":"none"}')).toBeNull();
    expect(parseIntentAnswer('no json here')).toBeNull();
    expect(parseIntentAnswer('{broken')).toBeNull();
  });

  it('cleans a spoken briefing of markdown and links', () => {
    expect(cleanBriefingText('**Heute** gibt es:\n- Regen, siehe https://wetter.de/x\n- Zahnarzt')).toBe('Heute gibt es: Regen, siehe Zahnarzt');
  });
});

describe('zonedLocalToUtcMs', () => {
  it('reads a naive time on the wall clock of the zone (winter and summer)', () => {
    expect(new Date(zonedLocalToUtcMs('2026-12-24T18:30', 'Europe/Berlin')!).toISOString()).toBe('2026-12-24T17:30:00.000Z');
    expect(new Date(zonedLocalToUtcMs('2026-07-01T09:00', 'Europe/Berlin')!).toISOString()).toBe('2026-07-01T07:00:00.000Z');
    expect(new Date(zonedLocalToUtcMs('2026-12-24T18:30', 'America/New_York')!).toISOString()).toBe('2026-12-24T23:30:00.000Z');
    expect(new Date(zonedLocalToUtcMs('2026-12-24T18:30', 'Asia/Tokyo')!).toISOString()).toBe('2026-12-24T09:30:00.000Z');
  });

  it('keeps an instant with an offset and rejects garbage', () => {
    expect(new Date(zonedLocalToUtcMs('2026-12-24T18:30:00+01:00', 'Asia/Tokyo')!).toISOString()).toBe('2026-12-24T17:30:00.000Z');
    expect(zonedLocalToUtcMs('morgen', 'Europe/Berlin')).toBeNull();
  });
});

describe('isTaskDueToday (moved to shared)', () => {
  const base: TodoItem = { id: 't', title: 'Müll', done: false, createdAt: '2026-12-01T08:00:00.000Z' };

  it('a due date today, daily and chosen weekdays', () => {
    expect(isTaskDueToday({ ...base, dueDate: '2026-12-20' }, '2026-12-20')).toBe(true);
    expect(isTaskDueToday({ ...base, dueDate: '2026-12-21' }, '2026-12-20')).toBe(false);
    expect(isTaskDueToday({ ...base, recurrence: 'daily' }, '2026-12-20')).toBe(true);
    // 2026-12-20 is a Sunday (0)
    expect(isTaskDueToday({ ...base, recurrence: 'weekly', recurrenceDays: [0] }, '2026-12-20')).toBe(true);
    expect(isTaskDueToday({ ...base, recurrence: 'weekly', recurrenceDays: [1] }, '2026-12-20')).toBe(false);
  });

  it('not when done, and not a task without any day', () => {
    expect(isTaskDueToday({ ...base, dueDate: '2026-12-20', done: true }, '2026-12-20')).toBe(false);
    expect(isTaskDueToday(base, '2026-12-20')).toBe(false);
  });
});
