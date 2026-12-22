import http from 'node:http';
import type { AddressInfo } from 'node:net';

/** What the mock answers to one chat request. */
export interface MockLlmReply {
  /** Wait this long before answering (to provoke the client timeout). */
  delayMs?: number;
  /** Default 200. 429 simulates a rate limit. */
  status?: number;
  /** The assistant message. */
  content?: string;
  /** Message of the error body (status 400 and above). */
  errorMessage?: string;
}

export interface MockLlmRequest {
  url: string;
  authorization: string;
  body: { model?: string; messages?: Array<{ role: string; content: string }>; response_format?: unknown };
}

/** Local stand-in for an OpenAI-compatible `/chat/completions` endpoint (Ollama or Gemini). Never the real ones. */
export interface MockLlm {
  /** Ends with `/v1`, like the default Ollama base URL. */
  baseUrl: string;
  requests: MockLlmRequest[];
  /** Requests the client gave up on (timeout or abort) before the mock answered. */
  abandoned: number;
  handler: (request: MockLlmRequest, index: number) => MockLlmReply;
  stop: () => Promise<void>;
}

export async function startMockLlm(handler?: MockLlm['handler']): Promise<MockLlm> {
  const mock: MockLlm = {
    baseUrl: '',
    requests: [],
    abandoned: 0,
    handler: handler ?? (() => ({ content: '{"type":"none"}' })),
    stop: async () => {},
  };
  const sockets = new Set<import('node:net').Socket>();
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      let body: MockLlmRequest['body'] = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      } catch {
        /* keep empty */
      }
      const entry: MockLlmRequest = { url: req.url ?? '', authorization: String(req.headers.authorization ?? ''), body };
      const index = mock.requests.push(entry) - 1;
      const reply = mock.handler(entry, index);
      let answered = false;
      res.on('close', () => {
        if (!answered) mock.abandoned += 1;
      });
      setTimeout(() => {
        if (res.destroyed || res.writableEnded) return;
        answered = true;
        res.writeHead(reply.status ?? 200, { 'Content-Type': 'application/json' });
        res.end(
          (reply.status ?? 200) >= 400
            ? JSON.stringify({ error: { message: reply.errorMessage ?? 'mock error' } })
            : JSON.stringify({ choices: [{ message: { role: 'assistant', content: reply.content ?? '' } }] })
        );
      }, reply.delayMs ?? 0);
    });
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  mock.baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  mock.stop = () =>
    new Promise<void>((resolve) => {
      for (const s of sockets) s.destroy();
      server.close(() => resolve());
    });
  return mock;
}
