import http from 'node:http';
import type { AddressInfo } from 'node:net';

/** Local stand-in for the Google Calendar v3 API (events only). Never the real Google. */
export interface MockGoogleCalendar {
  baseUrl: string;
  /** Calendar IDs that received an event, newest last. */
  created: string[];
  /** The JSON body of each created event, in the same order as created. */
  createdBodies: Array<Record<string, any>>;
  /** Events the list call returns per calendar ID (Google's own event objects). */
  items: Record<string, Array<Record<string, unknown>>>;
  /** `calendarId/eventId` of every DELETE that reached the mock, newest last (removed from `items`). */
  deleted: string[];
  stop: () => Promise<void>;
}

export async function startMockGoogleCalendar(): Promise<MockGoogleCalendar> {
  const mock: MockGoogleCalendar = { baseUrl: '', created: [], createdBodies: [], items: {}, deleted: [], stop: async () => {} };
  const sockets = new Set<import('node:net').Socket>();
  const server = http.createServer((req, res) => {
    const match = /^\/calendars\/([^/?]+)\/events/.exec(req.url ?? '');
    const del = /^\/calendars\/([^/?]+)\/events\/([^/?]+)/.exec(req.url ?? '');
    if (req.method === 'DELETE' && del) {
      const calId = decodeURIComponent(del[1]);
      const eventId = decodeURIComponent(del[2]);
      mock.deleted.push(`${calId}/${eventId}`);
      const list = mock.items[calId] ?? [];
      const known = list.some((i) => i.id === eventId || i.recurringEventId === eventId);
      // Deleting a series ID removes its occurrences too, like Google does
      mock.items[calId] = list.filter((i) => i.id !== eventId && i.recurringEventId !== eventId);
      res.writeHead(known || eventId !== 'already-gone' ? 204 : 410);
      res.end();
      return;
    }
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
        mock.createdBodies.push(body);
        res.writeHead(200);
        res.end(JSON.stringify({ id: `evt-${mock.created.length}`, status: 'confirmed', summary: body.summary, start: body.start, end: body.end }));
      });
      return;
    }
    res.writeHead(200);
    res.end(JSON.stringify({ items: mock.items[decodeURIComponent(match[1])] ?? [] }));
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
