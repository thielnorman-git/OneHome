import express from 'express';
import type { FamilyProfile, SpotifySettings } from '../../shared/types.js';
import { saveSettings } from '../configStore.js';
import type { AppContext } from '../context.js';
import { normalizeProfile, saveHubData } from '../hubStore.js';
import { escapeHtml, safeJsonForScript } from '../lib/html.js';
import { logEvent } from '../logger.js';
import { extractRequestSession, filterMediaPresetsForProfile, saveProfilesStore } from '../profileStore.js';
import {
  buildSpotifyAuthUrl,
  exchangeSpotifyCode,
  fetchSpotifyContextTracks,
  fetchSpotifyLibrary,
  getSpotifyPlaybackToken,
  resolveMediaUrlMetadata,
  searchAllMedia,
} from '../spotify.js';
import { fetchYouTubeLibrary } from '../youtube.js';

interface Deps {
  /** Listening port, fallback for the Spotify redirect URI when the request has no Host header. */
  port: number;
  requireAdminProfile: (req: express.Request, res: express.Response) => boolean;
}

/** Spotify (strictly per profile), YouTube and the unified media search. */
export function createMediaRouter(ctx: AppContext, { port: PORT, requireAdminProfile }: Deps) {
  const { state, sessionAuth, httpsEnabled: HTTPS_ENABLED } = ctx;
  const router = express.Router();

  // ── Spotify OAuth & Unified Media Search (Central App Creds + Strictly Isolated Per-Profile User Tokens) ──
  const pendingSpotifyOAuth = new Map<
    string,
    { profileId?: string; clientId: string; clientSecret: string; redirectUri: string; createdAt: number }
  >();

  function resolveSpotifyConfigForRequest(req: express.Request): {
    profile: FamilyProfile | null;
    config: SpotifySettings;
    appConfigured: boolean;
    hasUserTokens: boolean;
  } {
    const profiles = state.hub.familyProfiles ?? [];
    const session = extractRequestSession(req, profiles, sessionAuth);
    // Strictly resolve ONLY from the authenticated/active session profile (never fall back to admin/default/other profile!)
    const profile = session.profile;

    // App credentials (clientId / clientSecret) are ALWAYS read from central system settings
    const centralClientId = (state.settings.spotify.clientId || '').trim();
    const centralClientSecret = (state.settings.spotify.clientSecret || '').trim();
    const appConfigured = Boolean(centralClientId && centralClientSecret);

    if (!profile) {
      return {
        profile: null,
        config: { enabled: false, clientId: '', clientSecret: '' },
        appConfigured,
        hasUserTokens: false,
      };
    }

    // User OAuth tokens are STRICTLY isolated per profile (never shared across profiles or from global settings!)
    const ps = profile.personalSettings ?? {};
    const hasUserTokens = Boolean(ps.spotifyAccessToken?.trim() || ps.spotifyRefreshToken?.trim());
    const config: SpotifySettings = {
      enabled: appConfigured,
      clientId: centralClientId,
      clientSecret: centralClientSecret,
      accessToken: ps.spotifyAccessToken,
      refreshToken: ps.spotifyRefreshToken,
      tokenExpiry: ps.spotifyTokenExpiry,
      displayName: ps.spotifyDisplayName || profile.displayName,
    };
    return { profile, config, appConfigured, hasUserTokens };
  }

  async function persistSpotifyForProfile(
    profileId: string,
    patch: {
      spotifyClientId?: string;
      spotifyClientSecret?: string;
      spotifyAccessToken?: string | undefined;
      spotifyRefreshToken?: string | undefined;
      spotifyTokenExpiry?: number | undefined;
      spotifyDisplayName?: string | undefined;
      spotifyScopes?: string | undefined;
      spotifyConnected?: boolean;
    }
  ): Promise<FamilyProfile | null> {
    const existing = state.hub.familyProfiles ?? [];
    const target = existing.find((p) => p.id === profileId);
    if (!target) return null;

    const updated = normalizeProfile({
      ...target,
      personalSettings: {
        ...(target.personalSettings ?? {}),
        ...patch,
      },
      updatedAt: new Date().toISOString(),
    });
    const persistedProfiles = await saveProfilesStore(
      existing.map((p) => (p.id === profileId ? updated : p))
    );
    state.hub = await saveHubData({
      ...state.hub,
      familyProfiles: persistedProfiles,
    });
    return updated;
  }

  router.post('/api/spotify/auth-url', (req, res) => {
    const body = (req.body ?? {}) as {
      clientId?: string;
      clientSecret?: string;
      redirectUri?: string;
    };
    const resolved = resolveSpotifyConfigForRequest(req);
    const clientId = (body.clientId || resolved.config.clientId || '').trim();
    const clientSecret = (body.clientSecret || resolved.config.clientSecret || '').trim();
    const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]?.trim();
    const activeProto = forwardedProto || (HTTPS_ENABLED || req.secure ? 'https' : 'http');
    const activeHost = req.headers.host || `localhost:${PORT}`;
    const resolvedRedirectUri = (body.redirectUri?.trim() || `${activeProto}://${activeHost}/api/spotify/callback`);

    if (!clientId || !clientSecret || !resolvedRedirectUri) {
      res.status(400).json({
        ok: false,
        error: 'Spotify Client ID und Client Secret müssen zuerst vom Admin in den System-Einstellungen hinterlegt werden.',
      });
      return;
    }
    if (!resolved.profile) {
      res.status(400).json({
        ok: false,
        error: 'Bitte wähle zuerst ein Benutzerprofil aus.',
      });
      return;
    }
    const oauthState = `sp_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    pendingSpotifyOAuth.set(oauthState, {
      profileId: resolved.profile?.id,
      clientId,
      clientSecret,
      redirectUri: resolvedRedirectUri,
      createdAt: Date.now(),
    });
    const authUrl = buildSpotifyAuthUrl({
      clientId,
      redirectUri: resolvedRedirectUri,
      state: oauthState,
      showDialog: true,
    });
    res.json({ ok: true, authUrl, state: oauthState, redirectUri: resolvedRedirectUri });
  });

  router.get(['/api/spotify/callback', '/api/spotify/oauth/callback'], async (req, res) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const oauthState = typeof req.query.state === 'string' ? req.query.state : '';
    const errParam = typeof req.query.error === 'string' ? req.query.error : '';

    const renderPopup = (payload: Record<string, unknown>) => {
      const json = safeJsonForScript({ type: 'np-spotify-oauth', ...payload });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!doctype html><html><body style="background:#020617;color:#e2e8f0;font-family:sans-serif;padding:24px">
      <h3>${payload.ok ? 'Spotify-Bibliothek freigegeben' : 'Spotify-Autorisierung fehlgeschlagen'}</h3>
      <p>${payload.ok ? 'Du kannst dieses Fenster schließen oder wirst automatisch zurückgeleitet.' : escapeHtml(payload.error || 'Error')}</p>
      <script>
        if (window.opener) {
          window.opener.postMessage(${json}, window.location.origin);
          setTimeout(() => window.close(), 700);
        } else {
          setTimeout(() => { window.location.href = '/?tab=media'; }, 900);
        }
      </script>
    </body></html>`);
    };

    if (errParam) {
      renderPopup({ ok: false, error: errParam });
      return;
    }
    const pending = pendingSpotifyOAuth.get(oauthState);
    pendingSpotifyOAuth.delete(oauthState);
    if (!pending || !code) {
      renderPopup({ ok: false, error: 'Missing or expired Spotify OAuth state/code.' });
      return;
    }

    const exchanged = await exchangeSpotifyCode({
      code,
      clientId: pending.clientId,
      clientSecret: pending.clientSecret,
      redirectUri: pending.redirectUri,
    });

    if (exchanged.ok && exchanged.accessToken && pending.profileId) {
      const existingProfile = (state.hub.familyProfiles ?? []).find(
        (p) => p.id === pending.profileId
      );
      await persistSpotifyForProfile(pending.profileId, {
        spotifyAccessToken: exchanged.accessToken,
        spotifyRefreshToken:
          exchanged.refreshToken ?? existingProfile?.personalSettings?.spotifyRefreshToken,
        spotifyTokenExpiry: exchanged.tokenExpiry,
        spotifyDisplayName: exchanged.displayName ?? existingProfile?.displayName,
        spotifyScopes: exchanged.scope,
        spotifyConnected: true,
      });
      logEvent(
        'info',
        'spotify',
        `Linked Spotify library (${exchanged.displayName ?? 'user'}) for profile ${existingProfile?.displayName ?? pending.profileId}`
      );
    }

    renderPopup({
      ok: exchanged.ok,
      displayName: exchanged.displayName,
      profileId: pending.profileId,
      ...(exchanged.error ? { error: exchanged.error } : {}),
    });
  });

  router.get('/api/spotify/library', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const { profile, config, appConfigured, hasUserTokens } = resolveSpotifyConfigForRequest(req);
    if (!profile) {
      res.json({ ok: true, connected: false, configured: false, sections: [], items: [] });
      return;
    }
    const ps = profile.personalSettings ?? {};
    const profileMarkedConnected = Boolean(ps.spotifyConnected);

    // Strictly isolated per profile: if THIS profile has no own OAuth tokens, return empty library & connected: false
    if (!hasUserTokens) {
      res.json({
        ok: true,
        connected: false,
        configured: Boolean(appConfigured),
        needsUserAuth: true,
        sections: [],
        items: [],
      });
      return;
    }

    const { response, refreshed } = await fetchSpotifyLibrary(config);
    if (refreshed) {
      await persistSpotifyForProfile(profile.id, {
        spotifyAccessToken: refreshed.accessToken ?? config.accessToken,
        spotifyRefreshToken: refreshed.refreshToken ?? config.refreshToken,
        spotifyTokenExpiry: refreshed.tokenExpiry ?? config.tokenExpiry,
        spotifyDisplayName: config.displayName,
        spotifyConnected: true,
      });
    }
    const effectiveConnected = Boolean(response.connected || profileMarkedConnected);
    const errorMessage = response.errorMessage || response.error;
    res.json({
      ...response,
      connected: effectiveConnected,
      configured: Boolean(appConfigured || effectiveConnected),
      needsUserAuth: Boolean(response.needsUserAuth),
      ...(errorMessage ? { errorMessage } : {}),
      accountName:
        response.accountName ||
        ps.spotifyDisplayName ||
        (effectiveConnected ? profile.displayName : undefined),
    });
  });

  router.get('/api/spotify/token', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const { profile, config, hasUserTokens } = resolveSpotifyConfigForRequest(req);
    if (!profile || !hasUserTokens) {
      res.json({ ok: true, connected: false });
      return;
    }
    const result = await getSpotifyPlaybackToken(config);
    if (result.refreshed) {
      await persistSpotifyForProfile(profile.id, {
        spotifyAccessToken: result.refreshed.accessToken ?? config.accessToken,
        spotifyRefreshToken: config.refreshToken,
        spotifyTokenExpiry: result.refreshed.tokenExpiry ?? config.tokenExpiry,
        spotifyDisplayName: config.displayName,
        spotifyConnected: true,
      });
    }
    res.json({
      ok: true,
      connected: result.connected,
      accessToken: result.accessToken,
      accountName: result.accountName || (result.connected ? profile.displayName : undefined),
    });
  });

  router.get('/api/spotify/context', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const uri = typeof req.query.uri === 'string' ? req.query.uri.trim() : '';
    if (!uri) {
      res.status(400).json({ ok: false, tracks: [], error: 'Missing Spotify URI.' });
      return;
    }
    const { profile, config, hasUserTokens } = resolveSpotifyConfigForRequest(req);
    if (!profile || !hasUserTokens) {
      res.json({ ok: false, tracks: [], error: 'Spotify-Freigabe im Profil erforderlich.' });
      return;
    }
    const { response, refreshed } = await fetchSpotifyContextTracks(config, uri);
    if (refreshed) {
      await persistSpotifyForProfile(profile.id, {
        spotifyAccessToken: refreshed.accessToken ?? config.accessToken,
        spotifyRefreshToken: refreshed.refreshToken ?? config.refreshToken,
        spotifyTokenExpiry: refreshed.tokenExpiry ?? config.tokenExpiry,
        spotifyDisplayName: config.displayName,
        spotifyConnected: true,
      });
    }
    res.json(response);
  });

  router.post('/api/spotify/disconnect', async (req, res) => {
    const { profile } = resolveSpotifyConfigForRequest(req);
    if (profile) {
      await persistSpotifyForProfile(profile.id, {
        spotifyAccessToken: undefined,
        spotifyRefreshToken: undefined,
        spotifyTokenExpiry: undefined,
        spotifyDisplayName: undefined,
        spotifyScopes: undefined,
        spotifyConnected: false,
      });
    }
    res.json({ ok: true });
  });

  router.post('/api/youtube/disconnect', async (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    state.settings = await saveSettings({
      ...state.settings,
      youtube: {
        ...state.settings.youtube,
        accessToken: undefined,
        refreshToken: undefined,
        tokenExpiry: undefined,
        channelTitle: undefined,
      },
    });
    res.json({ ok: true });
  });

  // ── YouTube Personal Library ──────────────────────────────────────────────────
  router.get('/api/youtube/library', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const { response, refreshed } = await fetchYouTubeLibrary(state.settings.youtube);
    if (refreshed) {
      state.settings = await saveSettings({
        ...state.settings,
        youtube: { ...state.settings.youtube, ...refreshed },
      });
    }
    res.json(response);
  });

  router.get('/api/media/search', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const srcRaw = typeof req.query.source === 'string' ? req.query.source : 'all';
    const source = ['all', 'radio', 'spotify', 'youtube'].includes(srcRaw)
      ? (srcRaw as 'all' | 'radio' | 'spotify' | 'youtube')
      : 'all';
    const { profile, config, appConfigured, hasUserTokens } = resolveSpotifyConfigForRequest(req);
    const isolatedPresets = filterMediaPresetsForProfile(state.hub.mediaPresets, profile);
    const spotifySearchCfg: SpotifySettings = hasUserTokens
      ? config
      : {
          enabled: appConfigured,
          clientId: state.settings.spotify.clientId,
          clientSecret: state.settings.spotify.clientSecret,
        };
    const out = await searchAllMedia({
      query: q,
      source,
      spotify: spotifySearchCfg,
      youtube: state.settings.youtube,
      savedPresets: isolatedPresets,
    });
    res.json(out);
  });

  router.post('/api/media/resolve', async (req, res) => {
    const { url } = (req.body ?? {}) as { url?: string };
    const meta = await resolveMediaUrlMetadata(url ?? '');
    res.json(meta);
  });

  return router;
}
