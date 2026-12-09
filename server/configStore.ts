import fs from 'node:fs/promises';
import path from 'node:path';
import type { AutomationRule, IntegrationSettings } from '../shared/types.js';
import { getDataDir } from './dataDir.js';
import { writeJsonAtomic } from './atomicFile.js';

const DATA_DIR = getDataDir();
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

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
    designPreset: 'default',
    colorMode: 'dark',
    navLayout: 'top',
    tabStyle: 'classic',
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
  customServices: [],
  calendars: [],
  automations: DEFAULT_AUTOMATIONS,
};

export async function loadSettings(): Promise<IntegrationSettings> {
  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const raw = await fs.readFile(SETTINGS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<IntegrationSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      homeAssistant: { ...DEFAULT_SETTINGS.homeAssistant, ...parsed.homeAssistant },
      hue: { ...DEFAULT_SETTINGS.hue, ...parsed.hue },
      boschSmartHome: { ...DEFAULT_SETTINGS.boschSmartHome, ...parsed.boschSmartHome },
      fritzBox: { ...DEFAULT_SETTINGS.fritzBox, ...parsed.fritzBox },
      zigbee2mqtt: { ...DEFAULT_SETTINGS.zigbee2mqtt, ...parsed.zigbee2mqtt },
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
      customServices: parsed.customServices ?? [],
      calendars: parsed.calendars ?? [],
      automations: parsed.automations?.length ? parsed.automations : DEFAULT_AUTOMATIONS,
    };
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

export async function saveSettings(next: IntegrationSettings): Promise<IntegrationSettings> {
  await writeJsonAtomic(SETTINGS_FILE, next, { mode: 0o600 });
  return next;
}
