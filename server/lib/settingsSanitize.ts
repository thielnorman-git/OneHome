import { isValidTimeZone } from '../../shared/timeZone.js';
/** Redaction of secrets before settings leave the server. */
import { type IntegrationSettings } from '../../shared/types.js';
import { getConfiguredSecretFlags } from '../configStore.js';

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

export function sanitizeSettingsForClient(
  settings: IntegrationSettings,
  isAdmin: boolean
): IntegrationSettings {
  const configuredSecrets = getConfiguredSecretFlags(settings);
  // Not a secret: every client needs the household zone for days and expiry
  const systemTimeZone = isValidTimeZone(process.env.TZ) ? process.env.TZ!.trim() : undefined;
  if (isAdmin) {
    return {
      ...settings,
      systemTimeZone,
      dashboardPrefs: {
        ...settings.dashboardPrefs,
        adminPasswordHash: '',
        adminPinHash: '',
      },
      // Never the remote admin password, not even for admins (status via configuredSecrets)
      wallDisplay: settings.wallDisplay ? { ...settings.wallDisplay, password: '' } : settings.wallDisplay,
      configuredSecrets,
    } as IntegrationSettings;
  }
  return {
    ...settings,
    systemTimeZone,
    dashboardPrefs: {
      ...settings.dashboardPrefs,
      adminPasswordHash: '',
      adminPinHash: '',
      adminPin: '',
    },
    // Zero-leakage: other profiles learn nothing about the wall display integration
    wallDisplay: undefined,
    homeAssistant: {
      ...settings.homeAssistant,
      token: '',
    },
    hue: {
      ...settings.hue,
      apiKey: '',
    },
    boschSmartHome: {
      ...settings.boschSmartHome,
      systemPassword: '',
      clientKeyPem: '',
    },
    spotify: {
      ...settings.spotify,
      clientSecret: '',
      accessToken: '',
      refreshToken: '',
    },
    youtube: {
      ...settings.youtube,
      clientSecret: '',
      accessToken: '',
      refreshToken: '',
    },
    bring: {
      ...settings.bring,
      password: '',
      accessToken: '',
      refreshToken: '',
    },
    transitSocial: settings.transitSocial
      ? {
          ...settings.transitSocial,
          xBearerToken: '',
          instagramAccessToken: '',
        }
      : settings.transitSocial,
    calendars: (settings.calendars ?? []).map((cal) => ({
      ...cal,
      password: '',
      clientSecret: '',
      accessToken: '',
      refreshToken: '',
    })),
    cameras: settings.cameras
      ? {
          ...settings.cameras,
          ffmpegPath: '',
          cameras: (settings.cameras.cameras ?? []).map((cam) => ({
            ...cam,
            mainStreamUrl: redactUrlCredentials(cam.mainStreamUrl),
            subStreamUrl: cam.subStreamUrl ? redactUrlCredentials(cam.subStreamUrl) : cam.subStreamUrl,
          })),
        }
      : settings.cameras,
    configuredSecrets: { ...configuredSecrets, wallDisplayPassword: false },
  } as IntegrationSettings;
}
