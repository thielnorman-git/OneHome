import type { WallDisplayErrorCode, WallDisplaySettings, WallDisplayStatus } from '../../shared/wallDisplay.js';

/** Short, so the UI never hangs on an offline wall display. */
export const FULLY_KIOSK_TIMEOUT_MS = 2800;

export class FullyKioskError extends Error {
  constructor(
    public readonly code: WallDisplayErrorCode,
    message: string
  ) {
    super(message);
  }
}

/** HTTP status the API answers with per error code. */
export function wallDisplayHttpStatus(code: WallDisplayErrorCode): number {
  switch (code) {
    case 'disabled':
    case 'not_configured':
      return 409;
    case 'invalid_host':
      return 400;
    case 'timeout':
      return 504;
    default:
      return 502;
  }
}

const MESSAGES: Record<WallDisplayErrorCode, string> = {
  disabled: 'Wall display control is switched off.',
  not_configured: 'Wall display host or password is not set.',
  invalid_host: 'The wall display host is not valid.',
  timeout: 'The wall display did not answer in time.',
  unreachable: 'The wall display is not reachable.',
  bad_password: 'The wall display rejected the remote admin password.',
  bad_response: 'The wall display sent an unexpected answer.',
};

export function wallDisplayMessage(code: WallDisplayErrorCode): string {
  return MESSAGES[code];
}

function privateIpv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  // Loopback only for tests and test instances with a local mock
  return a === 127 && process.env.ONEHOME_FULLY_KIOSK_ALLOW_LOOPBACK === '1';
}

/** Host name or IPv4 only; no scheme, path, credentials or port. A literal IP must be a private LAN address. */
export function isValidWallDisplayHost(host: string): boolean {
  const h = host.trim();
  if (!h || h.length > 253) return false;
  if (/^[\d.]+$/.test(h)) return privateIpv4(h);
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i.test(h);
}

type Params = Record<string, string>;

/** One command against the configured display. The password only ever lives in this URL on the server. */
async function call(cfg: WallDisplaySettings, cmd: string, extra: Params = {}): Promise<Record<string, unknown>> {
  if (!cfg.host.trim() || !cfg.password) throw new FullyKioskError('not_configured', MESSAGES.not_configured);
  if (!isValidWallDisplayHost(cfg.host)) throw new FullyKioskError('invalid_host', MESSAGES.invalid_host);
  const query = new URLSearchParams({ cmd, ...extra, password: cfg.password, type: 'json' });
  const url = `http://${cfg.host.trim()}:${cfg.port}/?${query.toString()}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FULLY_KIOSK_TIMEOUT_MS);
  let res: Response;
  let text: string;
  try {
    res = await fetch(url, { signal: controller.signal, redirect: 'manual' });
    text = await res.text();
  } catch (err) {
    if (controller.signal.aborted) throw new FullyKioskError('timeout', MESSAGES.timeout);
    void err;
    throw new FullyKioskError('unreachable', MESSAGES.unreachable);
  } finally {
    clearTimeout(timer);
  }

  if (res.status === 401 || res.status === 403) throw new FullyKioskError('bad_password', MESSAGES.bad_password);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    // Fully answers a wrong password with a plain text/HTML page
    if (/password/i.test(text)) throw new FullyKioskError('bad_password', MESSAGES.bad_password);
    throw new FullyKioskError('bad_response', MESSAGES.bad_response);
  }
  if (!res.ok || !json || typeof json !== 'object' || Array.isArray(json)) {
    throw new FullyKioskError('bad_response', MESSAGES.bad_response);
  }
  const obj = json as Record<string, unknown>;
  if (String(obj.status ?? '').toLowerCase() === 'error') {
    if (/password/i.test(String(obj.statustext ?? ''))) throw new FullyKioskError('bad_password', MESSAGES.bad_password);
    throw new FullyKioskError('bad_response', MESSAGES.bad_response);
  }
  return obj;
}

function num(v: unknown, min: number, max: number): number | null {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : null;
}

export async function fullyDeviceInfo(cfg: WallDisplaySettings): Promise<WallDisplayStatus> {
  const info = await call(cfg, 'deviceInfo');
  const screenOn = typeof info.screenOn === 'boolean' ? info.screenOn : null;
  const brightness = num(info.screenBrightness, 0, 255);
  // A JSON answer without any of the expected fields is not a Fully Kiosk answer
  if (screenOn === null && brightness === null) throw new FullyKioskError('bad_response', MESSAGES.bad_response);
  return { screenOn, brightness, battery: num(info.batteryLevel, 0, 100) };
}

export async function fullySetScreen(cfg: WallDisplaySettings, on: boolean): Promise<void> {
  await call(cfg, on ? 'screenOn' : 'screenOff');
}

/** `value` must already be an integer 0..255. */
export async function fullySetBrightness(cfg: WallDisplaySettings, value: number): Promise<void> {
  await call(cfg, 'setStringSetting', { key: 'screenBrightness', value: String(value) });
}
