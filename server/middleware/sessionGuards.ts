/** Route guards. Each returns false / null after it has sent the refusal itself. */
import type express from 'express';
import { extractRequestSession, getAdminCookieToken, getProfileSessionToken, setSessionCookies } from '../profileStore.js';
import { canEditDomain, canViewOtherBringLists, resolveEffectiveProfileModules, type EditDomain } from '../../shared/profilePermissions.js';
import http from 'node:http';
import { type FamilyProfile } from '../../shared/types.js';
import { type AppContext } from '../context.js';

export function isStrictAdminSession(session: { isAdmin: boolean }): boolean {
  return session.isAdmin;
}

export function isRewardsManager(session: { isAdmin: boolean; profile: FamilyProfile | null }): boolean {
  return Boolean(
    session.isAdmin ||
      session.profile?.role === 'admin' ||
      session.profile?.role === 'parent'
  );
}

export function createSessionGuards(ctx: AppContext) {
  const { state, adminSessions, sessionAuth, httpsEnabled: HTTPS_ENABLED } = ctx;

  function requireSmartHomeAccess(req: express.Request, res: express.Response): boolean {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    const allowed =
      session.isAdmin ||
      Boolean(session.profile && (session.profile.permissions.canManageSmartHome || session.profile.permissions.canAccessAdmin));
    if (!allowed) {
      res.status(403).json({ ok: false, error: 'Forbidden: Smart Home control permission required.' });
      return false;
    }
    return true;
  }

  /**
   * Shopping sync guard: admin session OR an active profile with `canEditShopping`.
   * Guests (no profile) and profiles without shopping edit rights get 403.
   */
  function requireShoppingEditor(req: express.Request, res: express.Response): boolean {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    if (canEditDomain(session.profile, session.isAdmin, 'shopping')) return true;
    res.status(403).json({ ok: false, error: 'Forbidden: shopping edit permission required.' });
    return false;
  }

  /**
   * Guard for the list view: admin session, or a PIN-signed profile with role `admin`.
   * Writing as a profile also needs its shopping edit right.
   */
  function requireBringViewer(req: express.Request, res: express.Response, access: 'read' | 'write'): boolean {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    if (
      !session.isAdmin &&
      canViewOtherBringLists(session.profile, false) &&
      (access === 'read' || canEditDomain(session.profile, false, 'shopping'))
    ) {
      return true;
    }
    return requireAdminProfile(req, res);
  }

  function requireInventoryAccess(req: express.Request, res: express.Response) {
    const profiles = state.hub.familyProfiles ?? [];
    const session = extractRequestSession(req, profiles, sessionAuth);
    const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin);
    if (!eff.visible.inventory) {
      res.status(403).json({ ok: false, error: 'Forbidden: no access to household inventory.' });
      return null;
    }
    return session;
  }

  /**
   * Write guard for pantry & product catalog: visibility (requireInventoryAccess) AND `canEditInventory`
   * (admin always). `alsoAllow` grants specific flows to other editors, e.g. booking purchases from the
   * shopping list (`shopping`) or consuming recipe ingredients (`meals`).
   */
  function requireInventoryWrite(req: express.Request, res: express.Response, alsoAllow: EditDomain[] = []) {
    const session = requireInventoryAccess(req, res);
    if (!session) return null;
    const allowed =
      canEditDomain(session.profile, session.isAdmin, 'inventory') ||
      alsoAllow.some((d) => canEditDomain(session.profile, session.isAdmin, d));
    if (!allowed) {
      res.status(403).json({ ok: false, error: 'Forbidden: no permission to edit household inventory.' });
      return null;
    }
    return session;
  }

  /** Admin rights come only from this request's own admin session cookie, never from a chosen profile. */
  function requireAdminProfile(req: express.Request, res: express.Response): boolean {
    const token = getAdminCookieToken(req);
    if (token && adminSessions.isExpired(token)) {
      adminSessions.revoke(token);
      setSessionCookies(res, getProfileSessionToken(req), '', HTTPS_ENABLED || req.secure);
      res.status(401).json({
        ok: false,
        code: 'admin_required',
        expired: true,
        error: 'Admin session expired due to inactivity.',
      });
      return false;
    }
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    if (!session.isAdmin) {
      res.status(403).json({ ok: false, code: 'admin_required', error: 'Forbidden: admin authentication required.' });
      return false;
    }
    adminSessions.touch(token);
    return true;
  }

  /**
   * Step-up guard for sensitive changes (roles, rights, other profiles): besides the permission check
   * the caller must have confirmed with the password or PIN recently. Answers 403 `step_up_required`.
   */
  function requireStepUp(req: express.Request, res: express.Response): boolean {
    if (ctx.stepUp.isRequestFresh(req)) return true;
    res.status(403).json({
      ok: false,
      code: 'step_up_required',
      error: 'Confirm with your password or PIN to continue.',
    });
    return false;
  }

  function getLanProxyAccess(req: http.IncomingMessage): {
    authenticated: boolean;
    canAccessLanServices: boolean;
  } {
    const session = extractRequestSession(
      req as express.Request,
      state.hub.familyProfiles ?? [],
      sessionAuth
    );
    if (session.isAdmin) {
      return { authenticated: true, canAccessLanServices: true };
    }
    if (!session.profile) {
      return { authenticated: false, canAccessLanServices: false };
    }
    return {
      authenticated: true,
      canAccessLanServices: Boolean(
        session.profile.permissions.canAccessAdmin || session.profile.permissions.canViewServices
      ),
    };
  }

  function canUseLanProxy(req: http.IncomingMessage): boolean {
    return getLanProxyAccess(req).canAccessLanServices;
  }

  function extractCameraAuthCtx(
    req: express.Request
  ): { isAdmin: boolean; profileId?: string; profile?: FamilyProfile | null } {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    return { isAdmin: session.isAdmin, profileId: session.profileId, profile: session.profile };
  }

  return {
    requireSmartHomeAccess,
    requireShoppingEditor,
    requireBringViewer,
    requireInventoryAccess,
    requireInventoryWrite,
    requireAdminProfile,
    requireStepUp,
    canUseLanProxy,
    getLanProxyAccess,
    extractCameraAuthCtx,
  };
}
