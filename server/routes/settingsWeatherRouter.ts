import express from 'express';
import type { FamilyProfile, IntegrationSettings, ProfileOverviewLayout, WidgetSize } from '../../shared/types.js';
import { isRedactedOrEmptySecret } from '../configStore.js';
import { extractRequestSession } from '../profileStore.js';
import { fetchWeatherForecast, searchWeatherLocations } from '../weather.js';
import { testBoschConnection } from '../boschSmartHome.js';
import { syncAllCalendars } from '../calendars.js';

const VALID_WIDGET_SIZES = new Set<WidgetSize>(['sm', 'md', 'lg']);

function sanitizeOverviewLayout(raw: unknown): ProfileOverviewLayout {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const order = Array.isArray(obj.order)
    ? obj.order.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).slice(0, 32)
    : [];
  const hidden = Array.isArray(obj.hidden)
    ? obj.hidden.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).slice(0, 32)
    : [];
  const sizes: Record<string, WidgetSize> = {};
  if (obj.sizes && typeof obj.sizes === 'object' && !Array.isArray(obj.sizes)) {
    for (const [k, v] of Object.entries(obj.sizes as Record<string, unknown>)) {
      if (typeof k === 'string' && k.trim().length > 0 && VALID_WIDGET_SIZES.has(v as WidgetSize)) {
        sizes[k.trim()] = v as WidgetSize;
      }
    }
  }
  return { order, hidden, sizes };
}

export interface SettingsWeatherRouterDeps {
  getSettings: () => IntegrationSettings;
  getProfiles: () => FamilyProfile[];
  getActiveAdminSessionToken: () => string | null;
  sanitizeSettingsForClient: (settings: IntegrationSettings, isAdmin: boolean) => IntegrationSettings;
  requireAdminProfile: (req: express.Request, res: express.Response) => boolean;
  saveOverviewLayout: (profileKey: string, layout: ProfileOverviewLayout) => Promise<ProfileOverviewLayout>;
}

export function createSettingsWeatherRouter(deps: SettingsWeatherRouterDeps): express.Router {
  const router = express.Router();

  router.get('/api/settings', (req, res) => {
    const session = extractRequestSession(req, deps.getProfiles(), deps.getActiveAdminSessionToken());
    const allowSecrets = Boolean(session.isAdmin || session.profile?.permissions.canAccessAdmin);
    res.json(deps.sanitizeSettingsForClient(deps.getSettings(), allowSecrets));
  });

  router.put('/api/overview-layout', async (req, res) => {
    const session = extractRequestSession(req, deps.getProfiles(), deps.getActiveAdminSessionToken());
    if (!session.isAdmin && !session.profile) {
      res.status(403).json({ ok: false, error: 'Forbidden: profile or admin session required.' });
      return;
    }
    const body = req.body as { profileKey?: unknown; layout?: unknown } | undefined;
    const requestedKey = typeof body?.profileKey === 'string' ? body.profileKey.trim() : '';
    const targetKey = session.isAdmin
      ? requestedKey || session.profile?.id || '__family__'
      : session.profile!.id;
    const sanitized = sanitizeOverviewLayout(body?.layout ?? body);
    const saved = await deps.saveOverviewLayout(targetKey, sanitized);
    res.json({ ok: true, profileKey: targetKey, layout: saved });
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
        const stored = deps.getSettings().homeAssistant;
        const haUrl = String(payload.url ?? stored?.url ?? '').replace(/\/+$/, '');
        const rawToken = typeof payload.token === 'string' ? payload.token : '';
        const token = isRedactedOrEmptySecret(rawToken) ? (stored?.token ?? '') : rawToken;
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
        const stored = deps.getSettings().hue;
        const ip = String(payload.bridgeIp ?? stored?.bridgeIp ?? '').trim();
        const rawKey = typeof payload.apiKey === 'string' ? payload.apiKey.trim() : '';
        const key = isRedactedOrEmptySecret(rawKey) ? (stored?.apiKey ?? '').trim() : rawKey;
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
        const stored = deps.getSettings().boschSmartHome;
        const rawCert = typeof payload.clientCertPem === 'string' ? payload.clientCertPem : undefined;
        const rawKey = typeof payload.clientKeyPem === 'string' ? payload.clientKeyPem : undefined;
        const result = await testBoschConnection({
          controllerIp: String(payload.controllerIp ?? stored?.controllerIp ?? ''),
          clientCertPem: isRedactedOrEmptySecret(rawCert) ? stored?.clientCertPem : rawCert,
          clientKeyPem: isRedactedOrEmptySecret(rawKey) ? stored?.clientKeyPem : rawKey,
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
