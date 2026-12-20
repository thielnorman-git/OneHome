import { isValidTimeZone } from '../shared/timeZone.js';
import type { AutomationRule, ConfiguredSecretFlags, IntegrationSettings } from '../shared/types.js';
import { sanitizeRoomlessAssignments } from '../shared/roomName.js';
import { DEFAULT_WALL_DISPLAY, normalizeWallDisplay } from '../shared/wallDisplay.js';
import { DEFAULT_AGENT_SETTINGS, normalizeAgentSettings } from '../shared/agent.js';
import { openDatabase } from './db/connection.js';
import { readSettings, writeSettings } from './db/repo.js';

export const DEFAULT_SCAN_PORTS = [
  22, 53, 80, 443, 445, 554, 631,
  1883, 3000, 3001, 32400,
  5000, 5001, 5232, 6052,
  8006, 8080, 8096, 8123, 8443, 8444, 8446, 8888,
  9000, 9090, 9443,
];

export const DEFAULT_AUTOMATIONS: AutomationRule[] = [
  {
    id: 'rule-webuntis-cancel',
    name: 'Cancelled Class Smart Morning',
    description: 'If a WebUntis lesson is cancelled, keep the coffee plug off or turn off office accent light.',
    enabled: true,
    triggerType: 'webuntis_cancelled',
    actionEntityId: 'sh-shelly-coffee',
    actionType: 'turn_off',
  },
  {
    id: 'rule-co2-alert',
    name: 'High CO₂ Ventilation Alert',
    description: 'Notify when indoor CO₂ rises above 1000 ppm.',
    enabled: true,
    triggerType: 'sensor_above',
    triggerTarget: 'sh-esphome-co2',
    threshold: 1000,
    actionType: 'notify',
  },
  {
    id: 'rule-workstation-online',
    name: 'Workstation Wake -> Desk Lighting',
    description: 'Turn on Desk Lightstrip when workstation is online on the LAN.',
    enabled: false,
    triggerType: 'device_presence_online',
    triggerTarget: 'D8:BB:C1:72:0D:48',
    actionEntityId: 'sh-hue-desk',
    actionType: 'turn_on',
  },
];

export const DEFAULT_SETTINGS: IntegrationSettings = {
  schemaVersion: 1,
  customSubnet: '',
  autoScanIntervalSec: 300,
  automationCooldownMin: 15,
  scanPorts: DEFAULT_SCAN_PORTS,
  trustedMacs: [],
  deviceOverrides: {},
  roomlessDeviceRooms: {},
  weather: {
    enabled: true,
    locationName: 'Berlin',
    latitude: 52.52,
    longitude: 13.405,
    units: 'C',
  },
  dashboardPrefs: {
    hiddenServiceIds: [],
    showOnlyPinnedServices: false,
    visibleCalendarIds: [],
    language: 'de',
    adminPin: '',
    adminPasswordHash: '',
    overviewOrder: ['weather', 'transit', 'rooms', 'calendars', 'dashboards', 'todos'],
    mediaBackgroundMode: 'mini_player',
    designPreset: 'card_board',
    colorMode: 'light',
    navLayout: 'left',
    kioskIdleMinutes: 5,
    kioskBackgroundUrl: '',
    kioskRotationIntervalSec: 30,
    kioskDisplayMode: 'mixed',
    kioskSleepSchedule: {
      enabled: false,
      startTime: '23:00',
      endTime: '06:00',
      weekendSeparate: false,
      weekendStartTime: '23:30',
      weekendEndTime: '08:00',
      wakeGraceMinutes: 5,
    },
    hiddenDeviceCategories: [],
    kioskHiddenRooms: [],
    kioskLayout: [
      { id: 'weather', visible: true, colSpan: 2 },
      { id: 'rooms', visible: true, colSpan: 1 },
      { id: 'scenes', visible: true, colSpan: 1 },
      { id: 'climate', visible: true, colSpan: 1 },
      { id: 'calendars', visible: true, colSpan: 1 },
      { id: 'timetables', visible: true, colSpan: 1 },
      { id: 'meals', visible: true, colSpan: 1 },
      { id: 'transit', visible: true, colSpan: 1 },
      { id: 'media', visible: true, colSpan: 1 },
      { id: 'todos', visible: false, colSpan: 1 },
      { id: 'dashboards', visible: false, colSpan: 2 },
    ],
    mediaAccounts: {
      spotifyConnected: false,
      youtubeConnected: false,
    },
  },
  spotify: {
    enabled: false,
    clientId: '',
    clientSecret: '',
  },
  youtube: {
    enabled: false,
    clientId: '',
    clientSecret: '',
  },
  bring: {
    enabled: false,
    email: '',
    password: '',
    listUuid: '',
    listName: '',
  },
  transitSocial: {
    enabled: true,
    channels: [
      {
        id: 'tr-opnv-berlin-bsky',
        platform: 'bluesky',
        handle: 'opnv-berlin.bsky.social',
        label: 'Berlin ÖPNV Live',
        operator: 'VBB / BVG / S-Bahn',
        region: 'Berlin / Brandenburg',
        enabled: true,
      },
      {
        id: 'tr-viz-berlin-bsky',
        platform: 'bluesky',
        handle: 'vizberlin.bsky.social',
        label: 'VIZ Berlin Verkehr',
        operator: 'Verkehrsinformationszentrale Berlin',
        region: 'Berlin',
        enabled: true,
      },
      {
        id: 'tr-bvg-info-bsky',
        platform: 'bluesky',
        handle: 'bvginfo.bsky.social',
        label: 'BVG Info',
        operator: 'BVG',
        region: 'Berlin',
        enabled: true,
      },
      {
        id: 'tr-sbahn-berlin-bsky',
        platform: 'bluesky',
        handle: 'sbahnberlin.bsky.social',
        label: 'S-Bahn Berlin',
        operator: 'S-Bahn Berlin GmbH',
        region: 'Berlin / Brandenburg',
        enabled: true,
      },
      {
        id: 'tr-bvg-info-mastodon',
        platform: 'mastodon',
        handle: 'BVG_Info@mastodon.social',
        label: 'BVG Info (Mastodon)',
        operator: 'BVG',
        region: 'Berlin',
        enabled: true,
      },
      {
        id: 'tr-sbahn-berlin-x',
        platform: 'x',
        handle: 'SBahnBerlin',
        label: 'S-Bahn Berlin (X)',
        operator: 'S-Bahn Berlin GmbH',
        region: 'Berlin / Brandenburg',
        enabled: false,
      },
      {
        id: 'tr-bvg-ig',
        platform: 'instagram',
        handle: 'bvg_weilwirdichlieben',
        label: 'BVG (Instagram)',
        operator: 'BVG',
        region: 'Berlin',
        enabled: false,
      },
    ],
    filter: {
      minRelevanceScore: 25,
      includeKeywords: [],
      excludeKeywords: ['gewinnspiel', 'verlosung', 'giveaway', 'stellenangebot', 'karriere', 'werbung', 'merch'],
      maxAgeHours: 72,
    },
    bvgApi: {
      enabled: true,
      baseUrl: 'https://v6.bvg.transport.rest',
      stops: [
        { id: '900100003', name: 'S+U Alexanderplatz Bhf (Berlin)' },
        { id: '900003201', name: 'S+U Berlin Hauptbahnhof' },
      ],
      durationMinutes: 60,
    },
    xBearerToken: '',
    instagramAccessToken: '',
    nitterInstanceUrl: '',
  },
  cameras: {
    enabled: true,
    ffmpegPath: '',
    cameras: [
      {
        id: 'cam-lan-1',
        name: 'Heimnetz-Webcam',
        room: 'Eingang / Zuhause',
        enabled: true,
        mainStreamUrl: 'rtsp://192.168.178.22:8554/main',
        subStreamUrl: 'rtsp://192.168.178.22:8554/sub',
        defaultQuality: 'sub',
        accessMode: 'admin_only',
        allowedProfileIds: [],
        showOnOverview: false,
        showInKiosk: false,
        allowRecording: true,
        segmentSeconds: 600,
      },
    ],
  },
  homeAssistant: {
    enabled: false,
    url: 'http://homeassistant.local:8123',
    token: '',
  },
  hue: {
    enabled: false,
    bridgeIp: '',
    apiKey: '',
  },
  boschSmartHome: {
    enabled: false,
    controllerIp: '',
    systemPassword: '',
    clientId: 'network-pulse',
    clientName: 'OneHome',
    clientCertPem: '',
    clientKeyPem: '',
    paired: false,
  },
  fritzBox: {
    enabled: true,
    url: 'http://fritz.box',
  },
  zigbee2mqtt: {
    enabled: false,
    url: 'http://localhost:8080',
  },
  wallDisplay: { ...DEFAULT_WALL_DISPLAY },
  agent: { ...DEFAULT_AGENT_SETTINGS },
  customServices: [],
  calendars: [],
  automations: DEFAULT_AUTOMATIONS,
};

export async function loadSettings(): Promise<IntegrationSettings> {
  // A database error must throw: defaults in its place would be saved over the stored secrets
  const parsed = readSettings(openDatabase()) as Partial<IntegrationSettings> | null;
  if (!parsed) return structuredClone(DEFAULT_SETTINGS);
  return {
    ...DEFAULT_SETTINGS,
    ...parsed,
    homeAssistant: { ...DEFAULT_SETTINGS.homeAssistant, ...parsed.homeAssistant },
    hue: { ...DEFAULT_SETTINGS.hue, ...parsed.hue },
    boschSmartHome: { ...DEFAULT_SETTINGS.boschSmartHome, ...parsed.boschSmartHome },
    fritzBox: { ...DEFAULT_SETTINGS.fritzBox, ...parsed.fritzBox },
    zigbee2mqtt: { ...DEFAULT_SETTINGS.zigbee2mqtt, ...parsed.zigbee2mqtt },
    wallDisplay: normalizeWallDisplay(parsed.wallDisplay),
    agent: normalizeAgentSettings(parsed.agent),
    weather: { ...DEFAULT_SETTINGS.weather, ...parsed.weather },
    dashboardPrefs: {
      ...DEFAULT_SETTINGS.dashboardPrefs,
      ...parsed.dashboardPrefs,
      mediaAccounts: {
        ...DEFAULT_SETTINGS.dashboardPrefs.mediaAccounts,
        ...parsed.dashboardPrefs?.mediaAccounts,
      },
    },
    spotify: { ...DEFAULT_SETTINGS.spotify, ...parsed.spotify },
    youtube: { ...DEFAULT_SETTINGS.youtube, ...parsed.youtube },
    bring: { ...DEFAULT_SETTINGS.bring, ...parsed.bring },
    transitSocial: (() => {
      const mergedTs = {
        ...DEFAULT_SETTINGS.transitSocial!,
        ...parsed.transitSocial,
        channels: Array.isArray(parsed.transitSocial?.channels)
          ? parsed.transitSocial.channels
          : DEFAULT_SETTINGS.transitSocial!.channels,
        filter: {
          ...DEFAULT_SETTINGS.transitSocial!.filter,
          ...parsed.transitSocial?.filter,
        },
        bvgApi: {
          ...DEFAULT_SETTINGS.transitSocial!.bvgApi!,
          ...parsed.transitSocial?.bvgApi,
          stops: Array.isArray(parsed.transitSocial?.bvgApi?.stops)
            ? parsed.transitSocial.bvgApi.stops
            : DEFAULT_SETTINGS.transitSocial!.bvgApi!.stops,
        },
      };
      // Upgrade legacy configs that only had tokenless X/Instagram defaults by adding working open Bluesky/Mastodon feeds
      const hasOpenSocial = mergedTs.channels.some(
        (c) => c.platform === 'bluesky' || c.platform === 'mastodon'
      );
      if (!hasOpenSocial) {
        const openDefaults = DEFAULT_SETTINGS.transitSocial!.channels.filter(
          (c) => c.platform === 'bluesky' || c.platform === 'mastodon'
        );
        const hasXAuth = Boolean(mergedTs.xBearerToken?.trim() || mergedTs.nitterInstanceUrl?.trim());
        const hasIgAuth = Boolean(mergedTs.instagramAccessToken?.trim());
        const migratedExisting = mergedTs.channels.map((c) => {
          if (c.platform === 'x' && !hasXAuth && !c.rssBridgeUrl?.trim()) {
            return { ...c, enabled: false };
          }
          if (c.platform === 'instagram' && !hasIgAuth && !c.rssBridgeUrl?.trim()) {
            return { ...c, enabled: false };
          }
          return c;
        });
        mergedTs.channels = [...openDefaults, ...migratedExisting];
      }
      return mergedTs;
    })(),
    cameras: parsed.cameras
      ? {
          ...DEFAULT_SETTINGS.cameras!,
          ...parsed.cameras,
          cameras: Array.isArray(parsed.cameras.cameras)
            ? parsed.cameras.cameras
            : DEFAULT_SETTINGS.cameras!.cameras,
        }
      : DEFAULT_SETTINGS.cameras,
    scanPorts: parsed.scanPorts?.length ? parsed.scanPorts : DEFAULT_SCAN_PORTS,
    autoScanIntervalSec:
      typeof parsed.autoScanIntervalSec === 'number'
        ? parsed.autoScanIntervalSec
        : DEFAULT_SETTINGS.autoScanIntervalSec,
    automationCooldownMin:
      typeof parsed.automationCooldownMin === 'number'
        ? parsed.automationCooldownMin
        : DEFAULT_SETTINGS.automationCooldownMin,
    trustedMacs: parsed.trustedMacs ?? [],
    deviceOverrides:
      parsed.deviceOverrides && typeof parsed.deviceOverrides === 'object'
        ? parsed.deviceOverrides
        : {},
    roomlessDeviceRooms: sanitizeRoomlessAssignments(parsed.roomlessDeviceRooms),
    ...(isValidTimeZone(parsed.timeZone) ? { timeZone: parsed.timeZone.trim() } : {}),
    customServices: parsed.customServices ?? [],
    calendars: parsed.calendars ?? [],
    automations: parsed.automations?.length ? parsed.automations : DEFAULT_AUTOMATIONS,
  };
}

export function isRedactedOrEmptySecret(val: unknown): boolean {
  if (typeof val !== 'string') return true;
  const trimmed = val.trim();
  if (!trimmed) return true;
  if (trimmed === '__REDACTED__') return true;
  if (/^[*•·]+$/.test(trimmed)) return true;
  return false;
}

export function redactUrlCredentials(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    if (u.username || u.password) {
      u.username = '';
      u.password = '';
      return u.toString();
    }
    return rawUrl;
  } catch {
    return rawUrl;
  }
}

function keepSecret(
  existingVal: string | undefined,
  incomingVal: string | undefined,
  allowClear = false
): string {
  if (allowClear) return typeof incomingVal === 'string' ? incomingVal : '';
  if (isRedactedOrEmptySecret(incomingVal)) {
    return existingVal ?? '';
  }
  return incomingVal as string;
}

function keepSecretOpt(
  existingVal: string | undefined,
  incomingVal: string | undefined,
  allowClear = false
): string | undefined {
  if (allowClear) {
    return typeof incomingVal === 'string' && incomingVal.length > 0 ? incomingVal : undefined;
  }
  if (isRedactedOrEmptySecret(incomingVal)) {
    return existingVal;
  }
  return incomingVal;
}

function keepCameraUrl(
  existingUrl: string | undefined,
  incomingUrl: string | undefined,
  allowClear = false
): string {
  if (allowClear) return typeof incomingUrl === 'string' ? incomingUrl : '';
  if (isRedactedOrEmptySecret(incomingUrl)) return existingUrl ?? '';
  const inc = (incomingUrl as string).trim();
  if (existingUrl && redactUrlCredentials(existingUrl) === inc) {
    return existingUrl;
  }
  return inc;
}

export type { ConfiguredSecretFlags };

/**
 * Single source of truth for "Bring! is connected": enabled AND usable credentials
 * (access token, refresh token, or email + password). Used for server auto-sync and
 * exposed to clients as `configuredSecrets.bringConnected` (clients never see the secrets).
 */
export function isBringConnected(bring: IntegrationSettings['bring'] | undefined): boolean {
  if (!bring?.enabled) return false;
  return Boolean(
    bring.accessToken?.trim() ||
      bring.refreshToken?.trim() ||
      (bring.email?.trim() && bring.password?.trim())
  );
}

export function getConfiguredSecretFlags(settings: IntegrationSettings): ConfiguredSecretFlags {
  return {
    hueApiKey: Boolean(settings.hue?.apiKey?.trim()),
    boschClientKeyPem: Boolean(settings.boschSmartHome?.clientKeyPem?.trim()),
    boschClientCertPem: Boolean(settings.boschSmartHome?.clientCertPem?.trim()),
    boschSystemPassword: Boolean(settings.boschSmartHome?.systemPassword?.trim()),
    homeAssistantToken: Boolean(settings.homeAssistant?.token?.trim()),
    spotifyClientSecret: Boolean(settings.spotify?.clientSecret?.trim()),
    youtubeClientSecret: Boolean(settings.youtube?.clientSecret?.trim()),
    bringPassword: Boolean(settings.bring?.password?.trim()),
    bringAccessToken: Boolean(settings.bring?.accessToken?.trim()),
    bringRefreshToken: Boolean(settings.bring?.refreshToken?.trim()),
    bringConnected: isBringConnected(settings.bring),
    transitXBearerToken: Boolean(settings.transitSocial?.xBearerToken?.trim()),
    transitInstagramToken: Boolean(settings.transitSocial?.instagramAccessToken?.trim()),
    wallDisplayPassword: Boolean(settings.wallDisplay?.password),
    geminiKey: Boolean(settings.agent?.geminiApiKey?.trim()),
    calendars: Object.fromEntries(
      (settings.calendars ?? []).map((cal) => [
        cal.id,
        {
          password: Boolean(cal.password?.trim()),
          clientSecret: Boolean(cal.clientSecret?.trim()),
          accessToken: Boolean(cal.accessToken?.trim()),
          refreshToken: Boolean(cal.refreshToken?.trim()),
        },
      ])
    ),
  };
}

/**
 * Ensures incoming settings payloads (e.g. from PUT /api/settings after a redacted GET)
 * NEVER overwrite existing non-empty secrets with empty strings or redaction placeholders
 * unless explicitly listed in `clearSecrets`.
 */
export function preserveExistingSecrets(
  existing: IntegrationSettings,
  incoming: IntegrationSettings,
  clearSecrets?: string[]
): IntegrationSettings {
  const clearSet = new Set(Array.isArray(clearSecrets) ? clearSecrets : []);
  const canClear = (key: string) => clearSet.has(key);

  const existingCalendarsById = new Map((existing.calendars ?? []).map((c) => [c.id, c]));
  const existingCamerasById = new Map((existing.cameras?.cameras ?? []).map((c) => [c.id, c]));

  return {
    ...incoming,
    // The wall display config (incl. password) belongs to the server: only `PUT /api/display/config` writes it
    wallDisplay: normalizeWallDisplay(existing.wallDisplay),
    // The Gemini key never travels to clients: an empty or redacted field keeps the stored one (clear via `clearSecrets`)
    agent: incoming.agent
      ? normalizeAgentSettings({
          ...incoming.agent,
          geminiApiKey: keepSecret(existing.agent?.geminiApiKey, incoming.agent.geminiApiKey, canClear('agent.geminiApiKey')),
        })
      : existing.agent,
    dashboardPrefs: {
      ...incoming.dashboardPrefs,
      adminPasswordHash: existing.dashboardPrefs?.adminPasswordHash ?? '',
      adminPinHash: existing.dashboardPrefs?.adminPinHash ?? '',
      adminPin: keepSecret(
        existing.dashboardPrefs?.adminPin,
        incoming.dashboardPrefs?.adminPin,
        canClear('dashboardPrefs.adminPin')
      ),
    },
    homeAssistant: {
      ...incoming.homeAssistant,
      token: keepSecret(
        existing.homeAssistant?.token,
        incoming.homeAssistant?.token,
        canClear('homeAssistant.token')
      ),
    },
    hue: {
      ...incoming.hue,
      apiKey: keepSecret(existing.hue?.apiKey, incoming.hue?.apiKey, canClear('hue.apiKey')),
    },
    boschSmartHome: {
      ...incoming.boschSmartHome,
      systemPassword: keepSecret(
        existing.boschSmartHome?.systemPassword,
        incoming.boschSmartHome?.systemPassword,
        canClear('boschSmartHome.systemPassword')
      ),
      clientKeyPem: keepSecretOpt(
        existing.boschSmartHome?.clientKeyPem,
        incoming.boschSmartHome?.clientKeyPem,
        canClear('boschSmartHome.clientKeyPem')
      ),
      clientCertPem: keepSecretOpt(
        existing.boschSmartHome?.clientCertPem,
        incoming.boschSmartHome?.clientCertPem,
        canClear('boschSmartHome.clientCertPem')
      ),
    },
    spotify: {
      ...incoming.spotify,
      clientSecret: keepSecret(
        existing.spotify?.clientSecret,
        incoming.spotify?.clientSecret,
        canClear('spotify.clientSecret')
      ),
      accessToken: keepSecretOpt(
        existing.spotify?.accessToken,
        incoming.spotify?.accessToken,
        canClear('spotify.accessToken')
      ),
      refreshToken: keepSecretOpt(
        existing.spotify?.refreshToken,
        incoming.spotify?.refreshToken,
        canClear('spotify.refreshToken')
      ),
    },
    youtube: {
      ...incoming.youtube,
      clientSecret: keepSecret(
        existing.youtube?.clientSecret,
        incoming.youtube?.clientSecret,
        canClear('youtube.clientSecret')
      ),
      accessToken: keepSecretOpt(
        existing.youtube?.accessToken,
        incoming.youtube?.accessToken,
        canClear('youtube.accessToken')
      ),
      refreshToken: keepSecretOpt(
        existing.youtube?.refreshToken,
        incoming.youtube?.refreshToken,
        canClear('youtube.refreshToken')
      ),
    },
    bring: {
      ...incoming.bring,
      password: keepSecretOpt(
        existing.bring?.password,
        incoming.bring?.password,
        canClear('bring.password')
      ),
      // The Bring! session belongs to the server: it rotates the tokens on its own, so whatever a
      // client sends back may already be used up. Only `/api/bring/*` sets these fields.
      accessToken: canClear('bring.accessToken') ? undefined : existing.bring?.accessToken,
      refreshToken: canClear('bring.refreshToken') ? undefined : existing.bring?.refreshToken,
      userUuid: existing.bring?.userUuid,
    },
    transitSocial: incoming.transitSocial
      ? {
          ...incoming.transitSocial,
          xBearerToken: keepSecretOpt(
            existing.transitSocial?.xBearerToken,
            incoming.transitSocial.xBearerToken,
            canClear('transitSocial.xBearerToken')
          ),
          instagramAccessToken: keepSecretOpt(
            existing.transitSocial?.instagramAccessToken,
            incoming.transitSocial.instagramAccessToken,
            canClear('transitSocial.instagramAccessToken')
          ),
        }
      : incoming.transitSocial,
    calendars: (incoming.calendars ?? []).map((cal) => {
      const prev = existingCalendarsById.get(cal.id);
      if (!prev) {
        // Clients never see a client secret: a newly imported calendar of a known OAuth client inherits it
        const clientId = cal.clientId?.trim();
        if (!clientId || !isRedactedOrEmptySecret(cal.clientSecret)) return cal;
        const sibling = (existing.calendars ?? []).find(
          (c) => c.clientId?.trim() === clientId && !isRedactedOrEmptySecret(c.clientSecret)
        );
        return sibling ? { ...cal, clientSecret: sibling.clientSecret } : cal;
      }
      return {
        ...cal,
        password: keepSecretOpt(prev.password, cal.password, canClear(`calendars.${cal.id}.password`)),
        clientSecret: keepSecretOpt(
          prev.clientSecret,
          cal.clientSecret,
          canClear(`calendars.${cal.id}.clientSecret`)
        ),
        accessToken: keepSecretOpt(
          prev.accessToken,
          cal.accessToken,
          canClear(`calendars.${cal.id}.accessToken`)
        ),
        refreshToken: keepSecretOpt(
          prev.refreshToken,
          cal.refreshToken,
          canClear(`calendars.${cal.id}.refreshToken`)
        ),
      };
    }),
    cameras: incoming.cameras
      ? {
          ...incoming.cameras,
          ffmpegPath: keepSecretOpt(
            existing.cameras?.ffmpegPath,
            incoming.cameras.ffmpegPath,
            canClear('cameras.ffmpegPath')
          ),
          cameras: (incoming.cameras.cameras ?? []).map((cam) => {
            const prev = existingCamerasById.get(cam.id);
            if (!prev) return cam;
            return {
              ...cam,
              mainStreamUrl: keepCameraUrl(
                prev.mainStreamUrl,
                cam.mainStreamUrl,
                canClear(`cameras.${cam.id}.mainStreamUrl`)
              ),
              subStreamUrl: cam.subStreamUrl !== undefined || prev.subStreamUrl !== undefined
                ? keepCameraUrl(
                    prev.subStreamUrl,
                    cam.subStreamUrl,
                    canClear(`cameras.${cam.id}.subStreamUrl`)
                  ) || undefined
                : undefined,
            };
          }),
        }
      : incoming.cameras,
  };
}

export async function saveSettings(next: IntegrationSettings): Promise<IntegrationSettings> {
  writeSettings(openDatabase(), next);
  return next;
}
