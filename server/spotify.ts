import type {
  MediaLibraryNormalizedItem,
  MediaLibraryResponse,
  MediaLibrarySection,
  MediaPreset,
  MediaSearchResult,
  SpotifyContextResponse,
  SpotifySettings,
  SpotifyTrackItem,
  YouTubeSettings,
} from '../shared/types.js';
import { logEvent } from './logger.js';
import { searchYouTubeAuthenticated } from './youtube.js';

const SPOTIFY_AUTH_URL = 'https://accounts.spotify.com/authorize';
const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SPOTIFY_API = 'https://api.spotify.com/v1';
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';

export const SPOTIFY_OAUTH_SCOPES = [
  'streaming',
  'user-read-email',
  'user-read-private',
  'user-read-playback-state',
  'user-modify-playback-state',
  'playlist-read-private',
  'playlist-read-collaborative',
  'user-library-read',
  'user-top-read',
  'user-read-recently-played',
].join(' ');

export function buildSpotifyAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  showDialog?: boolean;
}): string {
  const u = new URL(SPOTIFY_AUTH_URL);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', params.clientId.trim());
  u.searchParams.set('scope', SPOTIFY_OAUTH_SCOPES);
  u.searchParams.set('redirect_uri', params.redirectUri.trim());
  u.searchParams.set('state', params.state);
  // Always enforce show_dialog=true on shared family devices so Spotify prompts for account switch/confirmation
  u.searchParams.set('show_dialog', 'true');
  return u.toString();
}

export async function exchangeSpotifyCode(params: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}): Promise<{
  ok: boolean;
  accessToken?: string;
  refreshToken?: string;
  tokenExpiry?: number;
  displayName?: string;
  scope?: string;
  error?: string;
}> {
  try {
    const basic = Buffer.from(`${params.clientId.trim()}:${params.clientSecret.trim()}`).toString('base64');
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code: params.code,
      redirect_uri: params.redirectUri.trim(),
    });
    const res = await fetch(SPOTIFY_TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
    });
    const json = (await res.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
      error?: string;
      error_description?: string;
    };
    if (!res.ok || !json.access_token) {
      return { ok: false, error: json.error_description || json.error || `Spotify HTTP ${res.status}` };
    }

    let displayName: string | undefined;
    try {
      const me = await fetch(`${SPOTIFY_API}/me`, {
        headers: { Authorization: `Bearer ${json.access_token}` },
      });
      if (me.ok) {
        const profile = (await me.json()) as { display_name?: string; id?: string };
        displayName = profile.display_name || profile.id;
      }
    } catch {
      // optional
    }

    return {
      ok: true,
      accessToken: json.access_token,
      refreshToken: json.refresh_token,
      tokenExpiry: json.expires_in ? Date.now() + json.expires_in * 1000 : undefined,
      displayName,
      scope: json.scope || SPOTIFY_OAUTH_SCOPES,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Spotify auth failed' };
  }
}

/** Resolve title & artwork for any direct Spotify or YouTube link via official keyless oEmbed APIs. */
export async function resolveMediaUrlMetadata(
  rawUrl: string
): Promise<{
  ok: boolean;
  kind?: 'spotify' | 'youtube' | 'radio';
  title?: string;
  subtitle?: string;
  url?: string;
  artwork?: string;
  error?: string;
}> {
  const url = rawUrl.trim();
  if (!url) return { ok: false, error: 'URL is empty.' };

  // Spotify oEmbed
  if (/open\.spotify\.com|spotify:/i.test(url)) {
    let normalized = url;
    const uriMatch = url.match(/^spotify:(track|album|playlist|artist|episode|show):([a-zA-Z0-9]+)$/i);
    if (uriMatch) {
      normalized = `https://open.spotify.com/${uriMatch[1].toLowerCase()}/${uriMatch[2]}`;
    }
    try {
      const res = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(normalized)}`, {
        headers: { 'User-Agent': BROWSER_UA },
        signal: AbortSignal.timeout(4500),
      });
      if (res.ok) {
        const data = (await res.json()) as { title?: string; provider_name?: string; thumbnail_url?: string };
        return {
          ok: true,
          kind: 'spotify',
          title: data.title || 'Spotify Media',
          subtitle: data.provider_name || 'Spotify',
          url: normalized,
          artwork: data.thumbnail_url,
        };
      }
    } catch {
      // Fallback with basic normalized link
    }
    return { ok: true, kind: 'spotify', title: 'Spotify Link', subtitle: normalized, url: normalized };
  }

  // YouTube oEmbed
  if (/youtu\.?be/i.test(url)) {
    try {
      const res = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`,
        { headers: { 'User-Agent': BROWSER_UA }, signal: AbortSignal.timeout(4500) }
      );
      if (res.ok) {
        const data = (await res.json()) as { title?: string; author_name?: string; thumbnail_url?: string };
        return {
          ok: true,
          kind: 'youtube',
          title: data.title || 'YouTube Video',
          subtitle: data.author_name || 'YouTube',
          url,
          artwork: data.thumbnail_url,
        };
      }
    } catch {
      // Fallback
    }
    return { ok: true, kind: 'youtube', title: 'YouTube Link', subtitle: url, url };
  }

  if (/^https?:\/\//i.test(url)) {
    return { ok: true, kind: 'radio', title: 'Radio Stream', subtitle: url, url };
  }

  return { ok: false, error: 'Unsupported URL. Enter a Spotify, YouTube, or HTTP audio stream URL.' };
}

async function getSpotifySearchToken(cfg: SpotifySettings): Promise<string | null> {
  if (cfg.accessToken && (!cfg.tokenExpiry || cfg.tokenExpiry > Date.now() + 30_000)) {
    return cfg.accessToken;
  }

  // 1) Optional configured Spotify credentials
  if (cfg.clientId?.trim() && cfg.clientSecret?.trim()) {
    try {
      const basic = Buffer.from(`${cfg.clientId.trim()}:${cfg.clientSecret.trim()}`).toString('base64');
      const body = cfg.refreshToken
        ? new URLSearchParams({ grant_type: 'refresh_token', refresh_token: cfg.refreshToken })
        : new URLSearchParams({ grant_type: 'client_credentials' });

      const res = await fetch(SPOTIFY_TOKEN_URL, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
        signal: AbortSignal.timeout(4500),
      });
      if (res.ok) {
        const json = (await res.json()) as { access_token?: string };
        if (json.access_token) return json.access_token;
      }
    } catch {
      // Fall through
    }
  }

  return null;
}

async function searchSpotifyViaApi(query: string, token: string): Promise<MediaSearchResult[]> {
  const results: MediaSearchResult[] = [];
  const res = await fetch(
    `${SPOTIFY_API}/search?q=${encodeURIComponent(query)}&type=track,artist,playlist&limit=6`,
    { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) }
  );
  if (!res.ok) return results;

  const json = (await res.json()) as {
    tracks?: {
      items?: Array<{
        id: string;
        name: string;
        artists?: Array<{ name: string }>;
        external_urls?: { spotify?: string };
        album?: { images?: Array<{ url: string }> };
      }>;
    };
    artists?: {
      items?: Array<{
        id: string;
        name: string;
        external_urls?: { spotify?: string };
        images?: Array<{ url: string }>;
      }>;
    };
    playlists?: {
      items?: Array<{
        id: string;
        name: string;
        owner?: { display_name?: string };
        external_urls?: { spotify?: string };
        images?: Array<{ url: string }>;
      } | null>;
    };
  };

  for (const ar of (json.artists?.items ?? []).slice(0, 2)) {
    if (!ar.external_urls?.spotify) continue;
    results.push({
      id: `sp-artist-${ar.id}`,
      kind: 'spotify',
      title: ar.name,
      subtitle: 'Spotify Artist',
      url: ar.external_urls.spotify,
      artwork: ar.images?.[0]?.url,
    });
  }
  for (const tr of json.tracks?.items ?? []) {
    if (!tr.external_urls?.spotify) continue;
    results.push({
      id: `sp-track-${tr.id}`,
      kind: 'spotify',
      title: tr.name,
      subtitle: `Track · ${(tr.artists ?? []).map((a) => a.name).join(', ')}`,
      url: tr.external_urls.spotify,
      artwork: tr.album?.images?.[0]?.url,
    });
  }
  for (const pl of (json.playlists?.items ?? []).slice(0, 3)) {
    if (!pl || !pl.external_urls?.spotify) continue;
    results.push({
      id: `sp-pl-${pl.id}`,
      kind: 'spotify',
      title: pl.name,
      subtitle: `Playlist · ${pl.owner?.display_name ?? 'Spotify'}`,
      url: pl.external_urls.spotify,
      artwork: pl.images?.[0]?.url,
    });
  }
  return results;
}

const MB_UA = 'OneHome/2.0 (https://github.com/thielnorman-git/OneHome)';

interface SpotifyEmbedTrack {
  title?: string;
  subtitle?: string;
  uri?: string;
}

/** Extract official Spotify metadata & tracks from Spotify's public embed page (__NEXT_DATA__). */
async function fetchSpotifyEmbedTracks(spotifyUrl: string): Promise<{
  name?: string;
  artwork?: string;
  tracks: MediaSearchResult[];
}> {
  try {
    const clean = spotifyUrl.replace(/^https?:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?/i, 'https://open.spotify.com/embed/');
    const embedUrl = clean.includes('/embed/') ? clean : spotifyUrl;
    const res = await fetch(embedUrl, {
      headers: { 'User-Agent': BROWSER_UA },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { tracks: [] };
    const html = await res.text();
    const match = html.match(/id=.?__NEXT_DATA__.?[^>]*>([\s\S]*?)<\/script>/);
    if (!match) return { tracks: [] };
    const data = JSON.parse(match[1]) as {
      props?: {
        pageProps?: {
          state?: {
            data?: {
              entity?: {
                name?: string;
                title?: string;
                visualIdentity?: { image?: Array<{ url?: string }> };
                coverArt?: { sources?: Array<{ url?: string }> };
                trackList?: SpotifyEmbedTrack[];
              };
            };
          };
        };
      };
    };
    const entity = data.props?.pageProps?.state?.data?.entity;
    const artwork =
      entity?.visualIdentity?.image?.[0]?.url ?? entity?.coverArt?.sources?.[0]?.url;
    const name = entity?.name ?? entity?.title;
    const tracks: MediaSearchResult[] = [];
    for (const tr of (entity?.trackList ?? []).slice(0, 10)) {
      if (!tr.uri || !tr.title) continue;
      const m = tr.uri.match(/^spotify:(track|episode):([a-zA-Z0-9]+)$/);
      if (!m) continue;
      tracks.push({
        id: `sp-emb-${m[2]}`,
        kind: 'spotify',
        title: tr.title,
        subtitle: tr.subtitle ? `Spotify · ${tr.subtitle.replace(/\u00a0/g, ' ')}` : 'Spotify Track',
        url: `https://open.spotify.com/${m[1]}/${m[2]}`,
        artwork,
      });
    }
    return { name, artwork, tracks };
  } catch {
    return { tracks: [] };
  }
}

/**
 * Keyless live Spotify search (zero API keys, zero MusicBrainz rate-limit errors!):
 * 1) Primary: Wikidata wbsearchentities + claims P1902 (Spotify Artist), P2205 (Album), P2207 (Track)
 * 2) Fallback: single sequential MusicBrainz artist -> url-rels lookup
 * 3) Enriches every Spotify URL with official artwork + Top Tracks from open.spotify.com/embed/... (__NEXT_DATA__).
 */
async function searchSpotifyKeylessFallback(query: string): Promise<MediaSearchResult[]> {
  const results: MediaSearchResult[] = [];
  const seenUrls = new Set<string>();
  const spotifyEntityUrls: string[] = [];

  // 1) Fast, reliable Wikidata Spotify ID resolution (P1902 artist, P2205 album, P2207 track)
  try {
    const wdSearchRes = await fetch(
      `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(query)}&language=de&uselang=de&format=json&limit=6`,
      { headers: { 'User-Agent': MB_UA }, signal: AbortSignal.timeout(4500) }
    );
    if (wdSearchRes.ok) {
      const wdSearch = (await wdSearchRes.json()) as { search?: Array<{ id: string }> };
      const ids = (wdSearch.search ?? []).map((x) => x.id).filter(Boolean);
      if (ids.length > 0) {
        const wdEntRes = await fetch(
          `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(ids.join('|'))}&props=claims&format=json`,
          { headers: { 'User-Agent': MB_UA }, signal: AbortSignal.timeout(4500) }
        );
        if (wdEntRes.ok) {
          const wdEnt = (await wdEntRes.json()) as {
            entities?: Record<
              string,
              {
                claims?: Record<
                  string,
                  Array<{ mainsnak?: { datavalue?: { value?: string } } }>
                >;
              }
            >;
          };
          for (const id of ids) {
            const claims = wdEnt.entities?.[id]?.claims;
            if (!claims) continue;
            for (const c of claims.P1902 ?? []) {
              const v = c.mainsnak?.datavalue?.value;
              if (v) spotifyEntityUrls.push(`https://open.spotify.com/artist/${v}`);
            }
            for (const c of claims.P2205 ?? []) {
              const v = c.mainsnak?.datavalue?.value;
              if (v) spotifyEntityUrls.push(`https://open.spotify.com/album/${v}`);
            }
            for (const c of claims.P2207 ?? []) {
              const v = c.mainsnak?.datavalue?.value;
              if (v) spotifyEntityUrls.push(`https://open.spotify.com/track/${v}`);
            }
          }
        }
      }
    }
  } catch {
    // Fall through to MusicBrainz
  }

  // 2) Sequential MusicBrainz fallback (only if Wikidata returned nothing)
  if (spotifyEntityUrls.length === 0) {
    try {
      const artistRes = await fetch(
        `https://musicbrainz.org/ws/2/artist?query=${encodeURIComponent(query)}&fmt=json&limit=2`,
        { headers: { 'User-Agent': MB_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(4500) }
      );
      if (artistRes.ok) {
        const aJson = (await artistRes.json()) as { artists?: Array<{ id?: string }> };
        const firstId = aJson.artists?.[0]?.id;
        if (firstId) {
          await new Promise((r) => setTimeout(r, 1050)); // respect MusicBrainz 1 req/sec rule
          const relRes = await fetch(
            `https://musicbrainz.org/ws/2/artist/${encodeURIComponent(firstId)}?inc=url-rels&fmt=json`,
            { headers: { 'User-Agent': MB_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(4500) }
          );
          if (relRes.ok) {
            const relJson = (await relRes.json()) as {
              relations?: Array<{ url?: { resource?: string } }>;
            };
            for (const rel of relJson.relations ?? []) {
              const resUrl = rel.url?.resource;
              if (resUrl && /open\.spotify\.com\/(artist|album|track)\/[a-zA-Z0-9]+/.test(resUrl)) {
                spotifyEntityUrls.push(resUrl);
              }
            }
          }
        }
      }
    } catch {
      // ignore
    }
  }

  const uniqueUrls = Array.from(new Set(spotifyEntityUrls)).slice(0, 3);
  if (uniqueUrls.length === 0) return results;

  try {
    const embedResults = await Promise.all(
      uniqueUrls.map(async (entityUrl) => ({
        entityUrl,
        embed: await fetchSpotifyEmbedTracks(entityUrl),
      }))
    );

    const qLower = query.toLowerCase();
    for (const { entityUrl, embed } of embedResults) {
      if (embed.name && !seenUrls.has(entityUrl)) {
        seenUrls.add(entityUrl);
        const typeLabel = entityUrl.includes('/album/')
          ? 'Spotify Album'
          : entityUrl.includes('/track/')
            ? 'Spotify Track'
            : 'Spotify Artist · Top Tracks';
        results.push({
          id: `sp-ent-${entityUrl.split('/').pop()}`,
          kind: 'spotify',
          title: embed.name,
          subtitle: typeLabel,
          url: entityUrl,
          artwork: embed.artwork,
        });
      }
      const sortedTracks = [...embed.tracks].sort((a, b) => {
        const aMatch = a.title.toLowerCase().includes(qLower) ? 1 : 0;
        const bMatch = b.title.toLowerCase().includes(qLower) ? 1 : 0;
        return bMatch - aMatch;
      });
      for (const tr of sortedTracks.slice(0, 8)) {
        if (seenUrls.has(tr.url)) continue;
        seenUrls.add(tr.url);
        results.push(tr);
      }
    }
  } catch (err) {
    logEvent('warn', 'spotify', 'Keyless Spotify search failed', err instanceof Error ? err.message : String(err));
  }

  return results;
}

/** Keyless live YouTube search using YouTube InnerTube JSON API (immune to EU consent wall) + fallbacks. */
async function searchYouTubePublic(query: string): Promise<MediaSearchResult[]> {
  const results: MediaSearchResult[] = [];
  const seen = new Set<string>();

  const extractVideosFromTree = (root: unknown) => {
    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object' || results.length >= 10) return;
      if (Array.isArray(node)) {
        for (const item of node) walk(item);
        return;
      }
      const rec = node as Record<string, unknown>;
      const vr = (rec.videoRenderer ?? rec.compactVideoRenderer) as
        | {
            videoId?: string;
            title?: { runs?: Array<{ text?: string }>; simpleText?: string };
            ownerText?: { runs?: Array<{ text?: string }> };
            longBylineText?: { runs?: Array<{ text?: string }> };
            lengthText?: { simpleText?: string };
            thumbnail?: { thumbnails?: Array<{ url?: string }> };
          }
        | undefined;
      if (vr && typeof vr === 'object' && vr.videoId && !seen.has(vr.videoId)) {
        seen.add(vr.videoId);
        const title =
          vr.title?.runs?.map((r) => r.text ?? '').join('') || vr.title?.simpleText || 'YouTube Video';
        const channel =
          vr.ownerText?.runs?.map((r) => r.text ?? '').join('') ||
          vr.longBylineText?.runs?.map((r) => r.text ?? '').join('') ||
          '';
        const dur = vr.lengthText?.simpleText || '';
        results.push({
          id: `yt-${vr.videoId}`,
          kind: 'youtube',
          title,
          subtitle: [channel, dur].filter(Boolean).join(' · '),
          url: `https://www.youtube.com/watch?v=${vr.videoId}`,
          artwork: vr.thumbnail?.thumbnails?.[0]?.url,
        });
        return;
      }
      for (const val of Object.values(rec)) walk(val);
    };
    walk(root);
  };

  // 1) Primary: YouTube InnerTube JSON Search API (no API key, no consent wall)
  try {
    const res = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': BROWSER_UA,
      },
      body: JSON.stringify({
        context: {
          client: {
            hl: 'de',
            gl: 'DE',
            clientName: 'WEB',
            clientVersion: '2.20240726.00.00',
          },
        },
        query,
      }),
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const json = (await res.json()) as Record<string, unknown>;
      extractVideosFromTree(json);
    }
  } catch (err) {
    logEvent('warn', 'media', 'YouTube InnerTube search failed', err instanceof Error ? err.message : String(err));
  }

  if (results.length > 0) return results;

  // 2) Fallback: Direct YouTube HTML ytInitialData scrape
  try {
    const res = await fetch(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&hl=de`,
      {
        headers: {
          'User-Agent': BROWSER_UA,
          'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8',
          Cookie: 'CONSENT=YES+cb.20210328-17-p0.en+FX+999',
        },
        signal: AbortSignal.timeout(5500),
      }
    );
    if (res.ok) {
      const html = await res.text();
      const match =
        html.match(/var ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/) ??
        html.match(/window\["ytInitialData"\]\s*=\s*(\{[\s\S]*?\});/);
      if (match) {
        extractVideosFromTree(JSON.parse(match[1]));
      }
    }
  } catch {
    // fall through
  }

  if (results.length > 0) return results;

  // 2) Fallback: public Invidious instances
  for (const host of ['https://inv.nadeko.net', 'https://yewtu.be']) {
    try {
      const res = await fetch(
        `${host}/api/v1/search?q=${encodeURIComponent(query)}&type=video`,
        { headers: { 'User-Agent': BROWSER_UA }, signal: AbortSignal.timeout(4000) }
      );
      if (!res.ok) continue;
      const items = (await res.json()) as Array<{
        videoId?: string;
        title?: string;
        author?: string;
        lengthSeconds?: number;
        videoThumbnails?: Array<{ url?: string }>;
      }>;
      for (const item of (items ?? []).slice(0, 8)) {
        if (!item.videoId || !item.title) continue;
        const mins =
          typeof item.lengthSeconds === 'number' && item.lengthSeconds > 0
            ? `${Math.floor(item.lengthSeconds / 60)}:${String(item.lengthSeconds % 60).padStart(2, '0')}`
            : '';
        results.push({
          id: `yt-inv-${item.videoId}`,
          kind: 'youtube',
          title: item.title,
          subtitle: [item.author, mins].filter(Boolean).join(' · '),
          url: `https://www.youtube.com/watch?v=${item.videoId}`,
          artwork: item.videoThumbnails?.[0]?.url,
        });
      }
      if (results.length > 0) return results;
    } catch {
      // try next instance
    }
  }

  // 3) Fallback: Piped public search API
  try {
    const res = await fetch(
      `https://pipedapi.kavin.rocks/search?q=${encodeURIComponent(query)}&filter=videos`,
      { headers: { 'User-Agent': BROWSER_UA }, signal: AbortSignal.timeout(4500) }
    );
    if (res.ok) {
      const data = (await res.json()) as {
        items?: Array<{
          url?: string;
          title?: string;
          uploaderName?: string;
          thumbnail?: string;
          duration?: number;
        }>;
      };
      for (const item of (data.items ?? []).slice(0, 8)) {
        if (!item.url || !item.title) continue;
        const vidMatch = item.url.match(/v=([a-zA-Z0-9_-]{6,})/);
        const videoId = vidMatch?.[1];
        if (!videoId) continue;
        const mins =
          typeof item.duration === 'number' && item.duration > 0
            ? `${Math.floor(item.duration / 60)}:${String(item.duration % 60).padStart(2, '0')}`
            : '';
        results.push({
          id: `yt-piped-${videoId}`,
          kind: 'youtube',
          title: item.title,
          subtitle: [item.uploaderName, mins].filter(Boolean).join(' · '),
          url: `https://www.youtube.com/watch?v=${videoId}`,
          artwork: item.thumbnail,
        });
      }
    }
  } catch {
    // ignore
  }

  return results;
}

/** Fetch authenticated Spotify user's playlists, saved tracks, and saved albums. */
export async function fetchSpotifyLibrary(
  cfg: SpotifySettings
): Promise<{
  response: MediaLibraryResponse;
  refreshed?: { accessToken: string; refreshToken?: string; tokenExpiry?: number };
}> {
  let token = cfg.accessToken && (!cfg.tokenExpiry || cfg.tokenExpiry > Date.now() + 60_000)
    ? cfg.accessToken
    : null;
  let refreshed: { accessToken: string; refreshToken?: string; tokenExpiry?: number } | undefined;

  if (!token && cfg.refreshToken && cfg.clientId?.trim() && cfg.clientSecret?.trim()) {
    try {
      const basic = Buffer.from(`${cfg.clientId.trim()}:${cfg.clientSecret.trim()}`).toString('base64');
      const res = await fetch(SPOTIFY_TOKEN_URL, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: cfg.refreshToken,
        }).toString(),
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          access_token?: string;
          refresh_token?: string;
          expires_in?: number;
        };
        if (json.access_token) {
          token = json.access_token;
          refreshed = {
            accessToken: json.access_token,
            ...(json.refresh_token ? { refreshToken: json.refresh_token } : {}),
            tokenExpiry: json.expires_in ? Date.now() + json.expires_in * 1000 : undefined,
          };
        }
      }
    } catch {
      // ignore refresh error
    }
  }

  if (!token && cfg.clientId?.trim() && cfg.clientSecret?.trim()) {
    // Fallback to Spotify Client Credentials flow so playlists load immediately once Client ID & Secret are saved in profile
    try {
      const basic = Buffer.from(`${cfg.clientId.trim()}:${cfg.clientSecret.trim()}`).toString('base64');
      const ccRes = await fetch(SPOTIFY_TOKEN_URL, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ grant_type: 'client_credentials' }).toString(),
        signal: AbortSignal.timeout(5000),
      });
      if (ccRes.ok) {
        const ccJson = (await ccRes.json()) as { access_token?: string };
        if (ccJson.access_token) {
          const searchRes = await fetch(
            `${SPOTIFY_API}/search?q=${encodeURIComponent('Top Hits Chill')}&type=playlist&limit=8&market=DE`,
            {
              headers: { Authorization: `Bearer ${ccJson.access_token}` },
              signal: AbortSignal.timeout(5000),
            }
          );
          const sections: MediaLibrarySection[] = [];
          if (searchRes.ok) {
            const searchJson = (await searchRes.json()) as {
              playlists?: {
                items?: Array<{
                  id?: string;
                  name?: string;
                  description?: string;
                  external_urls?: { spotify?: string };
                  images?: Array<{ url?: string }>;
                  tracks?: { total?: number };
                } | null>;
              };
            };
            const normalizedItems: MediaLibraryNormalizedItem[] = (searchJson.playlists?.items ?? [])
              .filter((pl): pl is NonNullable<typeof pl> => Boolean(pl?.id && pl?.name))
              .map((pl) => ({
                id: pl.id!,
                name: pl.name || 'Spotify Playlist',
                uri: `spotify:playlist:${pl.id}`,
                type: 'playlist',
                subtitle: pl.tracks?.total ? `${pl.tracks.total} Tracks` : 'Spotify Playlist',
                imageUrl: (Array.isArray(pl.images) ? pl.images[0]?.url : '') || '',
                url: pl.external_urls?.spotify || `https://open.spotify.com/playlist/${pl.id}`,
              }));
            const items: MediaSearchResult[] = normalizedItems.map((pl) => ({
              id: `sp-pl-${pl.id}`,
              kind: 'spotify' as const,
              title: pl.name,
              subtitle: pl.subtitle,
              url: pl.url,
              artwork: pl.imageUrl,
            }));
            if (items.length > 0) {
              sections.push({
                id: 'sp-profile-discover',
                title: 'Spotify Playlists',
                items,
              });
            }
            return {
              response: {
                ok: true,
                connected: true,
                configured: true,
                needsUserAuth: true,
                accountName: cfg.displayName,
                sections,
                items: normalizedItems,
              },
            };
          }
          return {
            response: {
              ok: true,
              connected: true,
              configured: true,
              needsUserAuth: true,
              accountName: cfg.displayName,
              sections,
              items: [],
            },
          };
        }
      }
    } catch {
      // fall through cleanly
    }
  }

  if (!token) {
    return {
      response: {
        ok: true,
        connected: false,
        needsUserAuth: true,
        accountName: cfg.displayName,
        sections: [],
        items: [],
        notice:
          'Verbinde dein Spotify-Konto per OAuth im Profil, um deine persönlichen Playlists und Alben direkt hier anzuzeigen.',
      },
    };
  }

  const headers = { Authorization: `Bearer ${token}` };
  const sections: MediaLibrarySection[] = [];
  const flatItems: MediaLibraryNormalizedItem[] = [];

  const loadSpotifyEndpoints = async (authHeaders: { Authorization: string }) =>
    Promise.all([
      fetch(`${SPOTIFY_API}/me`, { headers: authHeaders, cache: 'no-store', signal: AbortSignal.timeout(6000) }).catch(() => null),
      fetch(`${SPOTIFY_API}/me/playlists?limit=50`, { headers: authHeaders, cache: 'no-store', signal: AbortSignal.timeout(6000) }).catch(() => null),
      fetch(`${SPOTIFY_API}/me/tracks?limit=50`, { headers: authHeaders, cache: 'no-store', signal: AbortSignal.timeout(6000) }).catch(() => null),
      fetch(`${SPOTIFY_API}/me/albums?limit=50`, { headers: authHeaders, cache: 'no-store', signal: AbortSignal.timeout(6000) }).catch(() => null),
      fetch(`${SPOTIFY_API}/me/player/recently-played?limit=20`, { headers: authHeaders, cache: 'no-store', signal: AbortSignal.timeout(6000) }).catch(() => null),
    ]);

  try {
    let [meRes, plRes, tracksRes, albumsRes, recentRes] = await loadSpotifyEndpoints(headers);

    // Retry once with a forced refresh if Spotify rejects the access token with 401
    const got401 = [meRes, plRes, tracksRes, albumsRes, recentRes].some((r) => r?.status === 401);
    if (got401 && cfg.refreshToken && cfg.clientId?.trim() && cfg.clientSecret?.trim()) {
      try {
        const basic = Buffer.from(`${cfg.clientId.trim()}:${cfg.clientSecret.trim()}`).toString('base64');
        const refreshRes = await fetch('https://accounts.spotify.com/api/token', {
          method: 'POST',
          headers: {
            Authorization: `Basic ${basic}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            grant_type: 'refresh_token',
            refresh_token: cfg.refreshToken,
          }).toString(),
          signal: AbortSignal.timeout(5000),
        });
        if (refreshRes.ok) {
          const json = (await refreshRes.json()) as {
            access_token?: string;
            refresh_token?: string;
            expires_in?: number;
          };
          if (json.access_token) {
            token = json.access_token;
            refreshed = {
              accessToken: json.access_token,
              ...(json.refresh_token ? { refreshToken: json.refresh_token } : {}),
              tokenExpiry: json.expires_in ? Date.now() + json.expires_in * 1000 : undefined,
            };
            [meRes, plRes, tracksRes, albumsRes, recentRes] = await loadSpotifyEndpoints({
              Authorization: `Bearer ${token}`,
            });
          }
        }
      } catch {
        // handled below if still 401
      }
    }

    const safeJson = async <T,>(res: Response | null): Promise<T | null> => {
      if (!res?.ok) return null;
      try {
        return (await res.json()) as T;
      } catch {
        return null;
      }
    };

    const allResponses = [meRes, plRes, tracksRes, albumsRes, recentRes];
    const stillUnauthorized =
      allResponses.every((r) => !r || r.status === 401) &&
      allResponses.some((r) => r?.status === 401);
    if (stillUnauthorized) {
      const errMsg = 'Spotify-Sitzung abgelaufen (401). Bitte Konto im Profil erneut autorisieren.';
      return {
        response: {
          ok: false,
          connected: false,
          needsUserAuth: true,
          accountName: cfg.displayName,
          sections: [],
          items: [],
          error: errMsg,
          errorMessage: errMsg,
        },
      };
    }

    let accountName = cfg.displayName;
    let accountAvatar: string | undefined;
    const meData = await safeJson<{
      display_name?: string;
      email?: string;
      images?: Array<{ url?: string }> | null;
    }>(meRes);
    if (meData) {
      accountName = meData.display_name || meData.email || accountName;
      accountAvatar = Array.isArray(meData.images) ? meData.images[0]?.url : undefined;
    }

    const libraryRead403 = tracksRes?.status === 403 || albumsRes?.status === 403;
    const playlists403 = plRes?.status === 403;

    // 1. Saved Tracks ("Lieblingssongs") placed FIRST at the top of the library
    const tracksData = await safeJson<{
      items?: Array<{
        track?: {
          id?: string;
          name?: string;
          uri?: string;
          artists?: Array<{ name?: string }> | null;
          external_urls?: { spotify?: string } | null;
          album?: { images?: Array<{ url?: string }> | null } | null;
        } | null;
      } | null>;
    }>(tracksRes);
    if (tracksData && Array.isArray(tracksData.items)) {
      const items: MediaSearchResult[] = tracksData.items
        .filter((x): x is { track: NonNullable<NonNullable<typeof x>['track']> } =>
          Boolean(x?.track?.id && x?.track?.name)
        )
        .map((x) => {
          const tr = x.track;
          const url = tr.external_urls?.spotify || `https://open.spotify.com/track/${tr.id}`;
          const artwork = (Array.isArray(tr.album?.images) ? tr.album!.images![0]?.url : '') || '';
          const artists = (Array.isArray(tr.artists) ? tr.artists : [])
            .map((a) => a?.name)
            .filter(Boolean)
            .join(', ');
          return {
            id: `sp-lib-tr-${tr.id}`,
            kind: 'spotify',
            title: tr.name!,
            subtitle: artists || 'Spotify',
            url,
            artwork,
          };
        });
      if (items.length > 0) sections.push({ id: 'sp-liked', title: 'Lieblingssongs', items });
    }

    // 2. Owned & Followed Playlists: GET /v1/me/playlists?limit=50 (follows `next` pagination up to 4 pages)
    type PlaylistPage = {
      next?: string | null;
      items?: Array<{
        id?: string;
        name?: string;
        uri?: string;
        type?: string;
        owner?: { display_name?: string } | null;
        tracks?: { total?: number } | null;
        external_urls?: { spotify?: string } | null;
        images?: Array<{ url?: string }> | null;
      } | null>;
    };
    const plFirstPage = await safeJson<PlaylistPage>(plRes);
    if (plFirstPage && Array.isArray(plFirstPage.items)) {
      const allPlaylists: NonNullable<PlaylistPage['items']> = [...plFirstPage.items];
      let nextUrl = plFirstPage.next ?? null;
      let pageCount = 1;
      while (nextUrl && pageCount < 4) {
        pageCount += 1;
        const pageRes = await fetch(nextUrl, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
          signal: AbortSignal.timeout(5000),
        }).catch(() => null);
        const pageData = await safeJson<PlaylistPage>(pageRes);
        if (!pageData || !Array.isArray(pageData.items) || pageData.items.length === 0) break;
        allPlaylists.push(...pageData.items);
        nextUrl = pageData.next ?? null;
      }
      const seenPlIds = new Set<string>();
      const items: MediaSearchResult[] = allPlaylists
        .filter((p): p is NonNullable<typeof p> => {
          if (!p?.id || !p?.name || seenPlIds.has(p.id)) return false;
          seenPlIds.add(p.id);
          return true;
        })
        .map((p) => {
          const url = p.external_urls?.spotify || `https://open.spotify.com/playlist/${p.id}`;
          const uri = p.uri || `spotify:playlist:${p.id}`;
          const artwork = (Array.isArray(p.images) ? p.images[0]?.url : '') || '';
          const total = typeof p.tracks?.total === 'number' ? p.tracks.total : 0;
          const owner = p.owner?.display_name || 'Spotify';
          const subtitle = `${total} Tracks · ${owner}`;
          flatItems.push({
            id: p.id!,
            name: p.name!,
            uri,
            type: 'playlist',
            subtitle,
            imageUrl: artwork,
            url,
          });
          return {
            id: `sp-lib-pl-${p.id}`,
            kind: 'spotify',
            title: p.name!,
            subtitle,
            url,
            artwork,
          };
        });
      if (items.length > 0) sections.push({ id: 'sp-playlists', title: 'Deine Playlists', items });
    }

    // 3. Saved Albums: GET /v1/me/albums?limit=50 -> data.items[].album
    const albumsData = await safeJson<{
      items?: Array<{
        album?: {
          id?: string;
          name?: string;
          uri?: string;
          artists?: Array<{ name?: string }> | null;
          external_urls?: { spotify?: string } | null;
          images?: Array<{ url?: string }> | null;
        } | null;
      } | null>;
    }>(albumsRes);
    if (albumsData && Array.isArray(albumsData.items)) {
      const items: MediaSearchResult[] = albumsData.items
        .filter((x): x is { album: NonNullable<NonNullable<typeof x>['album']> } =>
          Boolean(x?.album?.id && x?.album?.name)
        )
        .map((x) => {
          const alb = x.album;
          const url = alb.external_urls?.spotify || `https://open.spotify.com/album/${alb.id}`;
          const uri = alb.uri || `spotify:album:${alb.id}`;
          const artwork = (Array.isArray(alb.images) ? alb.images[0]?.url : '') || '';
          const artists = (Array.isArray(alb.artists) ? alb.artists : [])
            .map((a) => a?.name)
            .filter(Boolean)
            .join(', ');
          const subtitle = artists ? `Album · ${artists}` : 'Album';
          flatItems.push({
            id: alb.id!,
            name: alb.name!,
            uri,
            type: 'album',
            subtitle,
            imageUrl: artwork,
            url,
          });
          return {
            id: `sp-lib-alb-${alb.id}`,
            kind: 'spotify',
            title: alb.name!,
            subtitle,
            url,
            artwork,
          };
        });
      if (items.length > 0) sections.push({ id: 'sp-albums', title: 'Gespeicherte Alben', items });
    }

    // 4. Recently Played: GET /v1/me/player/recently-played -> data.items[].track
    const recentData = await safeJson<{
      items?: Array<{
        track?: {
          id?: string;
          name?: string;
          uri?: string;
          artists?: Array<{ name?: string }> | null;
          external_urls?: { spotify?: string } | null;
          album?: { images?: Array<{ url?: string }> | null } | null;
        } | null;
      } | null>;
    }>(recentRes);
    if (recentData && Array.isArray(recentData.items)) {
      const seenRecent = new Set<string>();
      const items: MediaSearchResult[] = [];
      for (const x of recentData.items) {
        const tr = x?.track;
        if (!tr?.id || !tr?.name || seenRecent.has(tr.id)) continue;
        seenRecent.add(tr.id);
        const url = tr.external_urls?.spotify || `https://open.spotify.com/track/${tr.id}`;
        const artwork = (Array.isArray(tr.album?.images) ? tr.album!.images![0]?.url : '') || '';
        const artists = (Array.isArray(tr.artists) ? tr.artists : [])
          .map((a) => a?.name)
          .filter(Boolean)
          .join(', ');
        items.push({
          id: `sp-lib-rec-${tr.id}`,
          kind: 'spotify',
          title: tr.name,
          subtitle: artists || 'Spotify',
          url,
          artwork,
        });
      }
      if (items.length > 0) sections.push({ id: 'sp-recent', title: 'Zuletzt gehört', items });
    }

    const got403 = playlists403 || libraryRead403 || recentRes?.status === 403;
    const libraryScopeNotice =
      libraryRead403 && !playlists403
        ? 'Freigabe im Profil einmalig aktualisieren, um Alben & Lieblingssongs zu laden.'
        : undefined;
    const fullScopeErr =
      playlists403 && sections.length === 0
        ? 'Spotify-Berechtigungen unvollständig (403). Bitte im Profil einmalig Spotify-Zugriff freigeben.'
        : undefined;

    return {
      response: {
        ok: !fullScopeErr,
        connected: true,
        needsUserAuth: Boolean(fullScopeErr || libraryRead403),
        accountName,
        accountAvatar,
        insufficientScope: got403,
        sections,
        items: flatItems,
        ...(libraryScopeNotice ? { notice: libraryScopeNotice } : {}),
        ...(fullScopeErr ? { error: fullScopeErr, errorMessage: fullScopeErr } : {}),
      },
      refreshed,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Spotify library error';
    logEvent('warn', 'spotify', 'Library load failed', msg);
    return {
      response: {
        ok: false,
        connected: true,
        accountName: cfg.displayName,
        sections,
        error: msg,
      },
      refreshed,
    };
  }
}

export async function getSpotifyPlaybackToken(
  cfg: SpotifySettings,
  forceRefresh = false
): Promise<{
  connected: boolean;
  accessToken?: string;
  accountName?: string;
  refreshed?: { accessToken: string; refreshToken?: string; tokenExpiry?: number };
}> {
  let token = forceRefresh ? undefined : cfg.accessToken;
  let refreshed: { accessToken: string; refreshToken?: string; tokenExpiry?: number } | undefined;

  if (
    (forceRefresh || !token || (cfg.tokenExpiry && cfg.tokenExpiry < Date.now() + 60_000)) &&
    cfg.refreshToken &&
    cfg.clientId?.trim() &&
    cfg.clientSecret?.trim()
  ) {
    try {
      const basic = Buffer.from(`${cfg.clientId.trim()}:${cfg.clientSecret.trim()}`).toString('base64');
      const res = await fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: cfg.refreshToken,
        }).toString(),
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          access_token?: string;
          refresh_token?: string;
          expires_in?: number;
        };
        if (json.access_token) {
          token = json.access_token;
          refreshed = {
            accessToken: json.access_token,
            ...(json.refresh_token ? { refreshToken: json.refresh_token } : {}),
            tokenExpiry: json.expires_in ? Date.now() + json.expires_in * 1000 : undefined,
          };
        }
      }
    } catch {
      // ignore refresh error
    }
  }

  if (!token) {
    return { connected: false, accountName: cfg.displayName };
  }
  return { connected: true, accessToken: token, accountName: cfg.displayName, refreshed };
}

export async function searchAllMedia(params: {
  query: string;
  source: 'all' | 'radio' | 'spotify' | 'youtube';
  spotify: SpotifySettings;
  youtube?: YouTubeSettings;
  savedPresets: MediaPreset[];
}): Promise<{ results: MediaSearchResult[]; warnings: string[] }> {
  const q = params.query.trim();
  if (!q) return { results: [], warnings: [] };

  const results: MediaSearchResult[] = [];
  const warnings: string[] = [];
  const lower = q.toLowerCase();

  // 1. Saved presets match
  for (const p of params.savedPresets) {
    if (params.source !== 'all' && p.kind !== params.source) continue;
    if (`${p.title} ${p.subtitle ?? ''} ${p.url}`.toLowerCase().includes(lower)) {
      results.push({
        id: `saved-${p.id}`,
        kind: p.kind,
        title: p.title,
        subtitle: `Saved · ${p.subtitle ?? p.kind}`,
        url: p.url,
      });
    }
  }

  // 2. Direct URL paste resolution via oEmbed
  const isSpotifyUrl = /open\.spotify\.com|spotify:/i.test(q);
  const isYouTubeUrl = /youtu\.?be/i.test(q);
  if (isSpotifyUrl || isYouTubeUrl) {
    const meta = await resolveMediaUrlMetadata(q);
    if (meta.ok && meta.kind && meta.url) {
      results.unshift({
        id: `direct-${Date.now()}`,
        kind: meta.kind,
        title: meta.title || q,
        subtitle: meta.subtitle,
        url: meta.url,
        artwork: meta.artwork,
      });
      return { results, warnings };
    }
  }

  const tasks: Array<Promise<void>> = [];

  // 3. Radio Browser search
  if (params.source === 'all' || params.source === 'radio') {
    tasks.push(
      (async () => {
        try {
          const res = await fetch(
            `https://de1.api.radio-browser.info/json/stations/byname/${encodeURIComponent(q)}?limit=8&hidebroken=true&order=votes&reverse=true`,
            { headers: { 'User-Agent': 'OneHome/2.0' }, signal: AbortSignal.timeout(4500) }
          );
          if (res.ok) {
            const stations = (await res.json()) as Array<{
              stationuuid: string;
              name: string;
              url_resolved?: string;
              url?: string;
              country?: string;
              tags?: string;
              favicon?: string;
            }>;
            for (const st of stations) {
              const streamUrl = st.url_resolved || st.url;
              if (!streamUrl) continue;
              results.push({
                id: `rb-${st.stationuuid}`,
                kind: 'radio',
                title: st.name.trim(),
                subtitle: [st.country, st.tags?.split(',').slice(0, 2).join(', ')].filter(Boolean).join(' · '),
                url: streamUrl,
                artwork: st.favicon || undefined,
              });
            }
          }
        } catch (err) {
          logEvent('warn', 'media', 'Radio Browser search failed', err instanceof Error ? err.message : String(err));
          warnings.push('Radio directory temporarily unreachable.');
        }
      })()
    );
  }

  // 4. Spotify live search
  if (params.source === 'all' || params.source === 'spotify') {
    tasks.push(
      (async () => {
        try {
          const token = await getSpotifySearchToken(params.spotify);
          let spItems: MediaSearchResult[] = [];
          if (token) spItems = await searchSpotifyViaApi(q, token);
          if (spItems.length === 0) spItems = await searchSpotifyKeylessFallback(q);
          if (spItems.length > 0) {
            results.push(...spItems);
          } else if (params.source === 'spotify') {
            warnings.push(
              'Spotify-Suche lieferte keine Treffer (oder Netzwerk/Rate-Limit aktiv). Du kannst auch direkt eine open.spotify.com-URL einfügen.'
            );
          }
        } catch (err) {
          logEvent('warn', 'media', 'Spotify search failed', err instanceof Error ? err.message : String(err));
          if (params.source === 'spotify') {
            warnings.push('Spotify-Suche momentan nicht erreichbar.');
          }
        }
      })()
    );
  }

  // 5. YouTube live search (authenticated YouTube API first, then keyless fallback)
  if (params.source === 'all' || params.source === 'youtube') {
    tasks.push(
      (async () => {
        let ytItems: MediaSearchResult[] = [];
        if (params.youtube?.accessToken || params.youtube?.refreshToken) {
          ytItems = await searchYouTubeAuthenticated(q, params.youtube);
        }
        if (ytItems.length === 0) {
          ytItems = await searchYouTubePublic(q);
        }
        if (ytItems.length > 0) {
          results.push(...ytItems);
        } else if (params.source === 'youtube') {
          warnings.push(
            'YouTube-Suche lieferte keine Treffer (oder Netzwerk/Block aktiv). Du kannst auch direkt einen youtube.com-Link einfügen.'
          );
        }
      })()
    );
  }

  await Promise.all(tasks);
  return { results, warnings };
}

async function parseSpotifyErrorMessage(res: Response | null): Promise<string> {
  if (!res) return 'Spotify network error';
  const prefix = `Spotify HTTP ${res.status}`;
  try {
    const text = await res.text();
    if (!text.trim()) return prefix;
    try {
      const parsed = JSON.parse(text) as {
        error?: { message?: string; status?: number } | string;
        error_description?: string;
      };
      const detail =
        typeof parsed.error === 'string'
          ? parsed.error_description || parsed.error
          : parsed.error?.message || parsed.error_description;
      return detail ? `${prefix}: ${detail}` : prefix;
    } catch {
      const compact = text.replace(/\s+/g, ' ').trim().slice(0, 140);
      return compact ? `${prefix}: ${compact}` : prefix;
    }
  } catch {
    return prefix;
  }
}

/**
 * Fetch cover, metadata, and clickable tracklist for a Spotify URI (playlist, album, artist, or track)
 * strictly using the active profile's personal OAuth user accessToken (never Client Credentials!).
 */
export async function fetchSpotifyContextTracks(
  cfg: SpotifySettings,
  rawUri: string
): Promise<{
  response: SpotifyContextResponse;
  refreshed?: { accessToken: string; refreshToken?: string; tokenExpiry?: number };
}> {
  const match = rawUri
    .trim()
    .match(/^spotify:(playlist|album|artist|track):([a-zA-Z0-9]+)$/i);
  if (!match) {
    return { response: { ok: false, tracks: [], error: 'Unsupported Spotify URI.' } };
  }
  const type = match[1].toLowerCase() as 'playlist' | 'album' | 'artist' | 'track';
  const id = match[2];

  // Strictly require the active profile's personal user OAuth token (never Client Credentials)
  const tokRes = await getSpotifyPlaybackToken(cfg);
  let token = tokRes.accessToken;
  let refreshed = tokRes.refreshed;
  if (!token) {
    return {
      response: { ok: false, tracks: [], error: 'Spotify-Freigabe im Profil erforderlich.' },
      refreshed,
    };
  }

  const authedFetch = async (url: string): Promise<Response | null> => {
    let res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(7000),
    }).catch(() => null);
    if (res?.status === 401 && cfg.refreshToken) {
      const retryTok = await getSpotifyPlaybackToken(cfg, true);
      if (retryTok.accessToken) {
        token = retryTok.accessToken;
        refreshed = retryTok.refreshed ?? refreshed;
        res = await fetch(url, {
          headers: { Authorization: `Bearer ${token}` },
          cache: 'no-store',
          signal: AbortSignal.timeout(7000),
        }).catch(() => null);
      }
    }
    return res;
  };

  type RawPlaylistTrack = {
    id?: string;
    uri?: string;
    name?: string;
    duration_ms?: number;
    external_urls?: { spotify?: string } | null;
    artists?: Array<{ name?: string }> | null;
    album?: { name?: string; images?: Array<{ url?: string }> | null } | null;
  };

  const mapPlaylistItems = (
    rawItems: Array<{ track?: RawPlaylistTrack | null; item?: RawPlaylistTrack | null } | null> | undefined
  ): SpotifyTrackItem[] =>
    (rawItems ?? [])
      .map((it) => it?.item ?? it?.track)
      .filter((tr): tr is RawPlaylistTrack => Boolean(tr?.id && tr?.name && tr?.uri))
      .slice(0, 100)
      .map((tr) => ({
        id: tr.id!,
        uri: tr.uri!,
        name: tr.name!,
        artists: (Array.isArray(tr.artists) ? tr.artists : [])
          .map((a) => a?.name)
          .filter(Boolean)
          .join(', '),
        albumName: tr.album?.name,
        durationMs: tr.duration_ms ?? 0,
        artwork: (Array.isArray(tr.album?.images) ? tr.album!.images![0]?.url : '') || '',
        url: tr.external_urls?.spotify || `https://open.spotify.com/track/${tr.id}`,
      }));

  try {
    if (type === 'playlist') {
      const [metaRes, itemsRes] = await Promise.all([
        authedFetch(`${SPOTIFY_API}/playlists/${encodeURIComponent(id)}`),
        authedFetch(`${SPOTIFY_API}/playlists/${encodeURIComponent(id)}/items?limit=100`),
      ]);

      let metaData: {
        name?: string;
        owner?: { display_name?: string } | null;
        images?: Array<{ url?: string }> | null;
        items?: { items?: Array<{ track?: RawPlaylistTrack | null; item?: RawPlaylistTrack | null } | null> };
        tracks?: { items?: Array<{ track?: RawPlaylistTrack | null; item?: RawPlaylistTrack | null } | null> };
      } = {};
      if (metaRes?.ok) {
        metaData = (await metaRes.json().catch(() => ({}))) as typeof metaData;
      }

      // 1) Try /playlists/{id}/items (Spotify 2026 Web API), 2) fallback to /playlists/{id}/tracks, 3) fallback to embedded playlist payload
      let tracks: SpotifyTrackItem[] = [];
      let lastFailedRes: Response | null = null;

      if (itemsRes?.ok) {
        const d = (await itemsRes.json().catch(() => ({}))) as {
          items?: Array<{ track?: RawPlaylistTrack | null; item?: RawPlaylistTrack | null } | null>;
        };
        tracks = mapPlaylistItems(d.items);
      } else {
        lastFailedRes = itemsRes;
        const legacyRes = await authedFetch(
          `${SPOTIFY_API}/playlists/${encodeURIComponent(id)}/tracks?limit=100`
        );
        if (legacyRes?.ok) {
          const d = (await legacyRes.json().catch(() => ({}))) as {
            items?: Array<{ track?: RawPlaylistTrack | null; item?: RawPlaylistTrack | null } | null>;
          };
          tracks = mapPlaylistItems(d.items);
        } else {
          lastFailedRes = legacyRes ?? lastFailedRes;
        }
      }

      if (tracks.length === 0) {
        const embedded = mapPlaylistItems(metaData.items?.items ?? metaData.tracks?.items);
        if (embedded.length > 0) tracks = embedded;
      }

      if (tracks.length === 0 && lastFailedRes && !metaRes?.ok) {
        const errMsg = await parseSpotifyErrorMessage(lastFailedRes);
        return {
          response: { ok: false, tracks: [], error: errMsg },
          refreshed,
        };
      }
      if (tracks.length === 0 && lastFailedRes) {
        const errMsg = await parseSpotifyErrorMessage(lastFailedRes);
        return {
          response: {
            ok: false,
            uri: `spotify:playlist:${id}`,
            title: metaData.name || 'Spotify Playlist',
            artwork: (Array.isArray(metaData.images) ? metaData.images[0]?.url : '') || '',
            tracks: [],
            error: errMsg,
          },
          refreshed,
        };
      }

      return {
        response: {
          ok: true,
          uri: `spotify:playlist:${id}`,
          title: metaData.name || 'Spotify Playlist',
          subtitle: metaData.owner?.display_name
            ? `${tracks.length} Tracks · ${metaData.owner.display_name}`
            : `${tracks.length} Tracks`,
          artwork:
            (Array.isArray(metaData.images) ? metaData.images[0]?.url : '') ||
            tracks[0]?.artwork ||
            '',
          tracks,
        },
        refreshed,
      };
    }

    if (type === 'album') {
      const [metaRes, tracksRes] = await Promise.all([
        authedFetch(`${SPOTIFY_API}/albums/${encodeURIComponent(id)}`),
        authedFetch(`${SPOTIFY_API}/albums/${encodeURIComponent(id)}/tracks?limit=50`),
      ]);

      if (!tracksRes || !tracksRes.ok) {
        const errMsg = await parseSpotifyErrorMessage(tracksRes);
        return {
          response: { ok: false, tracks: [], error: errMsg },
          refreshed,
        };
      }

      const metaData = metaRes?.ok
        ? ((await metaRes.json().catch(() => ({}))) as {
            name?: string;
            artists?: Array<{ name?: string }> | null;
            images?: Array<{ url?: string }> | null;
          })
        : {};
      const tracksData = (await tracksRes.json()) as {
        items?: Array<{
          id?: string;
          uri?: string;
          name?: string;
          duration_ms?: number;
          external_urls?: { spotify?: string } | null;
          artists?: Array<{ name?: string }> | null;
        } | null>;
      };
      const albumArt = (Array.isArray(metaData.images) ? metaData.images[0]?.url : '') || '';
      const albumArtists = (Array.isArray(metaData.artists) ? metaData.artists : [])
        .map((a) => a?.name)
        .filter(Boolean)
        .join(', ');
      const tracks: SpotifyTrackItem[] = (tracksData.items ?? [])
        .filter((tr): tr is NonNullable<typeof tr> => Boolean(tr?.id && tr?.name && tr?.uri))
        .slice(0, 50)
        .map((tr) => ({
          id: tr.id!,
          uri: tr.uri!,
          name: tr.name!,
          artists:
            (Array.isArray(tr.artists) ? tr.artists : [])
              .map((a) => a?.name)
              .filter(Boolean)
              .join(', ') || albumArtists,
          albumName: metaData.name,
          durationMs: tr.duration_ms ?? 0,
          artwork: albumArt,
          url: tr.external_urls?.spotify || `https://open.spotify.com/track/${tr.id}`,
        }));
      return {
        response: {
          ok: true,
          uri: `spotify:album:${id}`,
          title: metaData.name || 'Spotify Album',
          subtitle: albumArtists || `${tracks.length} Tracks`,
          artwork: albumArt,
          tracks,
        },
        refreshed,
      };
    }

    if (type === 'artist') {
      const [artistRes, topRes] = await Promise.all([
        authedFetch(`${SPOTIFY_API}/artists/${encodeURIComponent(id)}`),
        authedFetch(`${SPOTIFY_API}/artists/${encodeURIComponent(id)}/top-tracks?market=DE`),
      ]);
      const artistData = artistRes?.ok
        ? ((await artistRes.json().catch(() => ({}))) as { name?: string; images?: Array<{ url?: string }> | null })
        : {};
      const topData = topRes?.ok
        ? ((await topRes.json().catch(() => ({}))) as {
            tracks?: Array<{
              id?: string;
              uri?: string;
              name?: string;
              duration_ms?: number;
              external_urls?: { spotify?: string } | null;
              artists?: Array<{ name?: string }> | null;
              album?: { name?: string; images?: Array<{ url?: string }> | null } | null;
            } | null>;
          })
        : {};
      const tracks: SpotifyTrackItem[] = (topData.tracks ?? [])
        .filter((tr): tr is NonNullable<typeof tr> => Boolean(tr?.id && tr?.name && tr?.uri))
        .map((tr) => ({
          id: tr.id!,
          uri: tr.uri!,
          name: tr.name!,
          artists: (Array.isArray(tr.artists) ? tr.artists : [])
            .map((a) => a?.name)
            .filter(Boolean)
            .join(', '),
          albumName: tr.album?.name,
          durationMs: tr.duration_ms ?? 0,
          artwork: (Array.isArray(tr.album?.images) ? tr.album!.images![0]?.url : '') || '',
          url: tr.external_urls?.spotify || `https://open.spotify.com/track/${tr.id}`,
        }));
      return {
        response: {
          ok: true,
          uri: `spotify:artist:${id}`,
          title: artistData.name || 'Spotify Artist',
          subtitle: `${tracks.length} Top Tracks`,
          artwork: (Array.isArray(artistData.images) ? artistData.images[0]?.url : '') || tracks[0]?.artwork || '',
          tracks,
        },
        refreshed,
      };
    }

    // Single track
    const res = await authedFetch(`${SPOTIFY_API}/tracks/${encodeURIComponent(id)}`);
    if (!res || !res.ok) {
      const errMsg = await parseSpotifyErrorMessage(res);
      return { response: { ok: false, tracks: [], error: errMsg }, refreshed };
    }
    const tr = (await res.json()) as {
      id?: string;
      uri?: string;
      name?: string;
      duration_ms?: number;
      external_urls?: { spotify?: string } | null;
      artists?: Array<{ name?: string }> | null;
      album?: { name?: string; images?: Array<{ url?: string }> | null } | null;
    };
    const art = (Array.isArray(tr.album?.images) ? tr.album!.images![0]?.url : '') || '';
    const artists = (Array.isArray(tr.artists) ? tr.artists : [])
      .map((a) => a?.name)
      .filter(Boolean)
      .join(', ');
    const item: SpotifyTrackItem = {
      id: tr.id || id,
      uri: tr.uri || `spotify:track:${id}`,
      name: tr.name || 'Spotify Track',
      artists,
      albumName: tr.album?.name,
      durationMs: tr.duration_ms ?? 0,
      artwork: art,
      url: tr.external_urls?.spotify || `https://open.spotify.com/track/${id}`,
    };
    return {
      response: {
        ok: true,
        uri: item.uri,
        title: item.name,
        subtitle: artists,
        artwork: art,
        tracks: [item],
      },
      refreshed,
    };
  } catch (err) {
    return {
      response: { ok: false, tracks: [], error: err instanceof Error ? err.message : 'Spotify error' },
      refreshed,
    };
  }
}
