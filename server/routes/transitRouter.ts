import express from 'express';
import { resolveEffectiveProfileModules } from '../../shared/profilePermissions.js';
import type { FamilyProfile, IntegrationSettings } from '../../shared/types.js';
import {
  evaluateTransitPost,
  fetchStopDepartures,
  loadTransitCache,
  searchBvgStops,
  searchTransitCatalog,
  syncTransitSocialFeeds,
} from '../transitSocial.js';
import { logEvent } from '../logger.js';
import { extractRequestSession, type SessionAuth } from '../profileStore.js';

export interface TransitRouterDeps {
  getSettings: () => IntegrationSettings;
  getProfiles: () => FamilyProfile[];
  sessionAuth: SessionAuth;
  requireAdminProfile: (req: express.Request, res: express.Response) => boolean;
}

/**
 * Who may use the transit routes:
 * - no session at all (no admin, no profile, no paired wall display): `401`
 * - a profile without the transit module: `403`
 * - admin session or a profile with the transit module: everything except the admin tools
 * - paired wall display without a profile ("Familie", kiosk): read only (`readOnlyDisplay`)
 * Catalog and filter test belong to the transit settings in the admin center: admin session only.
 */
type TransitAccess = 'full' | 'display';

export function createTransitRouter(deps: TransitRouterDeps): express.Router {
  const router = express.Router();

  function requireTransitAccess(
    req: express.Request,
    res: express.Response,
    { readOnlyDisplay = false }: { readOnlyDisplay?: boolean } = {}
  ): TransitAccess | null {
    const session = extractRequestSession(req, deps.getProfiles(), deps.sessionAuth);
    if (session.isAdmin) return 'full';
    if (session.profile) {
      if (resolveEffectiveProfileModules(session.profile, false).visible.transit) return 'full';
      res.status(403).json({ ok: false, code: 'transit_forbidden', error: 'Forbidden: ÖPNV ist für dieses Profil nicht freigegeben.' });
      return null;
    }
    if (session.familyDisplay) {
      if (readOnlyDisplay) return 'display';
      res.status(403).json({ ok: false, code: 'transit_forbidden', error: 'Forbidden: Dafür ist eine Anmeldung nötig.' });
      return null;
    }
    res.status(401).json({ ok: false, code: 'login_required', error: 'Unauthorized: Anmeldung erforderlich.' });
    return null;
  }

  router.get('/api/transit', async (req, res) => {
    const access = requireTransitAccess(req, res, { readOnlyDisplay: true });
    if (!access) return;
    // A wall display without a profile reads the cache; only signed-in sessions force a new sync
    const force = access === 'full' && (req.query.force === '1' || req.query.force === 'true');
    const cached = await loadTransitCache();
    const isStale = !cached.departures?.length && !cached.alerts.length;
    if (force || isStale) {
      const fresh = await syncTransitSocialFeeds(deps.getSettings().transitSocial);
      res.json(fresh);
      return;
    }
    res.json(cached);
  });

  router.get('/api/transit/stops', async (req, res) => {
    if (!requireTransitAccess(req, res)) return;
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const stops = await searchBvgStops(q, deps.getSettings().transitSocial?.bvgApi?.baseUrl);
    res.json({ ok: true, stops });
  });

  router.get('/api/transit/stop-departures', async (req, res) => {
    if (!requireTransitAccess(req, res, { readOnlyDisplay: true })) return;
    const stopId = typeof req.query.stopId === 'string' ? req.query.stopId.trim() : '';
    const stopName = typeof req.query.stopName === 'string' ? req.query.stopName.trim() : stopId;
    if (!stopId) {
      res.json({ ok: true, departures: [] });
      return;
    }
    const bvg = deps.getSettings().transitSocial?.bvgApi;
    const departures = await fetchStopDepartures(
      { id: stopId, name: stopName },
      bvg?.baseUrl,
      bvg?.durationMinutes ?? 60
    );
    res.json({ ok: true, departures });
  });

  router.post('/api/transit/refresh', async (req, res) => {
    if (!requireTransitAccess(req, res)) return;
    const fresh = await syncTransitSocialFeeds(deps.getSettings().transitSocial);
    logEvent(
      'info',
      'transit',
      `Transit social sync: ${fresh.stats.relevantCount} relevant alerts (${fresh.stats.filteredOutCount} filtered out across ${fresh.stats.activeChannels} channels)`
    );
    res.json(fresh);
  });

  router.get('/api/transit/catalog', (req, res) => {
    if (!deps.requireAdminProfile(req, res)) return;
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const p = typeof req.query.platform === 'string' ? req.query.platform : 'all';
    const platform =
      p === 'bluesky' || p === 'mastodon' || p === 'x' || p === 'instagram' ? p : 'all';
    res.json({ ok: true, results: searchTransitCatalog(q, platform) });
  });

  router.post('/api/transit/test-filter', (req, res) => {
    if (!deps.requireAdminProfile(req, res)) return;
    const { text, filter } = (req.body ?? {}) as {
      text?: string;
      filter?: NonNullable<IntegrationSettings['transitSocial']>['filter'];
    };
    const cfg = filter ??
      deps.getSettings().transitSocial?.filter ?? {
        minRelevanceScore: 25,
        includeKeywords: [],
        excludeKeywords: [],
        maxAgeHours: 72,
      };
    const result = evaluateTransitPost(String(text ?? ''), cfg);
    res.json({ ok: true, result });
  });

  return router;
}
