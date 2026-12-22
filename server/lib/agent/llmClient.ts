/** Minimal OpenAI-compatible `POST {base}/chat/completions` client for Ollama and Gemini. */

export type LlmErrorKind = 'timeout' | 'network' | 'rate_limited' | 'http' | 'bad_response' | 'aborted' | 'config';

export class LlmError extends Error {
  constructor(
    readonly kind: LlmErrorKind,
    message: string,
    readonly status?: number,
    /** Short excerpt of the error body or the network cause, for the log and the connection test; never the key. */
    readonly detail?: string
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmRequest {
  baseUrl: string;
  model: string;
  messages: LlmMessage[];
  timeoutMs: number;
  /** Sent as `Authorization: Bearer`. Only ever to `baseUrl`. */
  apiKey?: string;
  /** Ask for a JSON object (intents). */
  json?: boolean;
  maxTokens?: number;
  /** Aborts the call from outside (agent switched off at runtime). */
  signal?: AbortSignal;
  /** The backend refused `response_format` and the request was repeated without it. */
  onJsonFallback?: () => void;
}

/** One line, bounded, without the key: safe for the log and the admin card. */
function errorExcerpt(text: string, apiKey?: string): string {
  const clean = apiKey ? text.split(apiKey).join('***') : text;
  return clean.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
}

const PRIVATE_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[^.]+)$/i;

/**
 * http(s) only. A key is never sent in clear text across the internet: plain http needs a LAN host
 * (single-label names like `ollama` count as LAN).
 */
export function validateLlmBaseUrl(baseUrl: string, hasKey: boolean): URL {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new LlmError('config', 'Ungültige URL.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new LlmError('config', 'Nur http(s) ist erlaubt.');
  if (hasKey && url.protocol === 'http:' && !PRIVATE_HOST.test(url.hostname)) {
    throw new LlmError('config', 'Ein API-Schlüssel wird nur über https oder im LAN gesendet.');
  }
  return url;
}

/** Sends one chat request and returns the text of the first choice. */
export async function chatCompletion(req: LlmRequest): Promise<string> {
  if (req.signal?.aborted) throw new LlmError('aborted', 'Abgebrochen.');
  const base = validateLlmBaseUrl(req.baseUrl, Boolean(req.apiKey));
  const url = `${base.toString().replace(/\/+$/, '')}/chat/completions`;

  const timer = new AbortController();
  const timeoutId = setTimeout(() => timer.abort(), req.timeoutMs);
  const signal = req.signal ? AbortSignal.any([timer.signal, req.signal]) : timer.signal;

  const send = (jsonMode: boolean) =>
    fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: {
        'Content-Type': 'application/json',
        ...(req.apiKey ? { Authorization: `Bearer ${req.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: req.model,
        messages: req.messages,
        temperature: 0.2,
        stream: false,
        ...(req.maxTokens ? { max_tokens: req.maxTokens } : {}),
        ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
      }),
    });
  const errorBody = async (r: Response) => errorExcerpt(await r.text().catch(() => ''), req.apiKey);

  try {
    let res = await send(Boolean(req.json));
    let detail = res.ok ? '' : await errorBody(res);
    // Some servers (LM Studio) only know `json_schema` or `text`: ask again in plain text, the prompt demands JSON
    // and the answer is parsed and validated anyway. Same deadline for both attempts.
    if (req.json && (res.status === 400 || res.status === 422) && /response_format|json_object|json_schema/i.test(detail)) {
      req.onJsonFallback?.();
      res = await send(false);
      detail = res.ok ? '' : await errorBody(res);
    }
    if (res.status === 429) throw new LlmError('rate_limited', 'Rate limit.', 429, detail);
    if (!res.ok) throw new LlmError('http', `HTTP ${res.status}`, res.status, detail);
    const data = (await res.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) throw new LlmError('bad_response', 'Leere Antwort.');
    return content;
  } catch (e) {
    if (e instanceof LlmError) throw e;
    if (req.signal?.aborted) throw new LlmError('aborted', 'Abgebrochen.');
    if (timer.signal.aborted) throw new LlmError('timeout', `Zeitüberschreitung nach ${req.timeoutMs} ms.`);
    if (e instanceof SyntaxError) throw new LlmError('bad_response', 'Antwort ist kein JSON.');
    // `fetch failed` alone says nothing: the cause names ECONNREFUSED, ENOTFOUND, a redirect, a TLS problem
    const cause = (e as { cause?: { code?: string; message?: string } }).cause;
    throw new LlmError(
      'network',
      e instanceof Error ? e.message : 'Netzwerkfehler.',
      undefined,
      errorExcerpt(cause?.code || cause?.message || '', req.apiKey)
    );
  } finally {
    clearTimeout(timeoutId);
  }
}
