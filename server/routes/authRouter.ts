import express from 'express';
import type { FamilyProfile, IntegrationSettings } from '../../shared/types.js';
import {
  getAdminCookieToken,
  getProfileSessionToken,
  hasValidAdminCookie,
  setSessionCookies,
} from '../profileStore.js';
import type { AdminSessionStore } from '../adminSessions.js';
import type { ProfileSessionStore } from '../profileSessions.js';
import { createPinGuard, type PinGuard } from '../pinGuard.js';
import type { StepUpStore } from '../stepUp.js';
import { ADMIN_PIN_PATTERN } from '../lib/adminPassword.js';
import { clearLogs, getLogs, logEvent } from '../logger.js';

/** There is only one admin password, so all wrong attempts count against this one key. */
const ADMIN_GUARD_KEY = 'admin';
/** The admin PIN is short, so it has its own counter and lock (same series as the PINs). */
const ADMIN_PIN_GUARD_KEY = 'admin-pin';

export interface AuthRouterDeps {
  getSettings: () => IntegrationSettings;
  saveSettings: (next: IntegrationSettings) => Promise<IntegrationSettings>;
  getProfiles: () => FamilyProfile[];
  isHttps: (req: express.Request) => boolean;
  hasAdminPassword: () => boolean;
  verifyAdminPassword: (password: string) => boolean;
  hashAdminPassword: (password: string) => string;
  hasAdminPin: () => boolean;
  verifyAdminPin: (pin: string) => boolean;
  stepUp: StepUpStore;
  isLegacyAdminPasswordHash: (storedHash?: string) => boolean;
  getAdminAutoLogoutMinutes: () => number;
  adminSessions: AdminSessionStore;
  profileSessions: ProfileSessionStore;
  pinGuard: PinGuard;
  /** Verifies a profile PIN (upgrading legacy hashes); false if it is wrong. */
  checkProfilePin: (profileId: string, pin: string) => Promise<boolean>;
  requireAdminProfile: (req: express.Request, res: express.Response) => boolean;
}

export function createAuthRouter(deps: AuthRouterDeps): express.Router {
  const router = express.Router();

  // Every route here only ever reads or ends the session belonging to the request's own cookie.
  const { adminSessions, profileSessions, pinGuard } = deps;
  const isValidAdminToken = (token: string) => adminSessions.isValid(token);
  // Shared by every route that checks the admin password. Locks new attempts only, never sessions.
  const adminGuard = createPinGuard();

  /**
   * Checks the admin password under the attempt limit. Answers the request itself (429 or 401)
   * and returns false if the caller must stop. Synchronous, so parallel requests cannot slip past.
   */
  const checkAdminPassword = (res: express.Response, password: string, wrongMessage: string) => {
    const locked = adminGuard.retryAfterSeconds(ADMIN_GUARD_KEY);
    if (locked > 0) {
      res.setHeader('Retry-After', String(locked));
      res.status(429).json({ ok: false, code: 'admin_locked', error: 'Too many wrong passwords. Try again later.' });
      return false;
    }
    if (!deps.verifyAdminPassword(password)) {
      adminGuard.recordFailure(ADMIN_GUARD_KEY);
      logEvent('warn', 'admin', 'Failed admin password attempt');
      res.status(401).json({ ok: false, error: wrongMessage });
      return false;
    }
    adminGuard.reset(ADMIN_GUARD_KEY);
    return true;
  };

  /**
   * Checks what the caller entered as admin secret: `pin` (if one is set) or `password`. Answers 429/401
   * itself and returns false if the caller must stop. Wrong PINs count against their own lock.
   */
  const checkAdminSecret = (
    res: express.Response,
    body: { password?: unknown; pin?: unknown },
    wrongMessage: string
  ) => {
    const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
    if (!pin) return checkAdminPassword(res, typeof body.password === 'string' ? body.password : '', wrongMessage);
    const locked = adminGuard.retryAfterSeconds(ADMIN_PIN_GUARD_KEY);
    if (locked > 0) {
      res.setHeader('Retry-After', String(locked));
      res.status(429).json({ ok: false, code: 'admin_locked', error: 'Too many wrong PINs. Try again later.' });
      return false;
    }
    if (!deps.hasAdminPin() || !deps.verifyAdminPin(pin)) {
      adminGuard.recordFailure(ADMIN_PIN_GUARD_KEY);
      logEvent('warn', 'admin', 'Failed admin PIN attempt');
      res.status(401).json({ ok: false, error: wrongMessage });
      return false;
    }
    adminGuard.reset(ADMIN_PIN_GUARD_KEY);
    return true;
  };

  /** Issues a session for this device, replacing the one it already held. */
  const unlockSession = async (req: express.Request, res: express.Response) => {
    adminSessions.revoke(getAdminCookieToken(req));
    // The device keeps its profile only if the UI still shows it and it may administrate;
    // otherwise the admin session replaces it.
    const profileToken = getProfileSessionToken(req);
    const profileId = profileSessions.resolve(profileToken);
    const keepProfile =
      Boolean(profileId) &&
      req.headers['x-active-profile-id'] === profileId &&
      Boolean(deps.getProfiles().find((p) => p.id === profileId)?.permissions.canAccessAdmin);
    if (!keepProfile) await profileSessions.revoke(profileToken);
    const adminToken = adminSessions.issue();
    // Signing in with the password or PIN counts as a fresh confirmation
    deps.stepUp.confirm('a', adminToken);
    setSessionCookies(res, keepProfile ? profileToken : '', adminToken, deps.isHttps(req));
  };

  router.get('/api/admin/auth/status', (req, res) => {
    res.json({
      configured: deps.hasAdminPassword(),
      autoLogoutMinutes: deps.getAdminAutoLogoutMinutes(),
      sessionExpired: adminSessions.isExpired(getAdminCookieToken(req)),
      authenticated: hasValidAdminCookie(req, isValidAdminToken),
      pinConfigured: deps.hasAdminPin(),
      stepUpSeconds: Math.max(
        deps.stepUp.secondsLeft('a', getAdminCookieToken(req)),
        deps.stepUp.secondsLeft('p', getProfileSessionToken(req))
      ),
    });
  });

  router.post('/api/admin/auth/heartbeat', (req, res) => {
    const token = getAdminCookieToken(req);
    const alive = adminSessions.isValid(token);
    if (alive) adminSessions.touch(token);
    else adminSessions.revoke(token);
    res.json({ ok: alive, expired: !alive, timeoutMinutes: deps.getAdminAutoLogoutMinutes() });
  });

  /** The profile this device is signed in to, so the UI can notice an ended session. */
  router.get('/api/session/profile', (req, res) => {
    const profileId = profileSessions.resolve(getProfileSessionToken(req)) ?? '';
    res.setHeader('Cache-Control', 'no-store');
    res.json({ profileId });
  });

  router.post('/api/session/profile', async (req, res) => {
    const { profileId, pin } = (req.body ?? {}) as { profileId?: string; pin?: string };
    const cleanId = typeof profileId === 'string' ? profileId.trim() : '';
    const profile = cleanId
      ? deps.getProfiles().find((p) => p.id === cleanId) ?? null
      : null;
    if (cleanId && !profile) {
      res.status(404).json({ ok: false, error: 'Profile not found.' });
      return;
    }
    // Signing in to a PIN-protected profile needs the PIN, unless this device already is that profile
    const previousProfileToken = getProfileSessionToken(req);
    let pinWasChecked = false;
    if (profile?.pinHash && profileSessions.resolve(previousProfileToken) !== profile.id) {
      const locked = pinGuard.retryAfterSeconds(profile.id);
      if (locked > 0) {
        res.setHeader('Retry-After', String(locked));
        res.status(429).json({ ok: false, code: 'pin_locked', error: 'Too many wrong PINs. Try again later.' });
        return;
      }
      const cleanPin = String(pin ?? '').trim();
      if (!cleanPin) {
        res.status(401).json({ ok: false, code: 'pin_required', error: 'PIN required.' });
        return;
      }
      if (!(await deps.checkProfilePin(profile.id, cleanPin))) {
        res.status(401).json({ ok: false, code: 'pin_invalid', error: 'Invalid 4-digit PIN.' });
        return;
      }
      pinWasChecked = true;
    }

    // Only the client that owns an admin session (matching cookie) may keep or end it.
    // Sessions on other devices are never handed out and never touched.
    const token = getAdminCookieToken(req);
    const ownsAdminSession = hasValidAdminCookie(req, isValidAdminToken);
    const keepAdmin = ownsAdminSession && (!profile || profile.permissions.canAccessAdmin);
    if (ownsAdminSession && !keepAdmin) adminSessions.revoke(token);
    await profileSessions.revoke(previousProfileToken);
    const profileToken = profile ? await profileSessions.issue(profile.id) : '';
    // Entering the PIN to sign in counts as a fresh confirmation (profiles without a PIN never get one)
    if (profile?.pinHash && profileToken && pinWasChecked) deps.stepUp.confirm('p', profileToken);
    setSessionCookies(res, profileToken, keepAdmin ? token : '', deps.isHttps(req));
    res.json({ ok: true, profileId: cleanId, isAdmin: keepAdmin });
  });

  router.post('/api/admin/auth/logout', async (req, res) => {
    adminSessions.revoke(getAdminCookieToken(req));
    await profileSessions.revoke(getProfileSessionToken(req));
    setSessionCookies(res, '', '', deps.isHttps(req));
    res.json({ ok: true });
  });

  router.post('/api/admin/auth/unlock', async (req, res) => {
    const { password, pin } = (req.body ?? {}) as { password?: string; pin?: string };
    const pwd = typeof password === 'string' ? password : '';
    const currentSettings = deps.getSettings();

    if (!deps.hasAdminPassword()) {
      if (pwd.trim().length < 4) {
        res.status(400).json({ ok: false, error: 'Password must be at least 4 characters.' });
        return;
      }
      await deps.saveSettings({
        ...currentSettings,
        dashboardPrefs: {
          ...currentSettings.dashboardPrefs,
          adminPasswordHash: deps.hashAdminPassword(pwd),
          adminPin: '',
        },
      });
      await unlockSession(req, res);
      logEvent('info', 'admin', 'Initial admin password configured');
      res.json({ ok: true, configured: true });
      return;
    }

    if (!checkAdminSecret(res, { password: pwd, pin }, 'Invalid admin password or PIN.')) return;

    // Migrate legacy PIN or unsalted SHA-256 hash to salted scrypt automatically
    // (only when the password itself was entered; a PIN sign-in never rewrites the password hash)
    if (
      pwd &&
      ((!currentSettings.dashboardPrefs.adminPasswordHash && currentSettings.dashboardPrefs.adminPin) ||
        deps.isLegacyAdminPasswordHash(currentSettings.dashboardPrefs.adminPasswordHash))
    ) {
      await deps.saveSettings({
        ...currentSettings,
        dashboardPrefs: {
          ...currentSettings.dashboardPrefs,
          adminPasswordHash: deps.hashAdminPassword(pwd),
          adminPin: '',
        },
      });
    }

    await unlockSession(req, res);
    res.json({ ok: true, configured: true });
  });

  /**
   * Fresh confirmation for sensitive actions. With an admin session the admin password or PIN counts;
   * otherwise the signed-in profile confirms with its own PIN. Nothing changes about who the caller is.
   */
  router.post('/api/admin/auth/step-up', async (req, res) => {
    const body = (req.body ?? {}) as { password?: string; pin?: string };
    const adminToken = getAdminCookieToken(req);
    if (adminSessions.isValid(adminToken)) {
      if (!checkAdminSecret(res, body, 'Invalid admin password or PIN.')) return;
      deps.stepUp.confirm('a', adminToken);
      adminSessions.touch(adminToken);
      res.json({ ok: true, stepUpSeconds: deps.stepUp.secondsLeft('a', adminToken) });
      return;
    }
    const profileToken = getProfileSessionToken(req);
    const profileId = profileSessions.resolve(profileToken);
    const profile = profileId ? deps.getProfiles().find((p) => p.id === profileId) : undefined;
    if (!profile?.pinHash) {
      res.status(403).json({ ok: false, code: 'admin_required', error: 'Sign in with a PIN-protected profile first.' });
      return;
    }
    const locked = pinGuard.retryAfterSeconds(profile.id);
    if (locked > 0) {
      res.setHeader('Retry-After', String(locked));
      res.status(429).json({ ok: false, code: 'pin_locked', error: 'Too many wrong PINs. Try again later.' });
      return;
    }
    const cleanPin = typeof body.pin === 'string' ? body.pin.trim() : '';
    if (!cleanPin || !(await deps.checkProfilePin(profile.id, cleanPin))) {
      res.status(401).json({ ok: false, code: 'pin_invalid', error: 'Invalid PIN.' });
      return;
    }
    deps.stepUp.confirm('p', profileToken);
    res.json({ ok: true, stepUpSeconds: deps.stepUp.secondsLeft('p', profileToken) });
  });

  /**
   * Drops this device's step-up confirmation (leaving "Kinderprofile verwalten", entering sleep mode).
   * Always allowed: it only makes the session less privileged.
   */
  router.post('/api/admin/auth/step-up/reset', (req, res) => {
    deps.stepUp.revoke('a', getAdminCookieToken(req));
    deps.stepUp.revoke('p', getProfileSessionToken(req));
    res.json({ ok: true });
  });

  /** Sets (4-8 digits) or removes (`pin: ''`) the admin PIN. Needs the admin session and the password. */
  router.post('/api/admin/auth/pin', async (req, res) => {
    if (!deps.requireAdminProfile(req, res)) return;
    const { currentPassword, pin } = (req.body ?? {}) as { currentPassword?: string; pin?: string };
    const nextPin = typeof pin === 'string' ? pin.trim() : '';
    if (nextPin && !ADMIN_PIN_PATTERN.test(nextPin)) {
      res.status(400).json({ ok: false, error: 'PIN must be 4 to 8 digits.' });
      return;
    }
    if (!checkAdminPassword(res, typeof currentPassword === 'string' ? currentPassword : '', 'Current password is incorrect.')) {
      return;
    }
    const currentSettings = deps.getSettings();
    await deps.saveSettings({
      ...currentSettings,
      dashboardPrefs: {
        ...currentSettings.dashboardPrefs,
        adminPinHash: nextPin ? deps.hashAdminPassword(nextPin) : '',
      },
    });
    // A new PIN ends the admin sessions of all other devices; a wrong PIN counter starts fresh
    adminSessions.revokeOthers(getAdminCookieToken(req));
    adminGuard.reset(ADMIN_PIN_GUARD_KEY);
    logEvent('info', 'admin', nextPin ? 'Admin PIN set' : 'Admin PIN removed');
    res.json({ ok: true, pinConfigured: Boolean(nextPin) });
  });

  router.post('/api/admin/auth/password', async (req, res) => {
    const { currentPassword, newPassword } = (req.body ?? {}) as {
      currentPassword?: string;
      newPassword?: string;
    };
    const nextPwd = typeof newPassword === 'string' ? newPassword : '';
    if (nextPwd.trim().length < 4) {
      res.status(400).json({ ok: false, error: 'New password must be at least 4 characters.' });
      return;
    }
    if (
      deps.hasAdminPassword() &&
      !checkAdminPassword(
        res,
        typeof currentPassword === 'string' ? currentPassword : '',
        'Current password is incorrect.'
      )
    ) {
      return;
    }
    const currentSettings = deps.getSettings();
    await deps.saveSettings({
      ...currentSettings,
      dashboardPrefs: {
        ...currentSettings.dashboardPrefs,
        adminPasswordHash: deps.hashAdminPassword(nextPwd),
        adminPin: '',
      },
    });
    // A new password ends the sessions of all other devices
    adminSessions.revokeOthers(getAdminCookieToken(req));
    logEvent('info', 'admin', 'Admin password updated');
    res.json({ ok: true });
  });

  router.get('/api/admin/logs', (req, res) => {
    if (!deps.requireAdminProfile(req, res)) return;
    res.json({ logs: getLogs() });
  });

  router.delete('/api/admin/logs', (req, res) => {
    if (!deps.requireAdminProfile(req, res)) return;
    clearLogs();
    logEvent('info', 'admin', 'Debug logs cleared');
    res.json({ ok: true, logs: getLogs() });
  });

  return router;
}
