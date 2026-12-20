import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanSpokenAnswer, normalizeAgentSettings, parseAgentIntent } from '../../shared/agent';
import { buildIntentMessages } from '../../server/lib/agent/prompts';
import {
  checkSearchQuery,
  geminiNativeBase,
  searxngSearch,
  webSearchBackend,
} from '../../server/lib/agent/webSearch';

const scope = { names: ['Paula', 'Max & Ben'], rooms: ['Wohnzimmer'], scenes: ['Abend'], calendars: ['Familie'] };

describe('chat / web_search intents', () => {
  it('chat needs text, web_search needs a real query', () => {
    expect(parseAgentIntent({ type: 'chat', text: '  Der Everest ist 8849 Meter hoch. ' })).toEqual({
      type: 'chat',
      text: 'Der Everest ist 8849 Meter hoch.',
    });
    expect(parseAgentIntent({ type: 'chat', text: '   ' })).toBeNull();
    expect(parseAgentIntent({ type: 'chat' })).toBeNull();
    expect(parseAgentIntent({ type: 'web_search', query: ' Champions   League Ergebnis ' })).toEqual({
      type: 'web_search',
      query: 'Champions League Ergebnis',
    });
    expect(parseAgentIntent({ type: 'web_search', query: 'ab' })).toBeNull();
    expect(parseAgentIntent({ type: 'web_search', query: 5 })).toBeNull();
  });
});

describe('cleanSpokenAnswer', () => {
  it('removes markdown, links and emojis', () => {
    expect(cleanSpokenAnswer('**Wichtig:** Siehe [hier](https://x.de) oder https://y.de 😀 `code`')).toBe(
      'Wichtig: Siehe hier oder code'
    );
    expect(cleanSpokenAnswer('- eins\n- zwei\n1. drei')).toBe('eins zwei drei');
    expect(cleanSpokenAnswer('```js\nalert(1)\n```Fertig.')).toBe('Fertig.');
  });

  it('keeps at most three sentences and 350 characters', () => {
    expect(cleanSpokenAnswer('Eins. Zwei. Drei. Vier. Fünf.')).toBe('Eins. Zwei. Drei.');
    const long = cleanSpokenAnswer(`${'Wort '.repeat(120)}Ende.`);
    expect(long.length).toBeLessThanOrEqual(350);
    expect(cleanSpokenAnswer('x'.repeat(900)).length).toBeLessThanOrEqual(350);
  });

  it('does not cut inside a domain or a number', () => {
    expect(cleanSpokenAnswer('Laut beispiel.de: Der Berg ist 8.849 Meter hoch. Zweiter Satz.')).toBe(
      'Laut beispiel.de: Der Berg ist 8.849 Meter hoch. Zweiter Satz.'
    );
  });

  it('is empty when nothing speakable is left', () => {
    expect(cleanSpokenAnswer('  ```a``` ')).toBe('');
    expect(cleanSpokenAnswer('https://nur-ein-link.de')).toBe('');
  });
});

describe('web search gate', () => {
  const on = normalizeAgentSettings({ webSearchEnabled: true, searxngUrl: 'http://127.0.0.1:8080' });

  it('is off by default, off without a backend, and off through the environment', () => {
    expect(webSearchBackend(normalizeAgentSettings({}), {})).toBeNull();
    expect(webSearchBackend(normalizeAgentSettings({ webSearchEnabled: true }), {})).toBeNull();
    expect(webSearchBackend(on, {})).toBe('searxng');
    expect(webSearchBackend(on, { ONEHOME_AGENT_WEBSEARCH: '0' })).toBeNull();
  });

  it('grounding is the backend only without SearXNG and with a key', () => {
    const g = { webSearchEnabled: true, geminiGrounding: true };
    expect(webSearchBackend(normalizeAgentSettings(g), {})).toBeNull();
    expect(webSearchBackend(normalizeAgentSettings({ ...g, geminiApiKey: 'k' }), {})).toBe('gemini_grounding');
    expect(webSearchBackend(normalizeAgentSettings({ ...g, geminiApiKey: 'k', searxngUrl: 'http://s' }), {})).toBe('searxng');
  });

  it('lets general questions through', () => {
    expect(checkSearchQuery('Wer hat gestern die Champions League gewonnen', scope)).toEqual({
      ok: true,
      query: 'Wer hat gestern die Champions League gewonnen',
    });
  });

  it('refuses names, rooms, scenes, calendars, addresses, numbers, links and placeholders', () => {
    for (const q of [
      'Was macht Paula heute',
      'Licht im Wohnzimmer Hilfe',
      'Szene Abend einstellen',
      'Kalender Familie Termine',
      'Wer ist max@example.com',
      'Wo liegt 192.168.1.20',
      'Rufnummer +49 30 123456789 suchen',
      'Seite https://geheim.example.de lesen',
      'Wetter in RAUM_1',
      'Was ist PERSON_2',
    ]) {
      expect(checkSearchQuery(q, scope), q).toMatchObject({ ok: false, reason: 'personal' });
    }
    expect(checkSearchQuery('ab', scope)).toMatchObject({ ok: false, reason: 'empty' });
  });
});

describe('prompts', () => {
  const ctx = { nowLabel: 'x', rooms: [], stations: [], calendars: [] };
  it('offers web_search only when the server would run it, chat always', () => {
    const off = buildIntentMessages('Hallo', ctx)[0].content;
    expect(off).toContain('"type":"chat"');
    expect(off).not.toContain('web_search');
    const on = buildIntentMessages('Hallo', { ...ctx, webSearch: true })[0].content;
    expect(on).toContain('"type":"web_search"');
  });
});

describe('searxngSearch', () => {
  let server: http.Server | null = null;
  afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

  const start = async (handler: http.RequestListener) => {
    server = http.createServer(handler);
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };

  it('asks for json, strips markup, keeps four hits at most', async () => {
    let seen = '';
    const base = await start((req, res) => {
      seen = req.url ?? '';
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          results: Array.from({ length: 7 }, (_, i) => ({
            title: `<b>Titel ${i}</b>`,
            content: `Text &amp; <i>Inhalt</i> ${i}`,
            url: `https://www.beispiel${i}.de/a`,
          })),
        })
      );
    });
    const hits = await searxngSearch(base, 'Everest Höhe');
    expect(seen).toContain('format=json');
    expect(seen).toContain('q=Everest');
    expect(hits).toHaveLength(4);
    expect(hits[0]).toEqual({ title: 'Titel 0', snippet: 'Text & Inhalt 0', host: 'beispiel0.de' });
  });

  it('turns a timeout, an HTTP error and bad JSON into LlmErrors', async () => {
    const slow = await start(() => {});
    await expect(searxngSearch(slow, 'abc def', undefined, 80)).rejects.toMatchObject({ kind: 'timeout' });
    await new Promise<void>((r) => server!.close(() => r()));
    server = null;
    const bad = await start((_q, res) => res.writeHead(500).end());
    await expect(searxngSearch(bad, 'abc def')).rejects.toMatchObject({ kind: 'http' });
    await new Promise<void>((r) => server!.close(() => r()));
    const junk = await start((_q, res) => res.end('nope'));
    await expect(searxngSearch(junk, 'abc def')).rejects.toMatchObject({ kind: 'bad_response' });
  });

  it('follows no redirect (a search instance may not send the query elsewhere)', async () => {
    const base = await start((_q, res) => res.writeHead(302, { Location: 'http://127.0.0.1:1/x' }).end());
    await expect(searxngSearch(base, 'abc def')).rejects.toBeTruthy();
  });
});

describe('Gemini grounding address', () => {
  it('derives the native API from the OpenAI-compatible base, nothing else', () => {
    expect(geminiNativeBase('https://generativelanguage.googleapis.com/v1beta/openai/')).toBe(
      'https://generativelanguage.googleapis.com/v1beta'
    );
    expect(geminiNativeBase('https://example.com/v1')).toBeNull();
  });
});
