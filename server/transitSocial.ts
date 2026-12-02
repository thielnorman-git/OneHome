import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  SocialPlatform,
  TransitAlert,
  TransitChannelPlatform,
  TransitChannelStatus,
  TransitDeparture,
  TransitFeedSnapshot,
  TransitFilterConfig,
  TransitMode,
  TransitSeverity,
  TransitSocialChannel,
  TransitSocialSettings,
  TransitStopConfig,
} from '../shared/types.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const TRANSIT_CACHE_FILE = path.join(DATA_DIR, 'transit-cache.json');

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export interface TransitCatalogItem {
  platform: TransitChannelPlatform;
  handle: string;
  label: string;
  operator: string;
  region: string;
}

export const TRANSIT_CHANNEL_CATALOG: TransitCatalogItem[] = [
  // Open, token-free real-time Bluesky & Mastodon transit channels (work immediately without API keys)
  { platform: 'bluesky', handle: 'opnv-berlin.bsky.social', label: 'Berlin ÖPNV Live (Bluesky)', operator: 'VBB / BVG / S-Bahn', region: 'Berlin / Brandenburg' },
  { platform: 'bluesky', handle: 'vizberlin.bsky.social', label: 'VIZ Berlin Verkehr (Bluesky)', operator: 'Verkehrsinformationszentrale Berlin', region: 'Berlin' },
  { platform: 'bluesky', handle: 'bvginfo.bsky.social', label: 'BVG Info (Bluesky)', operator: 'BVG', region: 'Berlin' },
  { platform: 'bluesky', handle: 'sbahnberlin.bsky.social', label: 'S-Bahn Berlin (Bluesky)', operator: 'S-Bahn Berlin GmbH', region: 'Berlin / Brandenburg' },
  { platform: 'mastodon', handle: 'BVG_Info@mastodon.social', label: 'BVG Info (Mastodon)', operator: 'BVG', region: 'Berlin' },
  { platform: 'mastodon', handle: 'opnv_bot@berlin.social', label: 'Berlin ÖPNV Bot (Mastodon)', operator: 'ÖPNV Berlin', region: 'Berlin / Brandenburg' },
  // X / Twitter & Instagram (require API token or RSS-Bridge due to platform login/rate-limit walls)
  { platform: 'x', handle: 'SBahnBerlin', label: 'S-Bahn Berlin', operator: 'S-Bahn Berlin GmbH', region: 'Berlin / Brandenburg' },
  { platform: 'instagram', handle: 'sbahnberlin', label: 'S-Bahn Berlin (Instagram)', operator: 'S-Bahn Berlin GmbH', region: 'Berlin / Brandenburg' },
  { platform: 'x', handle: 'BVG_Ubahn', label: 'BVG U-Bahn', operator: 'BVG', region: 'Berlin' },
  { platform: 'x', handle: 'BVG_Tram', label: 'BVG Tram', operator: 'BVG', region: 'Berlin' },
  { platform: 'x', handle: 'BVG_Bus', label: 'BVG Bus', operator: 'BVG', region: 'Berlin' },
  { platform: 'instagram', handle: 'bvg_weilwirdichlieben', label: 'BVG (Instagram)', operator: 'BVG', region: 'Berlin' },
  { platform: 'x', handle: 'VBB_Info', label: 'VBB Verkehrsinfo', operator: 'VBB', region: 'Berlin / Brandenburg' },
  { platform: 'instagram', handle: 'vbb_verkehrsverbund', label: 'VBB (Instagram)', operator: 'VBB', region: 'Berlin / Brandenburg' },
  { platform: 'x', handle: 'DBRegio_NO', label: 'DB Regio Nordost', operator: 'Deutsche Bahn', region: 'Berlin / Brandenburg / MV' },
  { platform: 'x', handle: 'MVGticker', label: 'MVG München Ticker', operator: 'MVG', region: 'München' },
  { platform: 'instagram', handle: 'mvg_muenchen', label: 'MVG München (Instagram)', operator: 'MVG', region: 'München' },
  { platform: 'x', handle: 'SBahnMuenchen', label: 'S-Bahn München', operator: 'DB Regio Bayern', region: 'München' },
  { platform: 'x', handle: 'hvv', label: 'HVV Hamburg', operator: 'HVV', region: 'Hamburg' },
  { platform: 'instagram', handle: 'hvv_de', label: 'HVV (Instagram)', operator: 'HVV', region: 'Hamburg' },
  { platform: 'x', handle: 'RMVinfo', label: 'RMV Verkehrsinfo', operator: 'RMV', region: 'Rhein-Main / Frankfurt' },
  { platform: 'x', handle: 'KVB_AG', label: 'KVB Köln', operator: 'KVB', region: 'Köln' },
  { platform: 'instagram', handle: 'kvbag', label: 'KVB Köln (Instagram)', operator: 'KVB', region: 'Köln' },
  { platform: 'x', handle: 'VRR_Info', label: 'VRR Verkehrsmeldungen', operator: 'VRR', region: 'NRW / Ruhrgebiet' },
  { platform: 'x', handle: 'VVS', label: 'VVS Stuttgart', operator: 'VVS', region: 'Stuttgart' },
  { platform: 'x', handle: 'uestra', label: 'ÜSTRA Hannover', operator: 'ÜSTRA', region: 'Hannover' },
  { platform: 'x', handle: 'DVBAG', label: 'DVB Dresden', operator: 'DVB', region: 'Dresden' },
  { platform: 'x', handle: 'LVB_direkt', label: 'LVB Leipzig', operator: 'LVB', region: 'Leipzig' },
  { platform: 'x', handle: 'wienerlinien', label: 'Wiener Linien', operator: 'Wiener Linien', region: 'Wien' },
  { platform: 'instagram', handle: 'wienerlinien', label: 'Wiener Linien (Instagram)', operator: 'Wiener Linien', region: 'Wien' },
  { platform: 'x', handle: 'railinfo_sbb', label: 'SBB Railinfo', operator: 'SBB', region: 'Schweiz' },
];

export function searchTransitCatalog(
  query: string,
  platform: 'all' | TransitChannelPlatform = 'all'
): TransitCatalogItem[] {
  const q = query.trim().toLowerCase().replace(/^@/, '');
  const filtered = TRANSIT_CHANNEL_CATALOG.filter((item) => {
    if (platform !== 'all' && item.platform !== platform) return false;
    if (!q) return true;
    return `${item.label} ${item.handle} ${item.operator} ${item.region}`.toLowerCase().includes(q);
  });

  // If user typed a custom handle that isn't already in catalog, suggest adding it directly
  if (q && /^[a-z0-9._@-]{2,80}$/i.test(q)) {
    const inferred: TransitChannelPlatform[] =
      platform !== 'all'
        ? [platform]
        : q.includes('@')
          ? ['mastodon']
          : q.includes('.bsky.') || q.includes('.')
            ? ['bluesky', 'x']
            : ['bluesky', 'x', 'instagram'];
    for (const p of inferred) {
      const cleanHandle = query.trim().replace(/^@/, '');
      const normalized =
        p === 'bluesky' && !cleanHandle.includes('.') ? `${cleanHandle}.bsky.social` : cleanHandle;
      if (!filtered.some((f) => f.platform === p && f.handle.toLowerCase() === normalized.toLowerCase())) {
        const pLabel =
          p === 'bluesky' ? 'Bluesky' : p === 'mastodon' ? 'Mastodon' : p === 'x' ? 'X' : 'Instagram';
        filtered.push({
          platform: p,
          handle: normalized,
          label: `@${normalized} (${pLabel})`,
          operator: 'Custom',
          region: 'Custom',
        });
      }
    }
  }
  return filtered.slice(0, 24);
}

// ── Strict Transit Relevance Filter & Line / Mode / Severity Extraction ──────

const DEFAULT_EXCLUDES = [
  'gewinnspiel',
  'verlosung',
  'giveaway',
  'stellenangebot',
  'karriere',
  'jetzt bewerben',
  'azubi',
  'ausbildung',
  'rabattcode',
  'merchandise',
  'merch',
  'frohe weihnachten',
  'frohes neues',
  'happy birthday',
  'quiz',
  '#werbung',
  '#anzeige',
  '#jobs',
];

const STRONG_DISRUPTION_TERMS = [
  'störung',
  'stoerung',
  'ausfall',
  'fällt aus',
  'entfällt',
  'ersatzverkehr',
  'sev',
  'sperrung',
  'gesperrt',
  'unterbrochen',
  'unterbrechung',
  'umleitung',
  'umgeleitet',
  'verspätung',
  'verspaetung',
  'verspätet',
  'unregelmäßig',
  'pendelverkehr',
  'polizeieinsatz',
  'feuerwehreinsatz',
  'notarzteinsatz',
  'weichenstörung',
  'signalstörung',
  'stellwerkstörung',
  'oberleitungsstörung',
  'fahrzeugstörung',
  'streik',
  'warnstreik',
  'verkehrsunfall',
  'disruption',
  'cancelled',
  'canceled',
  'delayed',
  'delay',
  'rerouted',
  'suspended',
  'rail replacement',
];

const INFRA_SCHEDULE_TERMS = [
  'bauarbeiten',
  'baustelle',
  'gleis',
  'gleiswechsel',
  'fahrplan',
  'fahrplanänderung',
  'abfahrt',
  'haltestelle',
  'bahnhof',
  'station',
  'verkehrsmeldung',
  'verkehrsinfo',
  'betriebslage',
  'linie',
  'linien',
  'linienführung',
  'takt',
  'ohne halt',
  'hält nicht',
  'endstation',
  'verkehr',
  'construction',
  'timetable',
  'schedule',
  'platform',
  'detour',
];

const TRANSIT_MODE_TERMS = [
  's-bahn',
  'sbahn',
  'u-bahn',
  'ubahn',
  'tram',
  'straßenbahn',
  'strassenbahn',
  'metrotram',
  'metrobus',
  'bus',
  'regio',
  'regionalbahn',
  'regionalexpress',
  'öpnv',
  'oepnv',
  'nahverkehr',
  'fähre',
  'faehre',
  'stadtbahn',
  'subway',
  'metro',
  'commuter rail',
];

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsTerm(lowerText: string, term: string): boolean {
  const t = term.trim().toLowerCase();
  if (!t) return false;
  if (t.length <= 3 && /^[a-z0-9]+$/i.test(t)) {
    return new RegExp(`\\b${escapeRegex(t)}\\b`, 'i').test(lowerText);
  }
  return lowerText.includes(t);
}

export function extractTransitLines(text: string): string[] {
  const found = new Set<string>();
  const patterns: Array<[RegExp, (m: RegExpExecArray) => string]> = [
    [/\bS\s?([1-9]\d?[a-z]?)\b/g, (m) => `S${m[1].toUpperCase()}`],
    [/\bU\s?([1-9]\d?)\b/g, (m) => `U${m[1]}`],
    [/\b(RE|RB|FEX|IRE|MEX|IC|ICE|EC)\s?(\d{1,3})\b/gi, (m) => `${m[1].toUpperCase()}${m[2]}`],
    [/\b(M\d{1,2})\b/g, (m) => m[1].toUpperCase()],
    [/\b(?:Tram|Straßenbahn|Strassenbahn|STR)\s*(\d{1,3})\b/gi, (m) => `Tram ${m[1]}`],
    [/\b(?:Bus|ExpressBus|Nachtbus)\s*([XN]?\d{1,4})\b/gi, (m) => `Bus ${m[1].toUpperCase()}`],
    [/\b([XN]\d{1,3})\b/g, (m) => m[1].toUpperCase()],
    [/\b(?:Fähre|F)\s?(\d{1,2})\b/g, (m) => `F${m[1]}`],
  ];

  for (const [rx, fmt] of patterns) {
    let match: RegExpExecArray | null;
    while ((match = rx.exec(text)) !== null) {
      const normalized = fmt(match);
      if (normalized.length <= 12) found.add(normalized);
      if (found.size >= 8) break;
    }
  }
  return Array.from(found);
}

export function detectTransitModes(text: string, lines: string[], channelHint = ''): TransitMode[] {
  const lower = `${text} ${channelHint}`.toLowerCase();
  const modes = new Set<TransitMode>();

  if (lines.some((l) => /^S\d/.test(l)) || /\bs-?bahn\b/i.test(lower)) modes.add('sbahn');
  if (lines.some((l) => /^U\d/.test(l)) || /\bu-?bahn\b|\bsubway\b/i.test(lower)) modes.add('ubahn');
  if (lines.some((l) => /^(M\d|Tram )/.test(l)) || /\btram\b|straßenbahn|strassenbahn|stadtbahn/i.test(lower)) {
    modes.add('tram');
  }
  if (lines.some((l) => /^(Bus |[XN]\d)/.test(l)) || /\bbus\b|\bsev\b|ersatzverkehr/i.test(lower)) {
    modes.add('bus');
  }
  if (lines.some((l) => /^(RE|RB|FEX|IRE|MEX|IC|ICE|EC)\d/.test(l)) || /\bregio|regionalbahn|regionalexpress|gleis\b/i.test(lower)) {
    modes.add('regio');
  }
  if (lines.some((l) => /^F\d/.test(l)) || /fähre|faehre|ferry/i.test(lower)) modes.add('ferry');

  if (modes.size === 0) modes.add('other');
  return Array.from(modes);
}

export function detectTransitSeverity(lowerText: string): TransitSeverity {
  if (
    /(störung|stoerung|ausfall|fällt aus|entfällt|sperrung|gesperrt|unterbrochen|unterbrechung|ersatzverkehr|\bsev\b|polizeieinsatz|feuerwehreinsatz|notarzteinsatz|streik|warnstreik|disruption|cancelled|suspended)/i.test(
      lowerText
    )
  ) {
    return 'disruption';
  }
  if (/(verspätung|verspaetung|verspätet|unregelmäßig|delay|delayed)/i.test(lowerText)) {
    return 'delay';
  }
  if (/(bauarbeiten|baustelle|umleitung|umgeleitet|gleiswechsel|construction|detour|rerouted)/i.test(lowerText)) {
    return 'construction';
  }
  return 'info';
}

export interface TransitFilterEvaluation {
  relevant: boolean;
  relevanceScore: number;
  lines: string[];
  modes: TransitMode[];
  severity: TransitSeverity;
  matchedKeywords: string[];
  excludedBy?: string;
}

export function evaluateTransitPost(
  rawText: string,
  filter: TransitFilterConfig,
  channelHint = ''
): TransitFilterEvaluation {
  const text = cleanPostText(rawText);
  const lower = text.toLowerCase();

  // 1. Hard exclusion check (marketing, giveaways, jobs, custom excludes)
  const excludes = Array.from(new Set([...DEFAULT_EXCLUDES, ...(filter.excludeKeywords ?? [])]));
  for (const ex of excludes) {
    if (containsTerm(lower, ex)) {
      return {
        relevant: false,
        relevanceScore: 0,
        lines: [],
        modes: ['other'],
        severity: 'info',
        matchedKeywords: [],
        excludedBy: ex,
      };
    }
  }

  const lines = extractTransitLines(text);
  const matchedKeywords: string[] = [];
  let score = 0;
  let hasOperationalSignal = false;

  if (lines.length > 0) {
    score += Math.min(34, 22 + (lines.length - 1) * 4);
    hasOperationalSignal = true;
  }

  for (const term of STRONG_DISRUPTION_TERMS) {
    if (containsTerm(lower, term)) {
      score += 28;
      hasOperationalSignal = true;
      matchedKeywords.push(term);
      if (matchedKeywords.length >= 6) break;
    }
  }

  for (const term of INFRA_SCHEDULE_TERMS) {
    if (containsTerm(lower, term)) {
      score += 16;
      hasOperationalSignal = true;
      matchedKeywords.push(term);
      if (matchedKeywords.length >= 8) break;
    }
  }

  for (const term of TRANSIT_MODE_TERMS) {
    if (containsTerm(lower, term)) {
      score += 12;
      matchedKeywords.push(term);
      if (matchedKeywords.length >= 10) break;
    }
  }

  for (const inc of filter.includeKeywords ?? []) {
    if (containsTerm(lower, inc)) {
      score += 25;
      hasOperationalSignal = true;
      matchedKeywords.push(inc);
    }
  }

  const clampedScore = Math.min(100, score);
  const minScore = typeof filter.minRelevanceScore === 'number' ? filter.minRelevanceScore : 25;
  const relevant = clampedScore >= minScore && hasOperationalSignal;
  const modes = detectTransitModes(text, lines, channelHint);
  const severity = detectTransitSeverity(lower);

  return {
    relevant,
    relevanceScore: clampedScore,
    lines,
    modes,
    severity,
    matchedKeywords: Array.from(new Set(matchedKeywords)),
  };
}

export function cleanPostText(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

// ── RSS / Atom & Platform Fetchers with Graceful Fallbacks ───────────────────

interface RawSocialPost {
  id: string;
  text: string;
  publishedAt: string;
  url: string;
}

interface FetchChannelOutcome {
  posts: RawSocialPost[];
  status: TransitChannelStatus['status'];
  messageDe?: string;
  messageEn?: string;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, timeoutMs = 8000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json, application/rss+xml, application/xml, text/xml, text/html;q=0.8',
        ...(init.headers ?? {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

function parseRssOrAtomXml(xml: string, fallbackUrl: string): RawSocialPost[] {
  const posts: RawSocialPost[] = [];
  const itemMatches = xml.match(/<(item|entry)\b[\s\S]*?<\/\1>/gi) ?? [];
  for (let i = 0; i < itemMatches.length && i < 25; i++) {
    const block = itemMatches[i];
    const readTag = (tag: string) => {
      const m = block.match(new RegExp(`<${tag}[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?<\\/${tag}>`, 'i'));
      return m ? m[1].trim() : '';
    };
    const title = readTag('title');
    const desc = readTag('description') || readTag('summary') || readTag('content');
    const linkTag = readTag('link') || block.match(/<link[^>]+href="([^"]+)"/i)?.[1] || fallbackUrl;
    const pub = readTag('pubDate') || readTag('published') || readTag('updated');
    const guid = readTag('guid') || readTag('id') || `${linkTag}-${i}`;
    const combined = cleanPostText(desc && desc.length > title.length ? desc : title || desc);
    if (!combined) continue;
    const parsedDate = pub && !Number.isNaN(Date.parse(pub)) ? new Date(pub).toISOString() : new Date().toISOString();
    posts.push({
      id: guid,
      text: combined,
      publishedAt: parsedDate,
      url: linkTag,
    });
  }
  return posts;
}

async function fetchXChannel(
  channel: TransitSocialChannel,
  settings: TransitSocialSettings
): Promise<FetchChannelOutcome> {
  const handle = channel.handle.replace(/^@/, '').trim();
  const profileUrl = `https://x.com/${encodeURIComponent(handle)}`;

  // Strategy 1: Official X API v2 if Bearer Token is configured
  if (settings.xBearerToken?.trim()) {
    try {
      const headers = { Authorization: `Bearer ${settings.xBearerToken.trim()}` };
      const userRes = await fetchWithTimeout(
        `https://api.x.com/2/users/by/username/${encodeURIComponent(handle)}`,
        { headers }
      );
      if (userRes.status === 429) {
        return {
          posts: [],
          status: 'rate_limited',
          messageDe: 'X-API Rate-Limit erreicht — Cache-Fallback aktiv.',
          messageEn: 'X API rate limit reached — using cached fallback.',
        };
      }
      if (userRes.status === 401 || userRes.status === 403) {
        return {
          posts: [],
          status: 'auth_required',
          messageDe: 'X Bearer-Token ungültig oder abgelaufen.',
          messageEn: 'X Bearer token invalid or expired.',
        };
      }
      if (userRes.ok) {
        const userData = (await userRes.json()) as { data?: { id?: string } };
        const userId = userData.data?.id;
        if (userId) {
          const tweetsRes = await fetchWithTimeout(
            `https://api.x.com/2/users/${userId}/tweets?max_results=20&tweet.fields=created_at&exclude=replies`,
            { headers }
          );
          if (tweetsRes.ok) {
            const td = (await tweetsRes.json()) as {
              data?: Array<{ id: string; text: string; created_at?: string }>;
            };
            const posts: RawSocialPost[] = (td.data ?? []).map((tw) => ({
              id: tw.id,
              text: tw.text,
              publishedAt: tw.created_at || new Date().toISOString(),
              url: `${profileUrl}/status/${tw.id}`,
            }));
            return { posts, status: 'ok' };
          }
        }
      }
    } catch {
      // fall through to RSS/syndication
    }
  }

  // Strategy 2: Custom RSS-Bridge or configured Nitter RSS feed
  const rssUrl =
    channel.rssBridgeUrl?.trim() ||
    (settings.nitterInstanceUrl?.trim()
      ? `${settings.nitterInstanceUrl.trim().replace(/\/+$/, '')}/${encodeURIComponent(handle)}/rss`
      : '');
  if (rssUrl) {
    try {
      const r = await fetchWithTimeout(rssUrl);
      if (r.ok) {
        const xml = await r.text();
        const posts = parseRssOrAtomXml(xml, profileUrl);
        if (posts.length > 0) return { posts, status: 'ok' };
      }
    } catch {
      // fall through
    }
  }

  // Strategy 3: Public X Syndication timeline (no token needed when unblocked)
  try {
    const synRes = await fetchWithTimeout(
      `https://syndication.twitter.com/srv/timeline-profile/screen-name/${encodeURIComponent(handle)}`,
      { headers: { Accept: 'text/html' } }
    );
    if (synRes.status === 429) {
      return {
        posts: [],
        status: 'rate_limited',
        messageDe: 'X/Twitter drosselt öffentliche Abrufe (Rate-Limit). Hinterlege optional einen X Bearer-Token oder eine RSS-Bridge in den Settings.',
        messageEn: 'X/Twitter rate-limited public requests. Optionally configure an X Bearer token or RSS bridge in Settings.',
      };
    }
    if (synRes.ok) {
      const html = await synRes.text();
      const nextMatch = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i);
      if (nextMatch) {
        const parsed = JSON.parse(nextMatch[1]) as {
          props?: {
            pageProps?: {
              timeline?: {
                entries?: Array<{
                  content?: {
                    tweet?: {
                      id_str?: string;
                      full_text?: string;
                      text?: string;
                      created_at?: string;
                    };
                  };
                }>;
              };
            };
          };
        };
        const entries = parsed.props?.pageProps?.timeline?.entries ?? [];
        const posts: RawSocialPost[] = entries
          .map((e) => e.content?.tweet)
          .filter((t): t is NonNullable<typeof t> => Boolean(t && (t.full_text || t.text)))
          .map((t, idx) => ({
            id: t.id_str || `${handle}-${idx}`,
            text: t.full_text || t.text || '',
            publishedAt:
              t.created_at && !Number.isNaN(Date.parse(t.created_at))
                ? new Date(t.created_at).toISOString()
                : new Date().toISOString(),
            url: t.id_str ? `${profileUrl}/status/${t.id_str}` : profileUrl,
          }));
        if (posts.length > 0) return { posts, status: 'ok' };
      }
    }
    return {
      posts: [],
      status: 'blocked',
      messageDe: 'X/Twitter erfordert derzeit eine Anmeldung oder blockiert den Direktabruf. Nutze optional einen X Bearer-Token oder eine RSS-Bridge.',
      messageEn: 'X/Twitter currently requires login or blocks direct fetching. Optionally configure an X Bearer token or RSS bridge.',
    };
  } catch {
    return {
      posts: [],
      status: 'blocked',
      messageDe: 'X/Twitter aktuell nicht direkt erreichbar (Netzwerk/Blockade) — Cache-Fallback wird genutzt.',
      messageEn: 'X/Twitter currently unreachable (network/blocked) — using cached fallback.',
    };
  }
}

async function fetchInstagramChannel(
  channel: TransitSocialChannel,
  settings: TransitSocialSettings
): Promise<FetchChannelOutcome> {
  const handle = channel.handle.replace(/^@/, '').trim();
  const profileUrl = `https://www.instagram.com/${encodeURIComponent(handle)}/`;

  // Strategy 1: Custom RSS-Bridge URL (recommended self-hosted bridge)
  if (channel.rssBridgeUrl?.trim()) {
    try {
      const r = await fetchWithTimeout(channel.rssBridgeUrl.trim());
      if (r.ok) {
        const xml = await r.text();
        const posts = parseRssOrAtomXml(xml, profileUrl);
        if (posts.length > 0) return { posts, status: 'ok' };
      }
    } catch {
      // fall through
    }
  }

  // Strategy 2: Official Instagram Graph API (if token provided)
  if (settings.instagramAccessToken?.trim()) {
    try {
      const r = await fetchWithTimeout(
        `https://graph.instagram.com/me/media?fields=id,caption,permalink,timestamp&limit=20&access_token=${encodeURIComponent(
          settings.instagramAccessToken.trim()
        )}`
      );
      if (r.status === 429) {
        return {
          posts: [],
          status: 'rate_limited',
          messageDe: 'Instagram-API Rate-Limit erreicht — Cache-Fallback aktiv.',
          messageEn: 'Instagram API rate limit reached — using cached fallback.',
        };
      }
      if (r.ok) {
        const body = (await r.json()) as {
          data?: Array<{ id: string; caption?: string; permalink?: string; timestamp?: string }>;
        };
        const posts: RawSocialPost[] = (body.data ?? [])
          .filter((d) => Boolean(d.caption))
          .map((d) => ({
            id: d.id,
            text: d.caption ?? '',
            publishedAt: d.timestamp || new Date().toISOString(),
            url: d.permalink || profileUrl,
          }));
        if (posts.length > 0) return { posts, status: 'ok' };
      }
    } catch {
      // fall through
    }
  }

  // Strategy 3: Public Instagram web_profile_info (may be gated by login wall)
  try {
    const r = await fetchWithTimeout(
      `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(handle)}`,
      {
        headers: {
          'x-ig-app-id': '936619743392459',
          Accept: 'application/json',
        },
      }
    );
    if (r.status === 429) {
      return {
        posts: [],
        status: 'rate_limited',
        messageDe: 'Instagram Rate-Limit erreicht — gespeicherter Cache wird verwendet.',
        messageEn: 'Instagram rate limit reached — using cached data.',
      };
    }
    if (r.status === 401 || r.status === 403) {
      return {
        posts: [],
        status: 'auth_required',
        messageDe: 'Instagram blockiert anonyme Abrufe (Login erforderlich). Hinterlege optional eine RSS-Bridge-URL oder ein Instagram-Token in den Settings.',
        messageEn: 'Instagram requires authentication for direct access. Optionally add an RSS-Bridge URL or Instagram token in Settings.',
      };
    }
    if (r.ok) {
      const json = (await r.json()) as {
        data?: {
          user?: {
            edge_owner_to_timeline_media?: {
              edges?: Array<{
                node?: {
                  id?: string;
                  shortcode?: string;
                  taken_at_timestamp?: number;
                  edge_media_to_caption?: { edges?: Array<{ node?: { text?: string } }> };
                };
              }>;
            };
          };
        };
      };
      const edges = json.data?.user?.edge_owner_to_timeline_media?.edges ?? [];
      const posts: RawSocialPost[] = edges
        .map((e) => e.node)
        .filter((n): n is NonNullable<typeof n> => Boolean(n))
        .map((n, idx) => ({
          id: n.id || `${handle}-${idx}`,
          text: n.edge_media_to_caption?.edges?.[0]?.node?.text ?? '',
          publishedAt: n.taken_at_timestamp
            ? new Date(n.taken_at_timestamp * 1000).toISOString()
            : new Date().toISOString(),
          url: n.shortcode ? `https://www.instagram.com/p/${n.shortcode}/` : profileUrl,
        }))
        .filter((p) => Boolean(p.text));
      if (posts.length > 0) return { posts, status: 'ok' };
    }
    return {
      posts: [],
      status: 'auth_required',
      messageDe: 'Instagram liefert ohne Login/Bridge keine Beiträge. Hinterlege optional eine RSS-Bridge-URL oder ein Instagram-Token.',
      messageEn: 'Instagram returned no public posts without login/bridge. Optionally configure an RSS-Bridge URL or Instagram token.',
    };
  } catch {
    return {
      posts: [],
      status: 'blocked',
      messageDe: 'Instagram aktuell nicht erreichbar — gespeicherte Cache-Meldungen werden genutzt.',
      messageEn: 'Instagram currently unreachable — falling back to cached alerts.',
    };
  }
}

async function fetchBlueskyChannel(channel: TransitSocialChannel): Promise<FetchChannelOutcome> {
  const rawHandle = channel.handle.replace(/^@/, '').trim();
  const actor = rawHandle.includes('.') ? rawHandle : `${rawHandle}.bsky.social`;
  const profileUrl = `https://bsky.app/profile/${encodeURIComponent(actor)}`;

  try {
    const res = await fetchWithTimeout(
      `https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(actor)}&limit=25&filter=posts_no_replies`,
      { headers: { Accept: 'application/json' } }
    );
    if (res.status === 429) {
      return {
        posts: [],
        status: 'rate_limited',
        messageDe: 'Bluesky Rate-Limit kurzzeitig erreicht — Cache-Fallback aktiv.',
        messageEn: 'Bluesky rate limit reached — using cached fallback.',
      };
    }
    if (!res.ok) {
      return {
        posts: [],
        status: 'error',
        messageDe: `Bluesky-Kanal @${actor} konnte nicht geladen werden (HTTP ${res.status}).`,
        messageEn: `Could not fetch Bluesky channel @${actor} (HTTP ${res.status}).`,
      };
    }
    const json = (await res.json()) as {
      feed?: Array<{
        post?: {
          uri?: string;
          cid?: string;
          author?: { handle?: string };
          record?: { text?: string; createdAt?: string };
        };
      }>;
    };
    const posts: RawSocialPost[] = [];
    for (let i = 0; i < (json.feed?.length ?? 0); i++) {
      const p = json.feed?.[i]?.post;
      const text = p?.record?.text?.trim();
      if (!p || !text) continue;
      const rkey = p.uri?.split('/').pop();
      const authorHandle = p.author?.handle || actor;
      const postUrl = rkey ? `https://bsky.app/profile/${encodeURIComponent(authorHandle)}/post/${rkey}` : profileUrl;
      const createdAt =
        p.record?.createdAt && !Number.isNaN(Date.parse(p.record.createdAt))
          ? new Date(p.record.createdAt).toISOString()
          : new Date().toISOString();
      posts.push({
        id: p.cid || rkey || `${actor}-${i}`,
        text,
        publishedAt: createdAt,
        url: postUrl,
      });
    }
    return { posts, status: 'ok' };
  } catch {
    return {
      posts: [],
      status: 'error',
      messageDe: `Bluesky-Kanal @${actor} aktuell nicht erreichbar — Cache-Fallback aktiv.`,
      messageEn: `Bluesky channel @${actor} currently unreachable — using cached fallback.`,
    };
  }
}

async function fetchMastodonChannel(channel: TransitSocialChannel): Promise<FetchChannelOutcome> {
  const clean = channel.handle.replace(/^@/, '').trim();
  let rssUrl = channel.rssBridgeUrl?.trim() || '';
  let profileUrl = rssUrl;

  if (!rssUrl) {
    if (clean.startsWith('http://') || clean.startsWith('https://')) {
      profileUrl = clean.replace(/\.rss$/i, '');
      rssUrl = clean.endsWith('.rss') ? clean : `${clean.replace(/\/+$/, '')}.rss`;
    } else if (clean.includes('@')) {
      const [user, instance] = clean.split('@');
      if (user && instance) {
        profileUrl = `https://${instance}/@${encodeURIComponent(user)}`;
        rssUrl = `${profileUrl}.rss`;
      }
    }
  }

  if (!rssUrl) {
    return {
      posts: [],
      status: 'error',
      messageDe: 'Ungültiges Mastodon-Handle. Format: benutzer@instanz.tld (z. B. BVG_Info@mastodon.social).',
      messageEn: 'Invalid Mastodon handle. Expected format: user@instance.tld (e.g. BVG_Info@mastodon.social).',
    };
  }

  try {
    const res = await fetchWithTimeout(rssUrl, { headers: { Accept: 'application/rss+xml, application/xml, text/xml' } });
    if (!res.ok) {
      return {
        posts: [],
        status: 'error',
        messageDe: `Mastodon-Feed @${clean} konnte nicht geladen werden (HTTP ${res.status}).`,
        messageEn: `Could not load Mastodon feed @${clean} (HTTP ${res.status}).`,
      };
    }
    const xml = await res.text();
    const posts = parseRssOrAtomXml(xml, profileUrl || rssUrl);
    return { posts, status: 'ok' };
  } catch {
    return {
      posts: [],
      status: 'error',
      messageDe: `Mastodon-Feed @${clean} aktuell nicht erreichbar — Cache-Fallback aktiv.`,
      messageEn: `Mastodon feed @${clean} currently unreachable — using cached fallback.`,
    };
  }
}

// ── BVG / VBB Public REST API (v6.bvg.transport.rest + v6.vbb.transport.rest) ─

const BVG_API_ENDPOINTS = ['https://v6.bvg.transport.rest', 'https://v6.vbb.transport.rest'];

function mapHafasProductToMode(product?: string, lineName = ''): TransitMode {
  const p = (product ?? '').toLowerCase();
  if (p === 'suburban' || /^S\d/i.test(lineName)) return 'sbahn';
  if (p === 'subway' || /^U\d/i.test(lineName)) return 'ubahn';
  if (p === 'tram' || /^(M\d|Tram)/i.test(lineName)) return 'tram';
  if (p === 'bus' || /^(Bus|[XN]\d)/i.test(lineName)) return 'bus';
  if (p === 'regional' || p === 'express' || /^(RE|RB|FEX|IC|ICE|EC)/i.test(lineName)) return 'regio';
  if (p === 'ferry' || /^F\d/i.test(lineName)) return 'ferry';
  return 'other';
}

async function fetchJsonFromBvgEndpoints<T>(
  relPath: string,
  customBaseUrl?: string
): Promise<{ ok: true; data: T; baseUrl: string } | { ok: false; status: number; error: string }> {
  const candidates = customBaseUrl?.trim()
    ? [customBaseUrl.trim().replace(/\/+$/, ''), ...BVG_API_ENDPOINTS]
    : BVG_API_ENDPOINTS;
  const unique = Array.from(new Set(candidates));
  let lastStatus = 0;
  let lastError = 'Unreachable';

  for (const base of unique) {
    try {
      const r = await fetchWithTimeout(`${base}${relPath}`, { headers: { Accept: 'application/json' } }, 8500);
      lastStatus = r.status;
      if (r.ok) {
        const data = (await r.json()) as T;
        return { ok: true, data, baseUrl: base };
      }
      lastError = `HTTP ${r.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Network error';
    }
  }
  return { ok: false, status: lastStatus, error: lastError };
}

export async function searchBvgStops(
  query: string,
  customBaseUrl?: string
): Promise<TransitStopConfig[]> {
  const q = query.trim();
  if (!q) {
    return [
      { id: '900100003', name: 'S+U Alexanderplatz Bhf (Berlin)' },
      { id: '900003201', name: 'S+U Berlin Hauptbahnhof' },
      { id: '900023201', name: 'S+U Zoologischer Garten Bhf (Berlin)' },
      { id: '900120003', name: 'S Ostkreuz Bhf (Berlin)' },
      { id: '900100001', name: 'S+U Friedrichstr. Bhf (Berlin)' },
      { id: '900058101', name: 'S+U Südkreuz Bhf (Berlin)' },
    ];
  }
  const res = await fetchJsonFromBvgEndpoints<
    Array<{ type?: string; id?: string; name?: string }>
  >(
    `/locations?query=${encodeURIComponent(q)}&poi=false&addresses=false&results=10`,
    customBaseUrl
  );
  if (!res.ok || !Array.isArray(res.data)) return [];
  return res.data
    .filter((item) => (item.type === 'stop' || item.type === 'station') && item.id && item.name)
    .map((item) => ({ id: String(item.id), name: String(item.name) }));
}

export async function fetchStopDepartures(
  stop: TransitStopConfig,
  customBaseUrl?: string,
  durationMinutes = 60
): Promise<TransitDeparture[]> {
  const res = await fetchJsonFromBvgEndpoints<
    HafasDepartureRaw[] | { departures?: HafasDepartureRaw[] }
  >(
    `/stops/${encodeURIComponent(stop.id)}/departures?duration=${Math.max(15, Math.min(180, durationMinutes))}&results=16&remarks=true&language=de`,
    customBaseUrl
  );
  if (!res.ok) return [];
  const list = Array.isArray(res.data) ? res.data : res.data?.departures ?? [];
  const out: TransitDeparture[] = [];
  for (const dep of list) {
    const lineName = String(dep.line?.name ?? dep.line?.productName ?? '').trim();
    if (!lineName) continue;
    const mode = mapHafasProductToMode(dep.line?.product, lineName);
    const whenIso = dep.when || dep.plannedWhen || new Date().toISOString();
    const delayMin = typeof dep.delay === 'number' ? Math.round(dep.delay / 60) : 0;
    const remarks = (dep.remarks ?? [])
      .filter((rm) => rm.type === 'warning' || rm.type === 'status')
      .map((rm) => cleanPostText(rm.summary || rm.text || ''))
      .filter((t) => t.length >= 6)
      .slice(0, 2);
    out.push({
      id: dep.tripId ? `${stop.id}-${dep.tripId}` : `${stop.id}-${lineName}-${whenIso}`,
      stopId: stop.id,
      stopName: dep.stop?.name || stop.name,
      line: lineName,
      mode,
      direction: String(dep.direction ?? '').trim() || '—',
      when: whenIso,
      plannedWhen: dep.plannedWhen || undefined,
      delayMinutes: delayMin,
      cancelled: Boolean(dep.cancelled),
      platform: dep.platform || dep.plannedPlatform || undefined,
      remarks: Array.from(new Set(remarks)),
    });
  }
  out.sort((a, b) => Date.parse(a.when) - Date.parse(b.when));
  return out.slice(0, 14);
}

interface HafasDepartureRaw {
  tripId?: string;
  stop?: { id?: string; name?: string };
  when?: string | null;
  plannedWhen?: string | null;
  delay?: number | null;
  cancelled?: boolean;
  platform?: string | null;
  plannedPlatform?: string | null;
  direction?: string | null;
  line?: { name?: string; product?: string; productName?: string };
  remarks?: Array<{ type?: string; code?: string; summary?: string; text?: string }>;
}

async function fetchBvgApiData(settings: TransitSocialSettings): Promise<{
  ok: boolean;
  departures: TransitDeparture[];
  alerts: TransitAlert[];
  status: TransitChannelStatus;
}> {
  const bvgCfg = settings.bvgApi;
  const stops = bvgCfg?.stops?.length
    ? bvgCfg.stops
    : [{ id: '900100003', name: 'S+U Alexanderplatz Bhf (Berlin)' }];
  const duration = Math.max(15, Math.min(180, bvgCfg?.durationMinutes ?? 60));

  const departures: TransitDeparture[] = [];
  const alertsByKey = new Map<string, TransitAlert>();
  let anyOk = false;
  let lastErr = '';
  let lastHttpStatus = 0;

  await Promise.all(
    stops.map(async (stop) => {
      const res = await fetchJsonFromBvgEndpoints<
        HafasDepartureRaw[] | { departures?: HafasDepartureRaw[] }
      >(
        `/stops/${encodeURIComponent(stop.id)}/departures?duration=${duration}&results=25&remarks=true&language=de`,
        bvgCfg?.baseUrl
      );
      if (!res.ok) {
        lastHttpStatus = res.status;
        lastErr = res.error;
        return;
      }
      anyOk = true;
      const list = Array.isArray(res.data) ? res.data : res.data?.departures ?? [];
      for (const dep of list) {
        const lineName = String(dep.line?.name ?? dep.line?.productName ?? '').trim();
        if (!lineName) continue;
        const mode = mapHafasProductToMode(dep.line?.product, lineName);
        const whenIso = dep.when || dep.plannedWhen || new Date().toISOString();
        const delayMin = typeof dep.delay === 'number' ? Math.round(dep.delay / 60) : 0;
        const cancelled = Boolean(dep.cancelled);
        const remarkTexts: string[] = [];

        for (const rm of dep.remarks ?? []) {
          if (rm.type !== 'warning' && rm.type !== 'status') continue;
          const txt = cleanPostText(rm.summary || rm.text || '');
          if (!txt || txt.length < 8) continue;
          remarkTexts.push(txt);

          const alertKey = `${lineName}::${txt.slice(0, 90).toLowerCase()}`;
          if (!alertsByKey.has(alertKey)) {
            const lines = Array.from(new Set([lineName, ...extractTransitLines(txt)]));
            const modes = detectTransitModes(txt, lines, dep.line?.product ?? '');
            const sev = detectTransitSeverity(txt.toLowerCase());
            alertsByKey.set(alertKey, {
              id: `bvg-api-${Buffer.from(alertKey).toString('base64url').slice(0, 24)}`,
              channelId: 'bvg-vbb-api',
              channelLabel: 'BVG / VBB Live-API',
              handle: 'bvg.transport.rest',
              platform: 'bvg_api',
              publishedAt: new Date().toISOString(),
              summary: txt.length > 260 ? `${txt.slice(0, 257)}…` : txt,
              url: 'https://www.bvg.de/de/verbindungen/verkehrsmeldungen',
              lines,
              modes,
              severity: rm.type === 'warning' && sev === 'info' ? 'disruption' : sev,
              relevanceScore: 95,
              matchedKeywords: ['BVG/VBB Live-API'],
              fromCache: false,
            });
          }
        }

        // Also surface cancelled trips as structured disruption alert
        if (cancelled) {
          const cancelText = `${lineName} → ${dep.direction ?? ''} (${stop.name}): Fahrt fällt aus.`;
          const cKey = `cancel::${lineName}::${stop.id}`;
          if (!alertsByKey.has(cKey)) {
            alertsByKey.set(cKey, {
              id: `bvg-cancel-${lineName}-${stop.id}`,
              channelId: 'bvg-vbb-api',
              channelLabel: 'BVG / VBB Live-API',
              handle: 'bvg.transport.rest',
              platform: 'bvg_api',
              publishedAt: whenIso,
              summary: cancelText,
              url: 'https://www.bvg.de/de/verbindungen/verkehrsmeldungen',
              lines: [lineName],
              modes: [mode],
              severity: 'disruption',
              relevanceScore: 98,
              matchedKeywords: ['Ausfall', 'BVG/VBB Live-API'],
              fromCache: false,
            });
          }
        }

        departures.push({
          id: dep.tripId ? `${stop.id}-${dep.tripId}` : `${stop.id}-${lineName}-${whenIso}`,
          stopId: stop.id,
          stopName: dep.stop?.name || stop.name,
          line: lineName,
          mode,
          direction: String(dep.direction ?? '').trim() || '—',
          when: whenIso,
          plannedWhen: dep.plannedWhen || undefined,
          delayMinutes: delayMin,
          cancelled,
          platform: dep.platform || dep.plannedPlatform || undefined,
          remarks: Array.from(new Set(remarkTexts)).slice(0, 2),
        });
      }
    })
  );

  departures.sort((a, b) => Date.parse(a.when) - Date.parse(b.when));
  const alerts = Array.from(alertsByKey.values());

  return {
    ok: anyOk,
    departures: departures.slice(0, 40),
    alerts,
    status: {
      channelId: 'bvg-vbb-api',
      channelLabel: 'BVG / VBB Live-API',
      handle: 'bvg.transport.rest',
      platform: 'bvg_api',
      status: anyOk ? 'ok' : lastHttpStatus === 429 ? 'rate_limited' : 'error',
      fetchedCount: departures.length,
      relevantCount: alerts.length,
      filteredOutCount: 0,
      lastUpdated: new Date().toISOString(),
      messageDe: anyOk
        ? undefined
        : `BVG/VBB-API aktuell nicht erreichbar (${lastErr}) — Cache-Fallback aktiv.`,
      messageEn: anyOk
        ? undefined
        : `BVG/VBB API currently unreachable (${lastErr}) — using cached fallback.`,
    },
  };
}

// ── Cache Persistence (`data/transit-cache.json`) ────────────────────────────

export async function loadTransitCache(): Promise<TransitFeedSnapshot> {
  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const raw = await fs.readFile(TRANSIT_CACHE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<TransitFeedSnapshot>;
    return {
      updatedAt: parsed.updatedAt || new Date().toISOString(),
      alerts: Array.isArray(parsed.alerts) ? parsed.alerts : [],
      departures: Array.isArray(parsed.departures) ? parsed.departures : [],
      channelStatuses: Array.isArray(parsed.channelStatuses) ? parsed.channelStatuses : [],
      stats: parsed.stats ?? {
        totalScanned: 0,
        relevantCount: Array.isArray(parsed.alerts) ? parsed.alerts.length : 0,
        filteredOutCount: 0,
        activeChannels: 0,
      },
    };
  } catch {
    return {
      updatedAt: new Date().toISOString(),
      alerts: [],
      departures: [],
      channelStatuses: [],
      stats: { totalScanned: 0, relevantCount: 0, filteredOutCount: 0, activeChannels: 0 },
    };
  }
}

export async function saveTransitCache(snapshot: TransitFeedSnapshot): Promise<TransitFeedSnapshot> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(TRANSIT_CACHE_FILE, JSON.stringify(snapshot, null, 2), 'utf8');
  return snapshot;
}

export async function syncTransitSocialFeeds(
  settings?: TransitSocialSettings
): Promise<TransitFeedSnapshot> {
  const previousCache = await loadTransitCache();
  if (!settings || !settings.enabled) {
    return {
      updatedAt: new Date().toISOString(),
      alerts: [],
      departures: [],
      channelStatuses: [],
      stats: { totalScanned: 0, relevantCount: 0, filteredOutCount: 0, activeChannels: 0 },
    };
  }

  const activeChannels = settings.channels.filter((c) => c.enabled && c.handle.trim());
  const maxAgeMs = Math.max(1, settings.filter.maxAgeHours || 72) * 3600 * 1000;
  const nowMs = Date.now();

  const allAlerts: TransitAlert[] = [];
  let allDepartures: TransitDeparture[] = [];
  const channelStatuses: TransitChannelStatus[] = [];
  let totalScanned = 0;
  let totalFilteredOut = 0;

  // 1. Official BVG / VBB REST API (live departures + official warnings/disruptions)
  const bvgEnabled = settings.bvgApi?.enabled !== false;
  if (bvgEnabled) {
    const bvgRes = await fetchBvgApiData(settings);
    if (bvgRes.ok) {
      allDepartures = bvgRes.departures;
      allAlerts.push(...bvgRes.alerts);
      totalScanned += bvgRes.departures.length;
      channelStatuses.push(bvgRes.status);
    } else {
      const cachedBvgAlerts = previousCache.alerts
        .filter((a) => a.platform === 'bvg_api')
        .map((a) => ({ ...a, fromCache: true }));
      allAlerts.push(...cachedBvgAlerts);
      allDepartures = previousCache.departures ?? [];
      channelStatuses.push({
        ...bvgRes.status,
        status: cachedBvgAlerts.length > 0 || allDepartures.length > 0 ? 'cached' : bvgRes.status.status,
        relevantCount: cachedBvgAlerts.length,
      });
    }
  }

  // 2. Configured Social Channels (Bluesky, Mastodon, X/Twitter & Instagram — strict ÖPNV filter)
  await Promise.all(
    activeChannels.map(async (channel) => {
      const outcome =
        channel.platform === 'bluesky'
          ? await fetchBlueskyChannel(channel)
          : channel.platform === 'mastodon'
            ? await fetchMastodonChannel(channel)
            : channel.platform === 'x'
              ? await fetchXChannel(channel, settings)
              : await fetchInstagramChannel(channel, settings);

      if (outcome.status === 'ok') {
        let relevantCount = 0;
        let filteredOutCount = 0;
        for (const post of outcome.posts) {
          totalScanned += 1;
          const postMs = Date.parse(post.publishedAt);
          if (!Number.isNaN(postMs) && nowMs - postMs > maxAgeMs) {
            filteredOutCount += 1;
            totalFilteredOut += 1;
            continue;
          }
          const evalRes = evaluateTransitPost(
            post.text,
            settings.filter,
            `${channel.label} ${channel.operator ?? ''}`
          );
          if (!evalRes.relevant) {
            filteredOutCount += 1;
            totalFilteredOut += 1;
            continue;
          }
          relevantCount += 1;
          const clean = cleanPostText(post.text);
          allAlerts.push({
            id: `${channel.id}-${post.id}`,
            channelId: channel.id,
            channelLabel: channel.label,
            handle: channel.handle.replace(/^@/, ''),
            platform: channel.platform,
            publishedAt: post.publishedAt,
            summary: clean.length > 260 ? `${clean.slice(0, 257)}…` : clean,
            url: post.url,
            lines: evalRes.lines,
            modes: evalRes.modes,
            severity: evalRes.severity,
            relevanceScore: evalRes.relevanceScore,
            matchedKeywords: evalRes.matchedKeywords,
            fromCache: false,
          });
        }
        channelStatuses.push({
          channelId: channel.id,
          channelLabel: channel.label,
          handle: channel.handle.replace(/^@/, ''),
          platform: channel.platform,
          status: 'ok',
          fetchedCount: outcome.posts.length,
          relevantCount,
          filteredOutCount,
          lastUpdated: new Date().toISOString(),
        });
      } else {
        const cachedForChannel = previousCache.alerts
          .filter((a) => a.channelId === channel.id)
          .map((a) => ({ ...a, fromCache: true }));
        allAlerts.push(...cachedForChannel);

        channelStatuses.push({
          channelId: channel.id,
          channelLabel: channel.label,
          handle: channel.handle.replace(/^@/, ''),
          platform: channel.platform,
          status: cachedForChannel.length > 0 ? 'cached' : outcome.status,
          fetchedCount: 0,
          relevantCount: cachedForChannel.length,
          filteredOutCount: 0,
          lastUpdated: previousCache.updatedAt,
          messageDe: outcome.messageDe,
          messageEn: outcome.messageEn,
        });
      }
    })
  );

  // Deduplicate & sort newest first
  const dedup = new Map<string, TransitAlert>();
  for (const alert of allAlerts) {
    if (!dedup.has(alert.id)) dedup.set(alert.id, alert);
  }
  const sortedAlerts = Array.from(dedup.values()).sort(
    (a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)
  );

  const nextSnapshot: TransitFeedSnapshot = {
    updatedAt: new Date().toISOString(),
    alerts: sortedAlerts,
    departures: allDepartures,
    channelStatuses,
    stats: {
      totalScanned,
      relevantCount: sortedAlerts.length,
      filteredOutCount: totalFilteredOut,
      activeChannels: activeChannels.length + (bvgEnabled ? 1 : 0),
    },
  };

  return saveTransitCache(nextSnapshot);
}
