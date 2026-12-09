import express from 'express';
import type { IntegrationSettings } from '../../shared/types.js';
import {
  evaluateTransitPost,
  fetchStopDepartures,
  loadTransitCache,
  searchBvgStops,
  searchTransitCatalog,
  syncTransitSocialFeeds,
} from '../transitSocial.js';
import { logEvent } from '../logger.js';

export interface TransitRouterDeps {
  getSettings: () => IntegrationSettings;
}

export function createTransitRouter(deps: TransitRouterDeps): express.Router {
  const router = express.Router();

  router.get('/api/transit', async (req, res) => {
    const force = req.query.force === '1' || req.query.force === 'true';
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
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const stops = await searchBvgStops(q, deps.getSettings().transitSocial?.bvgApi?.baseUrl);
    res.json({ ok: true, stops });
  });

  router.get('/api/transit/stop-departures', async (req, res) => {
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

  router.post('/api/transit/refresh', async (_req, res) => {
    const fresh = await syncTransitSocialFeeds(deps.getSettings().transitSocial);
    logEvent(
      'info',
      'transit',
      `Transit social sync: ${fresh.stats.relevantCount} relevant alerts (${fresh.stats.filteredOutCount} filtered out across ${fresh.stats.activeChannels} channels)`
    );
    res.json(fresh);
  });

  router.get('/api/transit/catalog', (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const p = typeof req.query.platform === 'string' ? req.query.platform : 'all';
    const platform =
      p === 'bluesky' || p === 'mastodon' || p === 'x' || p === 'instagram' ? p : 'all';
    res.json({ ok: true, results: searchTransitCatalog(q, platform) });
  });

  router.post('/api/transit/test-filter', (req, res) => {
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
