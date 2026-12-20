import { isValidTimeZone } from '../../shared/timeZone.js';
import express from 'express';
import type { IntegrationSettings, ProfileOverviewLayout, WidgetSize } from '../../shared/types.js';
import { normalizeKioskDisplayMode, normalizeKioskRotationInterval } from '../../shared/kioskMedia.js';
import { normalizeKioskSleepSchedule } from '../../shared/kioskSleep.js';
import { sanitizeRoomlessAssignments } from '../../shared/roomName.js';
import { syncMotionDetectors } from '../cameras.js';
import { isRedactedOrEmptySecret, preserveExistingSecrets, saveSettings } from '../configStore.js';
import type { AppContext } from '../context.js';
import { computeStats } from '../lib/snapshotStats.js';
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
  sanitizeSettingsForClient: (settings: IntegrationSettings, isAdmin: boolean) => IntegrationSettings;
  requireAdminProfile: (req: express.Request, res: express.Response) => boolean;
  broadcastSnapshot: () => void;
  rescheduleAutoScan: () => void;
  syncHueLiveMonitor: () => void;
  performFullRefresh: (force?: boolean) => Promise<void>;
  /** Called after settings were saved (the agent drops running requests and pending actions when it is switched off). */
  onSettingsSaved?: () => void;
}

export function createSettingsWeatherRouter(ctx: AppContext, deps: SettingsWeatherRouterDeps): express.Router {
  const { state, sessionAuth } = ctx;
  const {
    sanitizeSettingsForClient,
    requireAdminProfile,
    broadcastSnapshot,
    rescheduleAutoScan,
    syncHueLiveMonitor,
    performFullRefresh,
  } = deps;
  const router = express.Router();

  async function saveOverviewLayout(
    profileKey: string,
    layout: ProfileOverviewLayout
  ): Promise<ProfileOverviewLayout> {
    state.settings = await saveSettings({
      ...state.settings,
      dashboardPrefs: {
        ...state.settings.dashboardPrefs,
        overviewOrder:
          profileKey === '__family__' && layout.order.length > 0
            ? layout.order
            : state.settings.dashboardPrefs.overviewOrder,
        profileOverviewLayouts: {
          ...(state.settings.dashboardPrefs.profileOverviewLayouts ?? {}),
          [profileKey]: layout,
        },
      },
    });
    return state.settings.dashboardPrefs.profileOverviewLayouts?.[profileKey] ?? layout;
  }

  router.get('/api/settings', (req, res) => {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    res.json(sanitizeSettingsForClient(state.settings, session.isAdmin));
  });

  router.put('/api/settings', async (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    const rawBody = (req.body ?? {}) as IntegrationSettings & {
      clearSecrets?: string[];
      configuredSecrets?: unknown;
    };
    const clearSecrets = Array.isArray(rawBody.clearSecrets) ? rawBody.clearSecrets : undefined;
    const { clearSecrets: _cs, configuredSecrets: _cf, ...body } = rawBody;
    const merged: IntegrationSettings = {
      ...state.settings,
      ...body,
      homeAssistant: { ...state.settings.homeAssistant, ...body.homeAssistant },
      hue: { ...state.settings.hue, ...body.hue },
      boschSmartHome: { ...state.settings.boschSmartHome, ...body.boschSmartHome },
      fritzBox: { ...state.settings.fritzBox, ...body.fritzBox },
      zigbee2mqtt: { ...state.settings.zigbee2mqtt, ...body.zigbee2mqtt },
      weather: { ...state.settings.weather, ...body.weather },
      dashboardPrefs: {
        ...state.settings.dashboardPrefs,
        ...body.dashboardPrefs,
        activeProfileId:
          body.dashboardPrefs && 'activeProfileId' in body.dashboardPrefs
            ? body.dashboardPrefs.activeProfileId ?? ''
            : state.settings.dashboardPrefs.activeProfileId,
        profileOverviewLayouts: {
          ...(state.settings.dashboardPrefs.profileOverviewLayouts ?? {}),
          ...(body.dashboardPrefs?.profileOverviewLayouts ?? {}),
        },
        adminPasswordHash: state.settings.dashboardPrefs.adminPasswordHash,
        adminPinHash: state.settings.dashboardPrefs.adminPinHash,
        kioskRotationIntervalSec:
          body.dashboardPrefs?.kioskRotationIntervalSec !== undefined
            ? normalizeKioskRotationInterval(body.dashboardPrefs.kioskRotationIntervalSec)
            : state.settings.dashboardPrefs.kioskRotationIntervalSec,
        kioskDisplayMode:
          body.dashboardPrefs?.kioskDisplayMode !== undefined
            ? normalizeKioskDisplayMode(body.dashboardPrefs.kioskDisplayMode)
            : state.settings.dashboardPrefs.kioskDisplayMode,
        kioskSleepSchedule:
          body.dashboardPrefs?.kioskSleepSchedule !== undefined
            ? normalizeKioskSleepSchedule({
                ...state.settings.dashboardPrefs.kioskSleepSchedule,
                ...body.dashboardPrefs.kioskSleepSchedule,
              })
            : state.settings.dashboardPrefs.kioskSleepSchedule,
        mediaAccounts: {
          ...state.settings.dashboardPrefs.mediaAccounts,
          ...body.dashboardPrefs?.mediaAccounts,
        },
      },
      spotify: { ...state.settings.spotify, ...body.spotify },
      youtube: { ...state.settings.youtube, ...body.youtube },
      bring: { ...state.settings.bring, ...body.bring },
      transitSocial: body.transitSocial
        ? {
            ...(state.settings.transitSocial ?? {
              enabled: true,
              channels: [],
              filter: { minRelevanceScore: 25, includeKeywords: [], excludeKeywords: [], maxAgeHours: 72 },
            }),
            ...body.transitSocial,
            filter: {
              ...(state.settings.transitSocial?.filter ?? {
                minRelevanceScore: 25,
                includeKeywords: [],
                excludeKeywords: [],
                maxAgeHours: 72,
              }),
              ...body.transitSocial.filter,
            },
            bvgApi: body.transitSocial.bvgApi
              ? {
                  ...(state.settings.transitSocial?.bvgApi ?? {
                    enabled: true,
                    baseUrl: 'https://v6.bvg.transport.rest',
                    stops: [],
                    durationMinutes: 60,
                  }),
                  ...body.transitSocial.bvgApi,
                }
              : state.settings.transitSocial?.bvgApi,
          }
        : state.settings.transitSocial,
      cameras: body.cameras
        ? {
            ...(state.settings.cameras ?? { enabled: true, ffmpegPath: '', cameras: [] }),
            ...body.cameras,
            cameras: Array.isArray(body.cameras.cameras)
              ? body.cameras.cameras
              : state.settings.cameras?.cameras ?? [],
          }
        : state.settings.cameras,
      automations: body.automations ?? state.settings.automations,
      trustedMacs: body.trustedMacs ?? state.settings.trustedMacs,
      deviceOverrides: body.deviceOverrides ?? state.settings.deviceOverrides ?? {},
      roomlessDeviceRooms:
        body.roomlessDeviceRooms !== undefined
          ? sanitizeRoomlessAssignments(body.roomlessDeviceRooms)
          : (state.settings.roomlessDeviceRooms ?? {}),
      // Only a valid IANA zone is stored; an empty value goes back to the system/device zone
      timeZone:
        body.timeZone !== undefined
          ? isValidTimeZone(body.timeZone)
            ? body.timeZone.trim()
            : undefined
          : state.settings.timeZone,
      systemTimeZone: undefined,
    };
    state.settings = await saveSettings(
      preserveExistingSecrets(state.settings, merged, clearSecrets)
    );
    // Immediately reflect enabled/disabled calendar & WebUntis sources in live snapshot
    const prevByCalId = new Map(state.snapshot.calendarSources.map((s) => [s.id, s]));
    const enabledCalIds = new Set(state.settings.calendars.filter((c) => c.enabled).map((c) => c.id));
    const nextCalSources = state.settings.calendars.map((c) => {
      const prev = prevByCalId.get(c.id);
      if (!c.enabled) return { ...c, eventCount: 0 };
      return prev ? { ...prev, ...c } : c;
    });
    const nextBase = {
      ...state.snapshot,
      calendarSources: nextCalSources,
      calendarEvents: state.snapshot.calendarEvents.filter((ev) => enabledCalIds.has(ev.sourceId)),
      webUntisData: (state.snapshot.webUntisData ?? []).filter((d) => enabledCalIds.has(d.sourceId)),
    };
    state.snapshot = { ...nextBase, stats: computeStats(nextBase) };
    broadcastSnapshot();

    rescheduleAutoScan();
    syncHueLiveMonitor();
    deps.onSettingsSaved?.();
    syncMotionDetectors(state.settings.cameras);
    void performFullRefresh(true);
    res.json({ ok: true, settings: sanitizeSettingsForClient(state.settings, true) });
  });

  router.put('/api/overview-layout', async (req, res) => {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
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
    const saved = await saveOverviewLayout(targetKey, sanitized);
    res.json({ ok: true, profileKey: targetKey, layout: saved });
  });

  router.get('/api/weather', async (req, res) => {
    const force = req.query.force === '1';
    const forecast = await fetchWeatherForecast(state.settings.weather, force);
    res.json({ ok: true, weather: forecast });
  });

  router.get('/api/weather/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const results = await searchWeatherLocations(q);
    res.json({ results });
  });

  router.post('/api/settings/test', async (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    const { target, payload } = req.body as {
      target: 'homeAssistant' | 'hue' | 'boschSmartHome' | 'calendar';
      payload: Record<string, unknown>;
    };

    try {
      if (target === 'homeAssistant') {
        const stored = state.settings.homeAssistant;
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
        const stored = state.settings.hue;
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
        const stored = state.settings.boschSmartHome;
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
        const { secretSourceId, ...incoming } = payload as unknown as IntegrationSettings['calendars'][number] & {
          secretSourceId?: string;
        };
        // The form only holds redacted credentials: empty fields fall back to the stored source
        const stored = state.settings.calendars.find((c) => c.id === (secretSourceId || incoming.id));
        const pick = (typed: string | undefined, kept: string | undefined) =>
          isRedactedOrEmptySecret(typed) ? kept : typed;
        const source = stored
          ? {
              ...incoming,
              password: pick(incoming.password, stored.password),
              clientSecret: pick(incoming.clientSecret, stored.clientSecret),
              accessToken: pick(incoming.accessToken, stored.accessToken),
              refreshToken: pick(incoming.refreshToken, stored.refreshToken),
            }
          : incoming;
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
