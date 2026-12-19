import express from 'express';
import {
  canControlWallDisplay,
  normalizeWallDisplay,
  parseBrightness,
  type WallDisplayErrorCode,
  type WallDisplaySettings,
} from '../../shared/wallDisplay.js';
import { saveSettings } from '../configStore.js';
import type { AppContext } from '../context.js';
import {
  FullyKioskError,
  fullyDeviceInfo,
  fullySetBrightness,
  fullySetScreen,
  isValidWallDisplayHost,
  wallDisplayHttpStatus,
  wallDisplayMessage,
} from '../lib/fullyKiosk.js';
import { createWallDisplaySleep } from '../lib/wallDisplaySleep.js';
import { logEvent } from '../logger.js';
import { extractRequestSession, getDisplayDeviceToken, setDisplayDeviceCookie } from '../profileStore.js';

interface Deps {
  requireAdminProfile: (req: express.Request, res: express.Response) => boolean;
  requireStepUp: (req: express.Request, res: express.Response) => boolean;
}

/**
 * Wall display (Fully Kiosk Browser, Android) remote control. All calls leave from this server against the
 * stored admin configuration only: no host, port or password ever comes from a control request.
 * Control: admin session or a signed-in admin/parent profile (never guests, never children).
 * Configuration: admin session plus step-up.
 */
export function createWallDisplayRouter(ctx: AppContext, { requireAdminProfile, requireStepUp }: Deps) {
  const { state, sessionAuth } = ctx;
  const router = express.Router();

  // Schedule + button share one state machine; it commands the display only when the sleep state changes
  const sleep = createWallDisplaySleep({
    getSchedule: () => state.settings.dashboardPrefs?.kioskSleepSchedule,
    getConfig: () => normalizeWallDisplay(state.settings.wallDisplay),
    setScreen: fullySetScreen,
  });
  const tickMs = Number(process.env.ONEHOME_WALL_SLEEP_TICK_MS) > 0 ? Number(process.env.ONEHOME_WALL_SLEEP_TICK_MS) : 20_000;
  setInterval(() => void sleep.tick(), tickMs).unref();

  // ── Pairing: this device becomes the wall display with the read-only "Familie" view ──────────────
  // Only the admin session (plus step-up) pairs or unpairs. The token is a cookie of this one device; it
  // never grants a write right, an admin right or a security module (see `filterSnapshotForProfile`).
  const isHttps = (req: express.Request) => ctx.httpsEnabled || req.secure;

  router.get('/api/display/pairing', (req, res) => {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    res.setHeader('Cache-Control', 'no-store');
    // Whether *this* device is paired is no secret; the number of devices is for the admin only
    res.json({
      paired: Boolean(sessionAuth.isValidDisplayToken?.(getDisplayDeviceToken(req))),
      ...(session.isAdmin ? { devices: ctx.displayDevices.count() } : {}),
    });
  });

  router.post('/api/display/pairing', (req, res) => {
    if (!requireAdminProfile(req, res) || !requireStepUp(req, res)) return;
    setDisplayDeviceCookie(res, ctx.displayDevices.pair(), isHttps(req));
    logEvent('info', 'admin', 'Wall display paired (read-only family view)');
    res.json({ ok: true, paired: true, devices: ctx.displayDevices.count() });
  });

  router.delete('/api/display/pairing', (req, res) => {
    if (!requireAdminProfile(req, res) || !requireStepUp(req, res)) return;
    ctx.displayDevices.revokeAll();
    setDisplayDeviceCookie(res, '', isHttps(req));
    logEvent('info', 'admin', 'All paired wall displays revoked');
    res.json({ ok: true, paired: false, devices: 0 });
  });

  function allowed(req: express.Request): boolean {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    return canControlWallDisplay(session.profile, session.isAdmin);
  }

  function requireController(req: express.Request, res: express.Response): boolean {
    if (allowed(req)) return true;
    res.status(403).json({ ok: false, error: 'Forbidden.' });
    return false;
  }

  function config(): WallDisplaySettings {
    return normalizeWallDisplay(state.settings.wallDisplay);
  }

  function fail(res: express.Response, err: unknown) {
    const code: WallDisplayErrorCode = err instanceof FullyKioskError ? err.code : 'bad_response';
    res.status(wallDisplayHttpStatus(code)).json({ ok: false, code, error: wallDisplayMessage(code) });
  }

  /** The enabled configuration, or an answer for "switched off" (the control request never reaches the display). */
  function enabledConfig(res: express.Response): WallDisplaySettings | null {
    const cfg = config();
    if (!cfg.enabled) {
      res.status(409).json({ ok: false, code: 'disabled', error: wallDisplayMessage('disabled') });
      return null;
    }
    return cfg;
  }

  router.get('/api/display/status', async (req, res) => {
    if (!requireController(req, res)) return;
    const cfg = config();
    if (!cfg.enabled) {
      res.json({ ok: true, enabled: false, visibility: cfg.visibility });
      return;
    }
    try {
      const status = await fullyDeviceInfo(cfg);
      res.json({ ok: true, enabled: true, visibility: cfg.visibility, status });
    } catch (err) {
      fail(res, err);
    }
  });

  router.post('/api/display/screen', async (req, res) => {
    if (!requireController(req, res)) return;
    const on = (req.body as { on?: unknown } | undefined)?.on;
    if (typeof on !== 'boolean') {
      res.status(400).json({ ok: false, error: '`on` must be true or false.' });
      return;
    }
    const cfg = enabledConfig(res);
    if (!cfg) return;
    try {
      await fullySetScreen(cfg, on);
      logEvent('info', 'display', `Wall display ${on ? 'on' : 'off'}`);
      res.json({ ok: true, screenOn: on });
    } catch (err) {
      fail(res, err);
    }
  });

  router.post('/api/display/brightness', async (req, res) => {
    if (!requireController(req, res)) return;
    const raw = (req.body as { value?: unknown } | undefined)?.value;
    const value = parseBrightness(raw);
    if (value === null) {
      res.status(400).json({ ok: false, error: '`value` must be an integer from 0 to 255.' });
      return;
    }
    const cfg = enabledConfig(res);
    if (!cfg) return;
    try {
      await fullySetBrightness(cfg, value);
      res.json({ ok: true, brightness: value });
    } catch (err) {
      fail(res, err);
    }
  });

  /**
   * Sleep mode for the wall display: `active: true` = "Ruhemodus jetzt" (screenOff), `false` = woken up on the wall
   * display (screenOn, then the schedule applies again after the grace period). Without a usable Fully Kiosk
   * configuration it answers 409 and the clients keep to the black overlay.
   */
  /** Pause state of the sleep schedule (only a timestamp; the clients' overlay needs it, guests included). */
  router.get('/api/display/sleep', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, pausedUntil: sleep.state().pausedUntil });
  });

  /** "3 Stunden Ruhe" on/off. Works without Fully Kiosk too (the black overlay honours it). Controllers only. */
  router.post('/api/display/sleep/pause', async (req, res) => {
    if (!requireController(req, res)) return;
    const paused = (req.body as { paused?: unknown } | undefined)?.paused;
    if (typeof paused !== 'boolean') {
      res.status(400).json({ ok: false, error: 'paused must be a boolean.' });
      return;
    }
    await sleep.setPaused(paused);
    res.json({ ok: true, pausedUntil: sleep.state().pausedUntil });
  });

  /**
   * A client reports a running timer, an open recipe or playing music (heartbeat every minute); the schedule then
   * does not switch the display off, plus a short buffer after `active: false`. It never wakes or sleeps by itself
   * beyond what the schedule decision says, and it never beats the manual "Ruhemodus jetzt".
   */
  router.post('/api/display/sleep/inhibit', async (req, res) => {
    const active = (req.body as { active?: unknown } | undefined)?.active;
    if (typeof active !== 'boolean') {
      res.status(400).json({ ok: false, error: 'active must be a boolean.' });
      return;
    }
    await sleep.setInhibited(active);
    res.json({ ok: true });
  });

  router.post('/api/display/sleep', async (req, res) => {
    if (!requireController(req, res)) return;
    const active = (req.body as { active?: unknown } | undefined)?.active;
    if (typeof active !== 'boolean') {
      res.status(400).json({ ok: false, error: '`active` must be true or false.' });
      return;
    }
    if (!enabledConfig(res)) return;
    const outcome = await (active ? sleep.enter() : sleep.wake());
    if (outcome.result === 'error') {
      res.status(wallDisplayHttpStatus(outcome.code)).json({ ok: false, code: outcome.code, error: wallDisplayMessage(outcome.code) });
      return;
    }
    if (outcome.result === 'inactive') {
      res.status(409).json({ ok: false, code: 'not_configured', error: wallDisplayMessage('not_configured') });
      return;
    }
    res.json({ ok: true, sleeping: outcome.sleeping, sent: outcome.result === 'sent' });
  });

  /**
   * Save the configuration (admin session + step-up). An empty or missing `password` keeps the stored one;
   * `clearPassword: true` removes it. The response never contains the password.
   */
  router.put('/api/display/config', async (req, res) => {
    if (!requireAdminProfile(req, res) || !requireStepUp(req, res)) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const current = config();
    const next = normalizeWallDisplay({
      enabled: body.enabled ?? current.enabled,
      host: body.host ?? current.host,
      port: body.port ?? current.port,
      visibility: body.visibility ?? current.visibility,
      password: body.clearPassword === true ? '' : typeof body.password === 'string' && body.password.trim() ? body.password : current.password,
    });
    if (next.host && !isValidWallDisplayHost(next.host)) {
      res.status(400).json({ ok: false, code: 'invalid_host', error: wallDisplayMessage('invalid_host') });
      return;
    }
    if (next.enabled && (!next.host || !next.password)) {
      res.status(400).json({ ok: false, code: 'not_configured', error: wallDisplayMessage('not_configured') });
      return;
    }
    state.settings = await saveSettings({ ...state.settings, wallDisplay: next });
    logEvent('info', 'admin', `Wall display config saved (${next.enabled ? 'on' : 'off'})`);
    res.json({ ok: true, wallDisplay: { ...next, password: '' }, passwordSet: Boolean(next.password) });
  });

  /** "Test connection": `deviceInfo` with the form values; an empty password falls back to the stored one. */
  router.post('/api/display/test', async (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const current = config();
    const cfg = normalizeWallDisplay({
      enabled: true,
      host: typeof body.host === 'string' && body.host.trim() ? body.host : current.host,
      port: body.port ?? current.port,
      visibility: current.visibility,
      password: typeof body.password === 'string' && body.password.trim() ? body.password : current.password,
    });
    try {
      const status = await fullyDeviceInfo(cfg);
      res.json({ ok: true, status });
    } catch (err) {
      fail(res, err);
    }
  });

  return router;
}
