import type { WallDisplayErrorCode, WallDisplayStatus, WallDisplayVisibility } from '../shared/wallDisplay';

/** Client for the wall display (Fully Kiosk) endpoints. The server decides everything; no host or password is sent for control. */

export interface WallDisplayCallResult {
  ok: boolean;
  status: number;
  code?: WallDisplayErrorCode;
  error?: string;
}

export interface WallDisplayStatusResult extends WallDisplayCallResult {
  enabled?: boolean;
  visibility?: WallDisplayVisibility;
  device?: WallDisplayStatus;
}

async function readJson<T extends object>(res: Response): Promise<T & { ok?: boolean; code?: WallDisplayErrorCode; error?: string }> {
  return ((await res.json().catch(() => ({}))) as T) as T & { ok?: boolean; code?: WallDisplayErrorCode; error?: string };
}

const JSON_HEADERS = { 'Content-Type': 'application/json' };

/** 403 means "not allowed": the caller shows nothing at all. */
export async function fetchWallDisplayStatus(): Promise<WallDisplayStatusResult> {
  const res = await fetch('/api/display/status').catch(() => null);
  if (!res) return { ok: false, status: 0, code: 'unreachable' };
  const body = await readJson<{ enabled?: boolean; visibility?: WallDisplayVisibility; status?: WallDisplayStatus }>(res);
  return {
    ok: res.ok && body.ok === true,
    status: res.status,
    code: body.code,
    error: body.error,
    enabled: body.enabled,
    visibility: body.visibility,
    device: body.status,
  };
}

async function post(path: string, payload: object): Promise<WallDisplayCallResult> {
  const res = await fetch(path, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) }).catch(() => null);
  if (!res) return { ok: false, status: 0, code: 'unreachable' };
  const body = await readJson<object>(res);
  return { ok: res.ok && body.ok === true, status: res.status, code: body.code, error: body.error };
}

export const setWallDisplayScreen = (on: boolean) => post('/api/display/screen', { on });
/** Sleep mode of the wall display: `true` = sleep now (screenOff), `false` = woken (screenOn). 409 = not configured, ignore. */
export const setWallDisplaySleep = (active: boolean) => post('/api/display/sleep', { active });
export const setWallDisplayBrightness = (value: number) => post('/api/display/brightness', { value });

export interface WallDisplayConfigInput {
  enabled: boolean;
  host: string;
  port: number;
  visibility: WallDisplayVisibility;
  /** Empty or missing keeps the stored password. */
  password?: string;
  clearPassword?: boolean;
}

/** Admin session + step-up (the fetch wrapper asks for the password/PIN and repeats the request). */
export async function saveWallDisplayConfig(
  input: WallDisplayConfigInput
): Promise<WallDisplayCallResult & { passwordSet?: boolean }> {
  const res = await fetch('/api/display/config', { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(input) }).catch(() => null);
  if (!res) return { ok: false, status: 0, code: 'unreachable' };
  const body = await readJson<{ passwordSet?: boolean }>(res);
  return { ok: res.ok && body.ok === true, status: res.status, code: body.code, error: body.error, passwordSet: body.passwordSet };
}

export async function testWallDisplay(input: {
  host: string;
  port: number;
  password?: string;
}): Promise<WallDisplayCallResult & { device?: WallDisplayStatus }> {
  const res = await fetch('/api/display/test', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(input) }).catch(() => null);
  if (!res) return { ok: false, status: 0, code: 'unreachable' };
  const body = await readJson<{ status?: WallDisplayStatus }>(res);
  return { ok: res.ok && body.ok === true, status: res.status, code: body.code, error: body.error, device: body.status };
}

/** Plain-language message per error code. */
export function wallDisplayErrorText(code: WallDisplayErrorCode | undefined, lang: 'de' | 'en'): string {
  const de = lang === 'de';
  switch (code) {
    case 'timeout':
      return de ? 'Wanddisplay antwortet nicht (Zeitüberschreitung).' : 'Wall display did not answer in time.';
    case 'unreachable':
      return de ? 'Wanddisplay nicht erreichbar.' : 'Wall display not reachable.';
    case 'bad_password':
      return de ? 'Fully-Kiosk-Passwort wurde abgelehnt.' : 'Fully Kiosk password was rejected.';
    case 'bad_response':
      return de ? 'Unerwartete Antwort vom Wanddisplay.' : 'Unexpected answer from the wall display.';
    case 'invalid_host':
      return de ? 'Host ungültig.' : 'Host is not valid.';
    case 'not_configured':
      return de ? 'Host oder Passwort fehlt.' : 'Host or password is missing.';
    case 'disabled':
      return de ? 'Wanddisplay-Steuerung ist aus.' : 'Wall display control is off.';
    default:
      return de ? 'Aktion fehlgeschlagen.' : 'Action failed.';
  }
}
