import type { MediaLibraryResponse, MediaLibrarySection, MediaSearchResult, YouTubeSettings } from '../shared/types.js';
import { logEvent } from './logger.js';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const YOUTUBE_API = 'https://www.googleapis.com/youtube/v3';

export function buildYouTubeAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const u = new URL(GOOGLE_AUTH_URL);
  u.searchParams.set('client_id', params.clientId.trim());
  u.searchParams.set('redirect_uri', params.redirectUri.trim());
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('scope', 'https://www.googleapis.com/auth/youtube.readonly');
  u.searchParams.set('access_type', 'offline');
  u.searchParams.set('prompt', 'consent');
  u.searchParams.set('state', params.state);
  return u.toString();
}

export async function exchangeYouTubeCode(params: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}): Promise<{
  ok: boolean;
  accessToken?: string;
  refreshToken?: string;
  tokenExpiry?: number;
  channelTitle?: string;
  error?: string;
}> {
  try {
    const body = new URLSearchParams({
      code: params.code,
      client_id: params.clientId.trim(),
      client_secret: params.clientSecret.trim(),
      redirect_uri: params.redirectUri.trim(),
      grant_type: 'authorization_code',
    });
    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const json = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };
    if (!res.ok || !json.access_token) {
      return { ok: false, error: json.error_description || json.error || `YouTube OAuth HTTP ${res.status}` };
    }

    let channelTitle: string | undefined;
    try {
      const chRes = await fetch(`${YOUTUBE_API}/channels?part=snippet&mine=true`, {
        headers: { Authorization: `Bearer ${json.access_token}` },
      });
      if (chRes.ok) {
        const ch = (await chRes.json()) as { items?: Array<{ snippet?: { title?: string } }> };
        channelTitle = ch.items?.[0]?.snippet?.title;
      }
    } catch {
      // optional
    }

    return {
      ok: true,
      accessToken: json.access_token,
      refreshToken: json.refresh_token,
      tokenExpiry: json.expires_in ? Date.now() + json.expires_in * 1000 : undefined,
      channelTitle,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'YouTube OAuth failed' };
  }
}

export async function getValidYouTubeAccessToken(
  cfg: YouTubeSettings,
  forceRefresh = false
): Promise<{ token: string | null; refreshed?: { accessToken: string; tokenExpiry?: number } }> {
  if (!forceRefresh && cfg.accessToken && (!cfg.tokenExpiry || cfg.tokenExpiry > Date.now() + 60_000)) {
    return { token: cfg.accessToken };
  }
  if (!cfg.refreshToken || !cfg.clientId?.trim() || !cfg.clientSecret?.trim()) {
    return { token: null };
  }

  try {
    const body = new URLSearchParams({
      refresh_token: cfg.refreshToken,
      client_id: cfg.clientId.trim(),
      client_secret: cfg.clientSecret.trim(),
      grant_type: 'refresh_token',
    });
    const res = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { token: null };
    const json = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!json.access_token) return { token: null };
    return {
      token: json.access_token,
      refreshed: {
        accessToken: json.access_token,
        tokenExpiry: json.expires_in ? Date.now() + json.expires_in * 1000 : undefined,
      },
    };
  } catch {
    return { token: null };
  }
}

export async function searchYouTubeAuthenticated(
  query: string,
  cfg: YouTubeSettings
): Promise<MediaSearchResult[]> {
  const { token } = await getValidYouTubeAccessToken(cfg);
  if (!token) return [];
  try {
    const res = await fetch(
      `${YOUTUBE_API}/search?part=snippet&type=video,playlist&maxResults=8&q=${encodeURIComponent(query)}`,
      { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) }
    );
    if (!res.ok) return [];
    const json = (await res.json()) as {
      items?: Array<{
        id?: { kind?: string; videoId?: string; playlistId?: string };
        snippet?: {
          title?: string;
          channelTitle?: string;
          thumbnails?: { medium?: { url?: string }; default?: { url?: string } };
        };
      }>;
    };
    const results: MediaSearchResult[] = [];
    for (const item of json.items ?? []) {
      const title = item.snippet?.title;
      if (!title) continue;
      if (item.id?.videoId) {
        results.push({
          id: `yt-api-${item.id.videoId}`,
          kind: 'youtube',
          title,
          subtitle: item.snippet?.channelTitle || 'YouTube',
          url: `https://www.youtube.com/watch?v=${item.id.videoId}`,
          artwork: item.snippet?.thumbnails?.medium?.url ?? item.snippet?.thumbnails?.default?.url,
        });
      } else if (item.id?.playlistId) {
        results.push({
          id: `yt-api-pl-${item.id.playlistId}`,
          kind: 'youtube',
          title,
          subtitle: `Playlist · ${item.snippet?.channelTitle || 'YouTube'}`,
          url: `https://www.youtube.com/playlist?list=${item.id.playlistId}`,
          artwork: item.snippet?.thumbnails?.medium?.url ?? item.snippet?.thumbnails?.default?.url,
        });
      }
    }
    return results;
  } catch (err) {
    logEvent('warn', 'youtube', 'Authenticated YouTube search failed', err instanceof Error ? err.message : String(err));
    return [];
  }
}

export async function fetchYouTubeLibrary(
  cfg: YouTubeSettings
): Promise<{ response: MediaLibraryResponse; refreshed?: { accessToken: string; tokenExpiry?: number } }> {
  let { token, refreshed } = await getValidYouTubeAccessToken(cfg);
  if (!token) {
    return {
      response: {
        ok: true,
        connected: false,
        accountName: cfg.channelTitle,
        sections: [],
        notice:
          'Verbinde dein YouTube-/Google-Konto per OAuth, um deine persönlichen Playlists, Abos und „Mag ich“-Videos direkt hier abzurufen.',
      },
    };
  }

  const sections: MediaLibrarySection[] = [];
  const loadYouTubeEndpoints = async (authHeaders: { Authorization: string }) =>
    Promise.all([
      fetch(`${YOUTUBE_API}/playlists?part=snippet,contentDetails&mine=true&maxResults=12`, {
        headers: authHeaders,
        signal: AbortSignal.timeout(6000),
      }).catch(() => null),
      fetch(`${YOUTUBE_API}/videos?part=snippet&myRating=like&maxResults=12`, {
        headers: authHeaders,
        signal: AbortSignal.timeout(6000),
      }).catch(() => null),
      fetch(`${YOUTUBE_API}/subscriptions?part=snippet&mine=true&maxResults=12`, {
        headers: authHeaders,
        signal: AbortSignal.timeout(6000),
      }).catch(() => null),
    ]);

  try {
    let [plRes, likedRes, subRes] = await loadYouTubeEndpoints({ Authorization: `Bearer ${token}` });

    const got401 = [plRes, likedRes, subRes].some((r) => r?.status === 401);
    if (got401 && cfg.refreshToken) {
      const retry = await getValidYouTubeAccessToken(cfg, true);
      if (retry.token) {
        token = retry.token;
        refreshed = retry.refreshed;
        [plRes, likedRes, subRes] = await loadYouTubeEndpoints({ Authorization: `Bearer ${token}` });
      }
    }

    const stillUnauthorized = [plRes, likedRes, subRes].every((r) => !r || r.status === 401) &&
      [plRes, likedRes, subRes].some((r) => r?.status === 401);
    if (stillUnauthorized) {
      return {
        response: {
          ok: false,
          connected: false,
          accountName: cfg.channelTitle,
          sections: [],
          error: 'YouTube-Sitzung abgelaufen (401). Bitte Konto erneut verbinden.',
        },
      };
    }

    if (plRes?.ok) {
      const data = (await plRes.json()) as {
        items?: Array<{
          id: string;
          snippet?: { title?: string; thumbnails?: { medium?: { url?: string } } };
          contentDetails?: { itemCount?: number };
        }>;
      };
      const items: MediaSearchResult[] = (data.items ?? []).map((p) => ({
        id: `yt-lib-pl-${p.id}`,
        kind: 'youtube',
        title: p.snippet?.title || 'Playlist',
        subtitle: `${p.contentDetails?.itemCount ?? 0} Videos`,
        url: `https://www.youtube.com/playlist?list=${p.id}`,
        artwork: p.snippet?.thumbnails?.medium?.url,
      }));
      if (items.length > 0) sections.push({ id: 'yt-playlists', title: 'Meine Playlists', items });
    }

    if (likedRes?.ok) {
      const data = (await likedRes.json()) as {
        items?: Array<{
          id: string;
          snippet?: { title?: string; channelTitle?: string; thumbnails?: { medium?: { url?: string } } };
        }>;
      };
      const items: MediaSearchResult[] = (data.items ?? []).map((v) => ({
        id: `yt-lib-like-${v.id}`,
        kind: 'youtube',
        title: v.snippet?.title || 'Video',
        subtitle: v.snippet?.channelTitle || 'YouTube',
        url: `https://www.youtube.com/watch?v=${v.id}`,
        artwork: v.snippet?.thumbnails?.medium?.url,
      }));
      if (items.length > 0) sections.push({ id: 'yt-liked', title: 'Videos mit „Mag ich“', items });
    }

    if (subRes?.ok) {
      const data = (await subRes.json()) as {
        items?: Array<{
          id: string;
          snippet?: {
            title?: string;
            resourceId?: { channelId?: string };
            thumbnails?: { medium?: { url?: string } };
          };
        }>;
      };
      const items: MediaSearchResult[] = (data.items ?? [])
        .filter((s) => s.snippet?.resourceId?.channelId)
        .map((s) => {
          const chId = s.snippet!.resourceId!.channelId!;
          // Channel uploads playlist is UC... -> UU...
          const uploadsList = chId.startsWith('UC') ? `UU${chId.slice(2)}` : chId;
          return {
            id: `yt-lib-sub-${s.id}`,
            kind: 'youtube',
            title: s.snippet?.title || 'Channel',
            subtitle: 'Abo · Neueste Uploads',
            url: `https://www.youtube.com/playlist?list=${uploadsList}`,
            artwork: s.snippet?.thumbnails?.medium?.url,
          };
        });
      if (items.length > 0) sections.push({ id: 'yt-subs', title: 'Meine Abos', items });
    }

    return {
      response: {
        ok: true,
        connected: true,
        accountName: cfg.channelTitle,
        sections,
      },
      refreshed,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'YouTube library error';
    logEvent('warn', 'youtube', 'Library load failed', msg);
    return {
      response: {
        ok: false,
        connected: true,
        accountName: cfg.channelTitle,
        sections,
        error: msg,
      },
      refreshed,
    };
  }
}
