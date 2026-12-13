import express from 'express';
import type { FamilyProfile, IntegrationSettings } from '../../shared/types.js';
import { hasValidAdminCookie, setSessionCookies } from '../profileStore.js';
import { clearLogs, getLogs, logEvent } from '../logger.js';

export interface AuthRouterDeps {
  getSettings: () => IntegrationSettings;
  saveSettings: (next: IntegrationSettings) => Promise<IntegrationSettings>;
  getProfiles: () => FamilyProfile[];
  isHttps: (req: express.Request) => boolean;
  hasAdminPassword: () => boolean;
  verifyAdminPassword: (password: string) => boolean;
  hashAdminPassword: (password: string) => string;
  isLegacyAdminPasswordHash: (storedHash?: string) => boolean;
  getAdminAutoLogoutMinutes: () => number;
  isAdminSessionExpired: () => boolean;
  getActiveAdminSessionToken: () => string | null;
  touchAdminSession: () => void;
  issueAdminSessionToken: () => string;
  clearAdminSessionState: () => void;
  requireAdminProfile: (req: express.Request, res: express.Response) => boolean;
}

export function createAuthRouter(deps: AuthRouterDeps): express.Router {
  const router = express.Router();

  router.get('/api/admin/auth/status', (_req, res) => {
    res.json({
      configured: deps.hasAdminPassword(),
      autoLogoutMinutes: deps.getAdminAutoLogoutMinutes(),
      sessionExpired: deps.isAdminSessionExpired(),
    });
  });

  router.post('/api/admin/auth/heartbeat', (_req, res) => {
    if (deps.isAdminSessionExpired()) {
      deps.clearAdminSessionState();
      res.json({ ok: false, expired: true, timeoutMinutes: deps.getAdminAutoLogoutMinutes() });
      return;
    }
    deps.touchAdminSession();
    res.json({ ok: true, expired: false, timeoutMinutes: deps.getAdminAutoLogoutMinutes() });
  });

  router.post('/api/session/profile', (req, res) => {
    const { profileId } = (req.body ?? {}) as { profileId?: string };
    const cleanId = typeof profileId === 'string' ? profileId.trim() : '';
    const profile = cleanId
      ? deps.getProfiles().find((p) => p.id === cleanId) ?? null
      : null;
    if (cleanId && !profile) {
      res.status(404).json({ ok: false, error: 'Profile not found.' });
      return;
    }
    // Only the client that owns the admin session (matching cookie) may keep or end it.
    // A session running on another device is never handed out and never touched.
    const activeToken = deps.getActiveAdminSessionToken();
    const ownsAdminSession = hasValidAdminCookie(req, activeToken);
    const keepAdmin = ownsAdminSession && (!profile || profile.permissions.canAccessAdmin);
    if (ownsAdminSession && !keepAdmin) deps.clearAdminSessionState();
    setSessionCookies(res, cleanId, keepAdmin && activeToken ? activeToken : '', deps.isHttps(req));
    res.json({ ok: true, profileId: cleanId, isAdmin: keepAdmin });
  });

  router.post('/api/admin/auth/logout', (req, res) => {
    deps.clearAdminSessionState();
    setSessionCookies(res, '', '', deps.isHttps(req));
    res.json({ ok: true });
  });

  router.post('/api/admin/auth/unlock', async (req, res) => {
    const { password } = (req.body ?? {}) as { password?: string };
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
      const token = deps.issueAdminSessionToken();
      setSessionCookies(res, '', token, deps.isHttps(req));
      logEvent('info', 'admin', 'Initial admin password configured');
      res.json({ ok: true, configured: true });
      return;
    }

    if (!deps.verifyAdminPassword(pwd)) {
      logEvent('warn', 'admin', 'Failed admin unlock attempt');
      res.status(401).json({ ok: false, error: 'Invalid admin password.' });
      return;
    }

    // Migrate legacy PIN or unsalted SHA-256 hash to salted scrypt automatically
    if (
      (!currentSettings.dashboardPrefs.adminPasswordHash && currentSettings.dashboardPrefs.adminPin) ||
      deps.isLegacyAdminPasswordHash(currentSettings.dashboardPrefs.adminPasswordHash)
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

    const token = deps.issueAdminSessionToken();
    setSessionCookies(res, '', token, deps.isHttps(req));
    res.json({ ok: true, configured: true });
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
      !deps.verifyAdminPassword(typeof currentPassword === 'string' ? currentPassword : '')
    ) {
      res.status(401).json({ ok: false, error: 'Current password is incorrect.' });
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
