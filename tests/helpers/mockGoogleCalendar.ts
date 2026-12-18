import http from 'node:http';
import type { AddressInfo } from 'node:net';

/** Local stand-in for the Google Calendar v3 API (events only). Never the real Google. */
export interface MockGoogleCalendar {
  baseUrl: string;
  /** Calendar IDs that received an event, newest last. */
  created: string[];
  stop: () => Promise<void>;
}

export async function startMockGoogleCalendar(): Promise<MockGoogleCalendar> {
  const mock: MockGoogleCalendar = { baseUrl: '', created: [], stop: async () => {} };
  const sockets = new Set<import('node:net').Socket>();
  const server = http.createServer((req, res) => {
    const match = /^\/calendars\/([^/]+)\/events/.exec(req.url ?? '');
    res.setHeader('Content-Type', 'application/json');
    if (!match) {
      res.writeHead(404);
      res.end(JSON.stringify({ error: { message: 'not found' } }));
      return;
    }
    if (req.method === 'POST') {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        mock.created.push(decodeURIComponent(match[1]));
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>;
        res.writeHead(200);
        res.end(JSON.stringify({ id: `evt-${mock.created.length}`, status: 'confirmed', summary: body.summary, start: body.start, end: body.end }));
      });
      return;
    }
    res.writeHead(200);
    res.end(JSON.stringify({ items: [] }));
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  mock.baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  mock.stop = () =>
    new Promise<void>((resolve) => {
      for (const s of sockets) s.destroy();
      server.close(() => resolve());
    });
  return mock;
}
