/**
 * The one Philips Hue CLIP v2 EventStream client of the server (`/eventstream/clip/v2`).
 *
 * It only moves bytes: connect (with TLS handling for the bridge's self-signed certificate), parse the SSE
 * framing, hand the decoded event containers to `onEvents`, and reconnect with backoff. What the events mean is
 * decided in `hueEvents.ts`; what happens after a (re)connect is the caller's `onConnected` (a full resync).
 */
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';

/** One entry of the `data:` array the bridge sends: a container with a creation/update/delete time and its data. */
export interface HueEventContainer {
  type: 'add' | 'update' | 'delete' | 'error' | string;
  id?: string;
  creationtime?: string;
  data?: HueResource[];
}

/** A v2 resource as the stream (and `/clip/v2/resource/*`) sends it. Only the parts we read are typed. */
export interface HueResource {
  id: string;
  id_v1?: string;
  type: string;
  metadata?: { name?: string; archetype?: string };
  group?: { rid: string; rtype: string };
  actions?: Array<{ target?: { rid: string; rtype: string } }>;
  children?: Array<{ rid: string; rtype: string }>;
  services?: Array<{ rid: string; rtype: string }>;
  owner?: { rid: string; rtype: string };
  [key: string]: unknown;
}

export const SSE_BUFFER_LIMIT = 1_048_576;

/**
 * Incremental SSE parser: events end at a blank line, lines starting with `:` (keep-alive) are ignored, a chunk
 * may end anywhere (also inside a multi-byte character, so feed it decoded strings from a `StringDecoder`
 * stream), several `data:` lines of one event are joined by `\n`.
 */
export function createSseParser(onMessage: (data: string, id?: string) => void) {
  let buffer = '';
  return {
    push(chunk: string): void {
      buffer += chunk.replace(/\r\n?/g, '\n');
      if (buffer.length > SSE_BUFFER_LIMIT) {
        // A frame that never ends: drop it rather than grow without bound
        buffer = '';
        return;
      }
      let end = buffer.indexOf('\n\n');
      while (end !== -1) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data: string[] = [];
        let id: string | undefined;
        for (const line of block.split('\n')) {
          if (!line || line.startsWith(':')) continue;
          const colon = line.indexOf(':');
          const field = colon === -1 ? line : line.slice(0, colon);
          let value = colon === -1 ? '' : line.slice(colon + 1);
          if (value.startsWith(' ')) value = value.slice(1);
          if (field === 'data') data.push(value);
          else if (field === 'id') id = value;
        }
        if (data.length > 0) onMessage(data.join('\n'), id);
        end = buffer.indexOf('\n\n');
      }
    },
    reset(): void {
      buffer = '';
    },
  };
}

/** Decodes one SSE `data:` payload into event containers; anything that is not an array of objects is dropped. */
export function parseHueEventData(data: string): HueEventContainer[] {
  try {
    const parsed: unknown = JSON.parse(data);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((c): c is HueEventContainer => Boolean(c) && typeof c === 'object' && typeof (c as HueEventContainer).type === 'string');
  } catch {
    return [];
  }
}

export type HueTlsMode = 'insecure' | 'ca' | 'strict';

export interface HueTlsOptions {
  rejectUnauthorized: boolean;
  ca?: Buffer;
  checkServerIdentity?: () => undefined;
}

/**
 * TLS for the bridge, from the environment (the bridge's certificate is self-signed and names its bridge id, not its IP):
 *   `ONEHOME_HUE_TLS=insecure` (default, as before: LAN target, certificate not checked)
 *   `ONEHOME_HUE_TLS=ca` with `ONEHOME_HUE_CA_FILE=<path to the bridge/Signify root PEM>`: the chain is checked against
 *      that file, the host name is not (it is an IP)
 *   `ONEHOME_HUE_TLS=strict`: normal verification against the system store (public CA or a trusted bridge proxy)
 * A `ca` mode without a readable file falls back to `insecure` and says so through `warn`.
 */
export function resolveHueTls(env: NodeJS.ProcessEnv = process.env, warn: (msg: string) => void = () => {}): HueTlsOptions {
  const mode = (env.ONEHOME_HUE_TLS ?? 'insecure').trim().toLowerCase();
  if (mode === 'strict') return { rejectUnauthorized: true };
  if (mode === 'ca') {
    const file = env.ONEHOME_HUE_CA_FILE?.trim();
    if (file) {
      try {
        return { rejectUnauthorized: true, ca: fs.readFileSync(file), checkServerIdentity: () => undefined };
      } catch {
        warn(`ONEHOME_HUE_CA_FILE ist nicht lesbar (${file}); das Bridge-Zertifikat wird nicht geprüft.`);
      }
    } else {
      warn('ONEHOME_HUE_TLS=ca braucht ONEHOME_HUE_CA_FILE; das Bridge-Zertifikat wird nicht geprüft.');
    }
  }
  return { rejectUnauthorized: false };
}

/**
 * Base URL of the bridge's v2 API. `ONEHOME_HUE_V2_BASE` (only tests and test instances with a local mock) replaces it;
 * a bridge address with a port (`ip:port`) keeps it.
 */
export function hueV2Base(bridgeIp: string, env: NodeJS.ProcessEnv = process.env): URL {
  const override = env.ONEHOME_HUE_V2_BASE?.trim();
  if (override) return new URL(override);
  return new URL(`https://${bridgeIp.trim()}`);
}

export interface HueEventStreamOptions {
  bridgeIp: string;
  apiKey: string;
  /** Decoded event containers, in the order the bridge sent them. */
  onEvents: (events: HueEventContainer[]) => void;
  /** Every time the stream is open (first connect and each reconnect): the moment for a full resync. */
  onConnected: () => void;
  onDisconnected?: (reason: string) => void;
  tls?: HueTlsOptions;
  env?: NodeJS.ProcessEnv;
  /** First delay, doubled up to `maxBackoffMs`, with up to 25 % jitter. */
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  random?: () => number;
}

export interface HueEventStream {
  stop: () => void;
}

export function startHueEventStream(opts: HueEventStreamOptions): HueEventStream {
  const env = opts.env ?? process.env;
  const base = hueV2Base(opts.bridgeIp, env);
  const tls = opts.tls ?? resolveHueTls(env);
  const baseBackoff = opts.baseBackoffMs ?? 2_000;
  const maxBackoff = opts.maxBackoffMs ?? 30_000;
  const random = opts.random ?? Math.random;

  let stopped = false;
  let activeReq: http.ClientRequest | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let backoff = baseBackoff;
  let attempt = 0;

  const parser = createSseParser((data) => {
    if (stopped) return;
    const events = parseHueEventData(data);
    if (events.length > 0) opts.onEvents(events);
  });

  const scheduleReconnect = (reason: string) => {
    if (stopped) return;
    activeReq = null;
    parser.reset();
    opts.onDisconnected?.(reason);
    if (reconnectTimer) return;
    const delay = Math.round(backoff * (1 + random() * 0.25));
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
    backoff = Math.min(maxBackoff, backoff * 2);
  };

  const connect = () => {
    if (stopped) return;
    attempt += 1;
    const secure = base.protocol === 'https:';
    const requester = secure ? https : http;
    let settled = false;
    const fail = (reason: string) => {
      if (settled) return;
      settled = true;
      scheduleReconnect(reason);
    };
    try {
      const req = requester.request(
        {
          hostname: base.hostname,
          port: base.port ? Number(base.port) : secure ? 443 : 80,
          path: '/eventstream/clip/v2',
          method: 'GET',
          ...(secure ? tls : {}),
          headers: {
            'hue-application-key': opts.apiKey.trim(),
            Accept: 'text/event-stream',
            'Cache-Control': 'no-cache',
          },
        },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            fail(`HTTP ${res.statusCode}`);
            return;
          }
          // A good connection resets the backoff only once it is open, never for the attempt alone
          backoff = baseBackoff;
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => {
            if (!stopped) parser.push(chunk);
          });
          res.on('end', () => fail('stream ended'));
          res.on('error', (e) => fail(e.message));
          res.on('close', () => fail('stream closed'));
          opts.onConnected();
        }
      );
      // A bridge that accepts the socket and then says nothing is no stream: keep-alives come every ~30 s
      req.setTimeout(90_000, () => req.destroy(new Error('stream idle timeout')));
      req.on('error', (e) => fail(e.message));
      req.end();
      activeReq = req;
    } catch (e) {
      fail(e instanceof Error ? e.message : 'connect failed');
    }
  };

  connect();

  return {
    stop() {
      stopped = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = null;
      try {
        activeReq?.destroy();
      } catch {
        /* already gone */
      }
      activeReq = null;
      parser.reset();
    },
  };
}

/** `GET /clip/v2/resource/<type>` with the same TLS rules; resolves with `[]` on any problem (best effort). */
export async function fetchHueV2Resources(
  bridgeIp: string,
  apiKey: string,
  type: string,
  opts: { tls?: HueTlsOptions; env?: NodeJS.ProcessEnv; timeoutMs?: number } = {}
): Promise<HueResource[]> {
  const env = opts.env ?? process.env;
  const base = hueV2Base(bridgeIp, env);
  const tls = opts.tls ?? resolveHueTls(env);
  const secure = base.protocol === 'https:';
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: HueResource[]) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    try {
      const req = (secure ? https : http).request(
        {
          hostname: base.hostname,
          port: base.port ? Number(base.port) : secure ? 443 : 80,
          path: `/clip/v2/resource/${type}`,
          method: 'GET',
          ...(secure ? tls : {}),
          headers: { 'hue-application-key': apiKey.trim(), Accept: 'application/json' },
        },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            finish([]);
            return;
          }
          let raw = '';
          res.setEncoding('utf8');
          res.on('data', (c: string) => {
            raw += c;
            if (raw.length > 8_000_000) req.destroy();
          });
          res.on('end', () => {
            try {
              const body = JSON.parse(raw) as { data?: HueResource[] };
              finish(Array.isArray(body.data) ? body.data : []);
            } catch {
              finish([]);
            }
          });
          res.on('error', () => finish([]));
        }
      );
      req.setTimeout(opts.timeoutMs ?? 4_000, () => req.destroy());
      req.on('error', () => finish([]));
      req.end();
    } catch {
      finish([]);
    }
  });
}
