import { isValidTimeZone } from '../../shared/timeZone.js';
/** Redaction of secrets before settings leave the server. */
import { type CalendarSource, type IntegrationSettings } from '../../shared/types.js';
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

/**
 * A calendar source without its credentials (WebUntis/CalDAV password, OAuth client secret and tokens).
 * `keepUrl: false` also drops the feed URL: a private iCal address is itself a credential.
 */
export function redactCalendarSource(source: CalendarSource, keepUrl: boolean): CalendarSource {
  return {
    ...source,
    password: '',
    clientSecret: '',
    accessToken: '',
    refreshToken: '',
    ...(keepUrl ? {} : { url: '' }),
  };
}

export function redactCalendarSources(sources: CalendarSource[] | undefined, keepUrl: boolean): CalendarSource[] {
  return (sources ?? []).map((source) => redactCalendarSource(source, keepUrl));
}

/** The Bring! block as a client may see it: account and list, never password or session tokens. */
export function redactBringSettings(bring: IntegrationSettings['bring']): IntegrationSettings['bring'] {
  return { ...bring, password: '', accessToken: '', refreshToken: '' };
}

/**
 * Secrets never leave the server, not even for admin sessions: the client sees
 * `configuredSecrets` and sends empty fields back, which `preserveExistingSecrets` keeps as stored.
 */
function redactSecrets(settings: IntegrationSettings, isAdmin: boolean): IntegrationSettings {
  return {
    ...settings,
    homeAssistant: { ...settings.homeAssistant, token: '' },
    hue: { ...settings.hue, apiKey: '' },
    boschSmartHome: { ...settings.boschSmartHome, systemPassword: '', clientKeyPem: '' },
    spotify: { ...settings.spotify, clientSecret: '', accessToken: '', refreshToken: '' },
    youtube: { ...settings.youtube, clientSecret: '', accessToken: '', refreshToken: '' },
    bring: redactBringSettings(settings.bring),
    agent: settings.agent ? { ...settings.agent, geminiApiKey: '' } : settings.agent,
    transitSocial: settings.transitSocial
      ? { ...settings.transitSocial, xBearerToken: '', instagramAccessToken: '' }
      : settings.transitSocial,
    // Admins edit the feed URLs; for everyone else a private iCal address is a credential
    calendars: redactCalendarSources(settings.calendars, isAdmin),
  };
}

export function sanitizeSettingsForClient(
  settings: IntegrationSettings,
  isAdmin: boolean
): IntegrationSettings {
  const configuredSecrets = getConfiguredSecretFlags(settings);
  // Not a secret: every client needs the household zone for days and expiry
  const systemTimeZone = isValidTimeZone(process.env.TZ) ? process.env.TZ!.trim() : undefined;
  const redacted = redactSecrets(settings, isAdmin);
  if (isAdmin) {
    return {
      ...redacted,
      systemTimeZone,
      dashboardPrefs: {
        ...settings.dashboardPrefs,
        adminPasswordHash: '',
        adminPinHash: '',
        adminPin: '',
      },
      // Never the remote admin password, not even for admins (status via configuredSecrets)
      wallDisplay: settings.wallDisplay ? { ...settings.wallDisplay, password: '' } : settings.wallDisplay,
      configuredSecrets,
    } as IntegrationSettings;
  }
  return {
    ...redacted,
    systemTimeZone,
    dashboardPrefs: {
      ...settings.dashboardPrefs,
      adminPasswordHash: '',
      adminPinHash: '',
      adminPin: '',
    },
    // Zero-leakage: other profiles learn nothing about the wall display integration
    wallDisplay: undefined,
    agent: undefined,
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
    configuredSecrets: { ...configuredSecrets, wallDisplayPassword: false, geminiKey: false, calendars: {} },
  } as IntegrationSettings;
}
