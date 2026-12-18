import type { FamilyProfile } from './types.js';

/**
 * Wall display control through the Fully Kiosk Browser remote admin API (Android wall display only).
 * Everything here is shared by server and UI; the password never appears in a shared type that a client reads.
 */

/** `wall_only`: control only on the wall display itself; `remote_all`: also as a remote on other devices. */
export type WallDisplayVisibility = 'wall_only' | 'remote_all';

export interface WallDisplaySettings {
  enabled: boolean;
  /** IP or host name of the wall display in the LAN. */
  host: string;
  port: number;
  /** Remote admin password. Server only: never sent to any client. */
  password: string;
  visibility: WallDisplayVisibility;
}

export const DEFAULT_WALL_DISPLAY: WallDisplaySettings = {
  enabled: false,
  host: '',
  port: 2323,
  password: '',
  visibility: 'wall_only',
};

export type WallDisplayErrorCode =
  | 'disabled'
  | 'not_configured'
  | 'invalid_host'
  | 'timeout'
  | 'unreachable'
  | 'bad_password'
  | 'bad_response';

export interface WallDisplayStatus {
  screenOn: boolean | null;
  /** 0..255 */
  brightness: number | null;
  /** 0..100 */
  battery: number | null;
}

/** What a client may know about the integration after a successful, authorised status call. */
export interface WallDisplayStatusResponse {
  ok: true;
  enabled: boolean;
  visibility: WallDisplayVisibility;
  status?: WallDisplayStatus;
}

export function normalizeWallDisplay(raw: unknown): WallDisplaySettings {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const port = Number(o.port);
  return {
    enabled: o.enabled === true,
    host: typeof o.host === 'string' ? o.host.trim() : '',
    port: Number.isInteger(port) && port >= 1 && port <= 65535 ? port : DEFAULT_WALL_DISPLAY.port,
    password: typeof o.password === 'string' ? o.password : '',
    visibility: o.visibility === 'remote_all' ? 'remote_all' : 'wall_only',
  };
}

/**
 * Who may switch the wall display: the admin session, or a signed-in `admin`/`parent` profile.
 * A profile without PIN has already been reduced to `member` by the server (`restrictPinlessProfile`),
 * children and guests never qualify.
 */
export function canControlWallDisplay(profile: FamilyProfile | null | undefined, isAdminSession: boolean): boolean {
  if (isAdminSession) return true;
  return profile?.role === 'admin' || profile?.role === 'parent';
}

/** Fully Kiosk Browser announces itself in the user agent ("FullyKioskBrowser"/"Fully"). */
export function isFullyKioskUserAgent(userAgent: string | undefined | null): boolean {
  return /\bfully(kiosk)?\b/i.test(userAgent ?? '') || /FullyKioskBrowser/i.test(userAgent ?? '');
}

/**
 * Where the control is shown. Always requires the right to control it and an enabled integration;
 * `wall_only` additionally needs the wall display itself (kiosk mode or the Fully user agent).
 */
export function shouldShowWallDisplayControl(input: {
  allowed: boolean;
  enabled: boolean;
  visibility: WallDisplayVisibility;
  kioskMode: boolean;
  userAgent?: string | null;
}): boolean {
  if (!input.allowed || !input.enabled) return false;
  if (input.visibility === 'remote_all') return true;
  return input.kioskMode || isFullyKioskUserAgent(input.userAgent);
}

/** Brightness 0..255 as an integer, otherwise `null`. */
export function parseBrightness(value: unknown): number | null {
  const n = typeof value === 'string' && /^\d{1,3}$/.test(value.trim()) ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > 255) return null;
  return n;
}
