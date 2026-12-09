import express from 'express';
import type { FamilyProfile, IntegrationSettings } from '../../shared/types.js';
import { extractRequestSession } from '../profileStore.js';
import { fetchWeatherForecast, searchWeatherLocations } from '../weather.js';
import { testBoschConnection } from '../boschSmartHome.js';
import { syncAllCalendars } from '../calendars.js';

export interface SettingsWeatherRouterDeps {
  getSettings: () => IntegrationSettings;
  getProfiles: () => FamilyProfile[];
  getActiveAdminSessionToken: () => string | null;
  sanitizeSettingsForClient: (settings: IntegrationSettings, isAdmin: boolean) => IntegrationSettings;
  requireAdminProfile: (req: express.Request, res: express.Response) => boolean;
}

export function createSettingsWeatherRouter(deps: SettingsWeatherRouterDeps): express.Router {
  const router = express.Router();

  router.get('/api/settings', (req, res) => {
    const session = extractRequestSession(req, deps.getProfiles(), deps.getActiveAdminSessionToken());
    const allowSecrets = Boolean(session.isAdmin || session.profile?.permissions.canAccessAdmin);
    res.json(deps.sanitizeSettingsForClient(deps.getSettings(), allowSecrets));
  });

  router.get('/api/weather', async (req, res) => {
    const force = req.query.force === '1';
    const forecast = await fetchWeatherForecast(deps.getSettings().weather, force);
    res.json({ ok: true, weather: forecast });
  });

  router.get('/api/weather/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const results = await searchWeatherLocations(q);
    res.json({ results });
  });

  router.post('/api/settings/test', async (req, res) => {
    if (!deps.requireAdminProfile(req, res)) return;
    const { target, payload } = req.body as {
      target: 'homeAssistant' | 'hue' | 'boschSmartHome' | 'calendar';
      payload: Record<string, unknown>;
    };

    try {
      if (target === 'homeAssistant') {
        const haUrl = String(payload.url ?? '').replace(/\/+$/, '');
        const token = String(payload.token ?? '');
        if (!haUrl || !token) {
          res.json({ ok: false, message: 'URL and Long-Lived Access Token are required.' });
          return;
        }
        const r = await fetch(`${haUrl}/api/`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        res.json({
          ok: r.ok,
          message: r.ok ? 'Connected to Home Assistant API' : `Home Assistant returned HTTP ${r.status}`,
        });
        return;
      }

      if (target === 'hue') {
        const ip = String(payload.bridgeIp ?? '').trim();
        const key = String(payload.apiKey ?? '').trim();
        if (!ip || !key) {
          res.json({
            ok: false,
            message: 'Bridge IP and API Key are required. Use Discover & Pair to generate one.',
          });
          return;
        }
        const r = await fetch(`http://${ip}/api/${key}/lights`);
        if (!r.ok) {
          res.json({ ok: false, message: `Hue Bridge returned HTTP ${r.status}` });
          return;
        }
        const body = await r.json();
        if (Array.isArray(body) && body[0]?.error) {
          res.json({ ok: false, message: body[0].error.description || 'Unauthorized Hue API key' });
          return;
        }
        const lightCount = body && typeof body === 'object' ? Object.keys(body).length : 0;
        res.json({
          ok: true,
          message: `Connected to Hue Bridge (${lightCount} lights)`,
        });
        return;
      }

      if (target === 'boschSmartHome') {
        const result = await testBoschConnection({
          controllerIp: String(payload.controllerIp ?? ''),
          clientCertPem: typeof payload.clientCertPem === 'string' ? payload.clientCertPem : undefined,
          clientKeyPem: typeof payload.clientKeyPem === 'string' ? payload.clientKeyPem : undefined,
        });
        res.json(result);
        return;
      }

      if (target === 'calendar') {
        const source = payload as unknown as IntegrationSettings['calendars'][number];
        const result = await syncAllCalendars([{ ...source, enabled: true }]);
        const first = result.updatedSources[0];
        const extras = result.webUntisData[0];
        let okMsg = `Synced ${first?.eventCount ?? 0} events`;
        if (extras) {
          const parts = [`${first?.eventCount ?? 0} Einträge`];
          if (extras.exams.length > 0) parts.push(`${extras.exams.length} Prüfungen`);
          if (extras.homeworks.length > 0) parts.push(`${extras.homeworks.length} HA`);
          if (extras.messages.length > 0) parts.push(`${extras.messages.length} Mitteilungen`);
          if (extras.absences.length > 0) parts.push(`${extras.absences.length} Fehlzeiten`);
          if (extras.classbookEntries.length > 0) parts.push(`${extras.classbookEntries.length} Klassenbuch`);
          okMsg = `Synchronisiert: ${parts.join(' · ')}`;
        }
        res.json({
          ok: !first?.error,
          message: first?.error ? first.error : okMsg,
        });
        return;
      }

      res.status(400).json({ ok: false, message: 'Unknown test target' });
    } catch (err) {
      res.json({ ok: false, message: err instanceof Error ? err.message : 'Connection failed' });
    }
  });

  return router;
}
