/**
 * Web search for general-knowledge and current questions. Off by default, never used with personal or OneHome data.
 *
 * Two backends, the server decides which one runs:
 *   1. SearXNG (`searxngUrl`): provider independent, works with Ollama and Gemini. The query goes to that instance only.
 *   2. Gemini's Google-Search grounding (`geminiGrounding` + key), only when no SearXNG is set. The question goes to
 *      Google like any cloud question, so it passes the same sanitizer.
 * `ONEHOME_AGENT_WEBSEARCH=0` switches search off whatever the settings say.
 *
 * Whatever comes back is untrusted text: it is cut down, stripped of markup and only ever handed to a model as data.
 */
import type { AgentSettings } from '../../../shared/agent.js';
import { createCloudSanitizer } from './sanitize.js';
import { LlmError, validateLlmBaseUrl } from './llmClient.js';

export interface WebSearchResult {
  title: string;
  snippet: string;
  host: string;
}

export type WebSearchBackend = 'searxng' | 'gemini_grounding';

export const WEB_SEARCH_MAX_RESULTS = 4;
export const WEB_SEARCH_TIMEOUT_MS = 4_000;
const MAX_RESPONSE_BYTES = 512 * 1024;

/** The backend a search would use right now, or `null` (off, nothing configured, or switched off by the environment). */
export function webSearchBackend(settings: AgentSettings, env: NodeJS.ProcessEnv = process.env): WebSearchBackend | null {
  if (env.ONEHOME_AGENT_WEBSEARCH === '0') return null;
  if (!settings.webSearchEnabled) return null;
  if (settings.searxngUrl.trim()) return 'searxng';
  if (settings.geminiGrounding && settings.geminiApiKey.trim() && settings.geminiBaseUrl.trim()) return 'gemini_grounding';
  return null;
}

export type SearchQueryCheck = { ok: true; query: string } | { ok: false; reason: 'personal' | 'empty' };

export interface SearchScope {
  names: string[];
  rooms: string[];
  scenes?: string[];
  calendars?: string[];
}

/**
 * Only general questions may leave the house. A query that mentions a profile, calendar, room or scene name, an e-mail
 * address, a phone number, an IP or a link is refused (the sanitizer would have to change it), as is one that still carries
 * a pseudonym placeholder (a cloud model asked for a search about "RAUM_1").
 */
export function checkSearchQuery(raw: string, scope: SearchScope): SearchQueryCheck {
  const query = raw.replace(/\s+/g, ' ').trim();
  if (query.length < 3) return { ok: false, reason: 'empty' };
  if (/\b(?:PERSON|RAUM)_\d+\b/.test(query)) return { ok: false, reason: 'personal' };
  const sanitizer = createCloudSanitizer(
    { names: [...scope.names, ...(scope.calendars ?? [])], rooms: [...scope.rooms, ...(scope.scenes ?? [])] },
    true
  );
  return sanitizer.clean(query) === query ? { ok: true, query } : { ok: false, reason: 'personal' };
}

const stripTags = (s: string) =>
  s
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();

function hostOf(url: unknown): string {
  try {
    return typeof url === 'string' ? new URL(url).hostname.replace(/^www\./, '') : '';
  } catch {
    return '';
  }
}

function errorKind(e: unknown, signal: AbortSignal, timer: AbortSignal): LlmError {
  if (e instanceof LlmError) return e;
  if (signal.aborted && !timer.aborted) return new LlmError('aborted', 'Abgebrochen.');
  if (timer.aborted) return new LlmError('timeout', 'Zeitüberschreitung bei der Websuche.');
  return new LlmError('network', e instanceof Error ? e.message : 'Netzwerkfehler.');
}

/** `GET {searxng}/search?q=…&format=json`. Throws `LlmError` (timeout, network, http, bad_response, aborted). */
export async function searxngSearch(
  searxngUrl: string,
  query: string,
  signal?: AbortSignal,
  timeoutMs = WEB_SEARCH_TIMEOUT_MS
): Promise<WebSearchResult[]> {
  const base = validateLlmBaseUrl(searxngUrl, false);
  const url = new URL(`${base.toString().replace(/\/+$/, '')}/search`);
  url.searchParams.set('q', query);
  url.searchParams.set('format', 'json');
  url.searchParams.set('language', 'de');
  url.searchParams.set('safesearch', '1');

  if (signal?.aborted) throw new LlmError('aborted', 'Abgebrochen.');
  const timer = new AbortController();
  const timeoutId = setTimeout(() => timer.abort(), timeoutMs);
  const both = signal ? AbortSignal.any([timer.signal, signal]) : timer.signal;
  try {
    const res = await fetch(url, { redirect: 'error', signal: both, headers: { Accept: 'application/json' } });
    if (res.status === 429) throw new LlmError('rate_limited', 'Rate limit.', 429);
    if (!res.ok) throw new LlmError('http', `HTTP ${res.status}`, res.status);
    const text = await res.text();
    if (text.length > MAX_RESPONSE_BYTES) throw new LlmError('bad_response', 'Antwort zu groß.');
    const data = JSON.parse(text) as { results?: Array<{ title?: unknown; content?: unknown; url?: unknown }> };
    const results: WebSearchResult[] = [];
    for (const r of data.results ?? []) {
      const title = typeof r.title === 'string' ? stripTags(r.title).slice(0, 140) : '';
      if (!title) continue;
      results.push({
        title,
        snippet: typeof r.content === 'string' ? stripTags(r.content).slice(0, 300) : '',
        host: hostOf(r.url),
      });
      if (results.length >= WEB_SEARCH_MAX_RESULTS) break;
    }
    return results;
  } catch (e) {
    if (e instanceof SyntaxError) throw new LlmError('bad_response', 'Antwort ist kein JSON.');
    throw errorKind(e, both, timer.signal);
  } finally {
    clearTimeout(timeoutId);
  }
}

/** The OpenAI-compatible base (`…/v1beta/openai`) and the native Gemini API share a host; derive the native one. */
export function geminiNativeBase(openAiBase: string): string | null {
  const trimmed = openAiBase.trim().replace(/\/+$/, '');
  return /\/openai$/i.test(trimmed) ? trimmed.replace(/\/openai$/i, '') : null;
}

/**
 * One grounded answer through Gemini's `google_search` tool (native `generateContent`; the key travels in a header,
 * never in the URL). The caller passes an already sanitized question. Throws `LlmError`.
 */
export async function geminiGroundedAnswer(
  s: AgentSettings,
  question: string,
  signal?: AbortSignal
): Promise<string> {
  const native = geminiNativeBase(s.geminiBaseUrl);
  if (!native) throw new LlmError('config', 'Grounding braucht die Gemini-Standardadresse.');
  validateLlmBaseUrl(native, true);
  if (signal?.aborted) throw new LlmError('aborted', 'Abgebrochen.');
  const timer = new AbortController();
  const timeoutId = setTimeout(() => timer.abort(), Math.max(s.geminiTimeoutMs, 6_000));
  const both = signal ? AbortSignal.any([timer.signal, signal]) : timer.signal;
  try {
    const res = await fetch(`${native}/models/${encodeURIComponent(s.geminiModel)}:generateContent`, {
      method: 'POST',
      redirect: 'error',
      signal: both,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': s.geminiApiKey },
      body: JSON.stringify({
        systemInstruction: {
          parts: [
            {
              text: 'Antworte auf Deutsch in höchstens drei kurzen Sätzen, ohne Markdown, Aufzählung oder Links. Nutze die Websuche für aktuelle Fakten.',
            },
          ],
        },
        contents: [{ role: 'user', parts: [{ text: question }] }],
        tools: [{ google_search: {} }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 300 },
      }),
    });
    if (res.status === 429) throw new LlmError('rate_limited', 'Rate limit.', 429);
    if (!res.ok) throw new LlmError('http', `HTTP ${res.status}`, res.status);
    const data = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: unknown }> } }> };
    const text = (data.candidates?.[0]?.content?.parts ?? [])
      .map((p) => (typeof p.text === 'string' ? p.text : ''))
      .join(' ')
      .trim();
    if (!text) throw new LlmError('bad_response', 'Leere Antwort.');
    return text;
  } catch (e) {
    if (e instanceof SyntaxError) throw new LlmError('bad_response', 'Antwort ist kein JSON.');
    throw errorKind(e, both, timer.signal);
  } finally {
    clearTimeout(timeoutId);
  }
}
