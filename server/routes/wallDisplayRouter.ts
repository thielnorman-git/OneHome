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
import { logEvent } from '../logger.js';
import { extractRequestSession } from '../profileStore.js';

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
