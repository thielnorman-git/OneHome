import type {
  BringSettings,
  ChefkochRecipe,
  InventoryItem,
  ShoppingCategory,
  ShoppingItem,
} from '../shared/types.js';
import { logEvent } from './logger.js';
import { parseRecipeIngredientLine } from './inventoryStore.js';

const USER_AGENT = 'OneHome-FamilyHub/2.0 (+https://localhost)';

function extractChefkochId(input: string): string | null {
  const trimmed = input.trim();
  if (/^\d{5,}$/.test(trimmed)) return trimmed;
  const match = trimmed.match(/chefkoch\.de\/rezepte\/(\d+)/i);
  return match ? match[1] : null;
}

function formatChefkochIngredient(ing: { amount?: number | null; unit?: string | null; name?: string | null }): string {
  const parts: string[] = [];
  if (typeof ing.amount === 'number' && ing.amount > 0) {
    parts.push(Number.isInteger(ing.amount) ? String(ing.amount) : ing.amount.toFixed(1).replace(/\.0$/, ''));
  }
  if (ing.unit?.trim()) parts.push(ing.unit.trim());
  if (ing.name?.trim()) parts.push(ing.name.trim());
  return parts.join(' ').trim();
}

export const DEFAULT_CHEFKOCH_SEARCH_LIMIT = 24;
export const MAX_CHEFKOCH_SEARCH_LIMIT = 48;

export async function searchChefkochRecipes(
  query: string,
  options?: { limit?: number; offset?: number }
): Promise<{
  ok: boolean;
  recipes: ChefkochRecipe[];
  totalCount?: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  error?: string;
}> {
  const q = query.trim();
  const limit = Math.max(
    1,
    Math.min(
      MAX_CHEFKOCH_SEARCH_LIMIT,
      Math.floor(Number(options?.limit) || DEFAULT_CHEFKOCH_SEARCH_LIMIT)
    )
  );
  const offset = Math.max(0, Math.floor(Number(options?.offset) || 0));
  if (!q) return { ok: true, recipes: [], totalCount: 0, limit, offset, hasMore: false };

  try {
    const url = `https://api.chefkoch.de/v2/search-gateway/recipes?query=${encodeURIComponent(q)}&limit=${limit}&offset=${offset}`;
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      return {
        ok: false,
        recipes: [],
        limit,
        offset,
        hasMore: false,
        error: `Chefkoch search returned HTTP ${res.status}`,
      };
    }

    const data = (await res.json()) as {
      count?: number;
      results?: Array<{
        recipe?: {
          id?: string;
          title?: string;
          subtitle?: string;
          siteUrl?: string;
          previewImageUrlTemplate?: string;
          servings?: number;
          preparationTime?: number;
          rating?: { rating?: number };
        };
      }>;
    };

    const recipes: ChefkochRecipe[] = [];
    for (const item of data.results ?? []) {
      const r = item.recipe;
      if (!r?.id || !r.title) continue;
      const imageUrl = r.previewImageUrlTemplate
        ? r.previewImageUrlTemplate.replace('<format>', 'crop-360x240')
        : undefined;
      recipes.push({
        id: String(r.id),
        title: r.title,
        subtitle: r.subtitle || undefined,
        url: r.siteUrl || `https://www.chefkoch.de/rezepte/${r.id}/`,
        imageUrl,
        servings: typeof r.servings === 'number' ? `${r.servings}` : undefined,
        prepTime: typeof r.preparationTime === 'number' ? `${r.preparationTime} min` : undefined,
        rating: typeof r.rating?.rating === 'number' ? Number(r.rating.rating.toFixed(1)) : undefined,
        ingredients: [],
      });
    }

    const totalCount = typeof data.count === 'number' ? data.count : undefined;
    const hasMore =
      typeof totalCount === 'number'
        ? offset + recipes.length < totalCount
        : recipes.length >= limit;

    return { ok: true, recipes, totalCount, limit, offset, hasMore };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Chefkoch search failed';
    logEvent('warn', 'chefkoch', 'Search failed', msg);
    return { ok: false, recipes: [], limit, offset, hasMore: false, error: msg };
  }
}

export async function importChefkochRecipe(
  urlOrId: string
): Promise<{ ok: boolean; recipe?: ChefkochRecipe; error?: string }> {
  const trimmed = urlOrId.trim();
  if (!trimmed) {
    return { ok: false, error: 'Please provide a Chefkoch recipe URL or ID.' };
  }

  const recipeId = extractChefkochId(trimmed);

  // 1) Try Chefkoch JSON API directly when we have a numeric ID
  if (recipeId) {
    try {
      const apiRes = await fetch(`https://api.chefkoch.de/v2/recipes/${recipeId}`, {
        headers: {
          Accept: 'application/json',
          'User-Agent': USER_AGENT,
        },
        signal: AbortSignal.timeout(8000),
      });
      if (apiRes.ok) {
        const r = (await apiRes.json()) as {
          id?: string;
          title?: string;
          subtitle?: string;
          siteUrl?: string;
          previewImageUrlTemplate?: string;
          servings?: number;
          preparationTime?: number;
          instructions?: string;
          rating?: { rating?: number };
          ingredientGroups?: Array<{
            ingredients?: Array<{ amount?: number | null; unit?: string | null; name?: string | null }>;
          }>;
        };

        const ingredients: string[] = [];
        for (const group of r.ingredientGroups ?? []) {
          for (const ing of group.ingredients ?? []) {
            const formatted = formatChefkochIngredient(ing);
            if (formatted) ingredients.push(formatted);
          }
        }

        if (r.title) {
          return {
            ok: true,
            recipe: {
              id: String(r.id ?? recipeId),
              title: r.title,
              subtitle: r.subtitle || undefined,
              url: r.siteUrl || `https://www.chefkoch.de/rezepte/${recipeId}/`,
              imageUrl: r.previewImageUrlTemplate
                ? r.previewImageUrlTemplate.replace('<format>', 'crop-360x240')
                : undefined,
              servings: typeof r.servings === 'number' ? `${r.servings}` : undefined,
              prepTime: typeof r.preparationTime === 'number' ? `${r.preparationTime} min` : undefined,
              rating: typeof r.rating?.rating === 'number' ? Number(r.rating.rating.toFixed(1)) : undefined,
              ingredients,
              instructions: typeof r.instructions === 'string' ? r.instructions.trim() : undefined,
            },
          };
        }
      }
    } catch {
      // Fall through to HTML JSON-LD parser
    }
  }

  // 2) Fallback: fetch recipe URL and parse schema.org Recipe JSON-LD
  if (!/^https?:\/\//i.test(trimmed)) {
    return { ok: false, error: 'Could not load recipe from Chefkoch ID. Try pasting the full recipe URL.' };
  }

  try {
    const htmlRes = await fetch(trimmed, {
      headers: {
        Accept: 'text/html,application/xhtml+xml',
        'User-Agent': USER_AGENT,
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!htmlRes.ok) {
      return { ok: false, error: `Recipe page returned HTTP ${htmlRes.status}` };
    }
    const html = await htmlRes.text();
    const scripts = Array.from(
      html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)
    );

    for (const match of scripts) {
      try {
        const parsed = JSON.parse(match[1].trim()) as Record<string, unknown> | Array<Record<string, unknown>>;
        const candidates = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed['@graph'])
            ? (parsed['@graph'] as Array<Record<string, unknown>>)
            : [parsed];
        for (const node of candidates) {
          const typeVal = node['@type'];
          const isRecipe =
            typeVal === 'Recipe' || (Array.isArray(typeVal) && typeVal.includes('Recipe'));
          if (!isRecipe) continue;

          const title = typeof node.name === 'string' ? node.name.trim() : '';
          const rawIngs = Array.isArray(node.recipeIngredient) ? node.recipeIngredient : [];
          const ingredients = rawIngs
            .map((x) => (typeof x === 'string' ? x.replace(/\s+/g, ' ').trim() : ''))
            .filter(Boolean);
          const image =
            typeof node.image === 'string'
              ? node.image
              : Array.isArray(node.image) && typeof node.image[0] === 'string'
                ? node.image[0]
                : undefined;

          let instructions: string | undefined;
          const rawInst = node.recipeInstructions;
          if (typeof rawInst === 'string') {
            instructions = rawInst.trim();
          } else if (Array.isArray(rawInst)) {
            instructions = rawInst
              .map((step) => {
                if (typeof step === 'string') return step.trim();
                if (step && typeof step === 'object' && typeof (step as { text?: unknown }).text === 'string') {
                  return String((step as { text: string }).text).trim();
                }
                return '';
              })
              .filter(Boolean)
              .join('\n\n');
          }

          if (title) {
            return {
              ok: true,
              recipe: {
                id: recipeId ?? `ck-${Date.now()}`,
                title,
                url: trimmed,
                imageUrl: image,
                servings: node.recipeYield ? String(node.recipeYield) : undefined,
                ingredients,
                structuredIngredients: ingredients.map((raw) => {
                  const p = parseRecipeIngredientLine(raw);
                  return {
                    raw,
                    name: p.name,
                    normalizedKey: p.normalizedKey,
                    amount: p.quantity,
                    unit: p.unit,
                  };
                }),
                instructions,
              },
            };
          }
        }
      } catch {
        // Ignore malformed JSON-LD block
      }
    }

    return { ok: false, error: 'No structured Recipe metadata found on that page.' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to fetch Chefkoch recipe';
    logEvent('warn', 'chefkoch', 'Import failed', msg);
    return { ok: false, error: msg };
  }
}

// ── Bring! Shopping List API ─────────────────────────────────────────────────

// `ONEHOME_BRING_API_BASE` is an operator/test-only override (e.g. a local mock in isolated tests).
// It is read from the process environment only and can never be set via the HTTP API.
const BRING_API_BASE = (process.env.ONEHOME_BRING_API_BASE?.trim() || 'https://api.getbring.com/rest/v2').replace(
  /\/+$/,
  ''
);
const BRING_HEADERS: Record<string, string> = {
  'X-BRING-API-KEY': 'cof4Nc6D8saplXjE3h3HXqHH8m7VU2i1Gs0g85Sp',
  'X-BRING-CLIENT': 'webApp',
  'X-BRING-CLIENT-SOURCE': 'webApp',
  'X-BRING-COUNTRY': 'DE',
  'User-Agent': USER_AGENT,
};

interface BringAuthResponse {
  uuid: string;
  access_token: string;
  refresh_token?: string;
  bringListUUID?: string;
  email?: string;
  name?: string;
}

export interface BringCredentialsInput {
  email?: string;
  password?: string;
  accessToken?: string;
  refreshToken?: string;
  userUuid?: string;
}

/** Decode JWT payload (without signature check) to extract user UUID ("sub") if omitted. */
function extractUuidFromBringJwt(token?: string): string | undefined {
  if (!token) return undefined;
  const parts = token.trim().replace(/^Bearer\s+/i, '').split('.');
  if (parts.length < 2) return undefined;
  try {
    const json = Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const payload = JSON.parse(json) as { sub?: string; uuid?: string; userUuid?: string };
    return payload.sub || payload.uuid || payload.userUuid || undefined;
  } catch {
    return undefined;
  }
}

async function authenticateBringWithPassword(
  email: string,
  password: string
): Promise<{ ok: boolean; auth?: BringAuthResponse; error?: string }> {
  if (!email.trim() || !password.trim()) {
    return { ok: false, error: 'Bring! email and password are required.' };
  }

  try {
    const body = new URLSearchParams({
      email: email.trim(),
      password,
    });

    const res = await fetch(`${BRING_API_BASE}/bringauth`, {
      method: 'POST',
      headers: {
        ...BRING_HEADERS,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      return {
        ok: false,
        error:
          res.status === 401
            ? 'Bring! hat E-Mail oder Passwort abgelehnt (HTTP 401). Hinweis: Bei Google / Apple / Facebook einmalig unter „Passwort vergessen / ändern“ ein eigenes Bring!-Passwort festlegen oder Web-Session-JSON importieren.'
            : `Bring! Login fehlgeschlagen (HTTP ${res.status}).`,
      };
    }

    const auth = (await res.json()) as BringAuthResponse;
    if (!auth.uuid || !auth.access_token) {
      return { ok: false, error: 'Bring! returned an incomplete auth response.' };
    }
    return { ok: true, auth };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Bring! authentication error' };
  }
}

async function refreshBringAccessToken(
  refreshToken: string,
  fallbackUuid?: string
): Promise<{ ok: boolean; auth?: BringAuthResponse; error?: string }> {
  try {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken.trim(),
    });
    const res = await fetch(`${BRING_API_BASE}/bringauth/token`, {
      method: 'POST',
      headers: {
        ...BRING_HEADERS,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: body.toString(),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      return { ok: false, error: `Bring! token refresh failed (HTTP ${res.status}).` };
    }
    const json = (await res.json()) as Partial<BringAuthResponse>;
    const accessToken = json.access_token;
    const uuid = json.uuid || fallbackUuid || extractUuidFromBringJwt(accessToken);
    if (!accessToken || !uuid) {
      return { ok: false, error: 'Bring! token refresh returned incomplete data.' };
    }
    return {
      ok: true,
      auth: {
        uuid,
        access_token: accessToken,
        refresh_token: json.refresh_token || refreshToken,
        bringListUUID: json.bringListUUID,
      },
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Bring! token refresh failed' };
  }
}

async function resolveBringAuth(
  creds: BringCredentialsInput
): Promise<{ ok: boolean; auth?: BringAuthResponse; refreshed?: boolean; error?: string }> {
  const cleanAccess = creds.accessToken?.trim().replace(/^Bearer\s+/i, '');
  const cleanRefresh = creds.refreshToken?.trim();
  const cleanUuid = creds.userUuid?.trim() || extractUuidFromBringJwt(cleanAccess);

  if (cleanAccess && cleanUuid) {
    return {
      ok: true,
      auth: {
        uuid: cleanUuid,
        access_token: cleanAccess,
        refresh_token: cleanRefresh,
      },
    };
  }

  if (cleanRefresh) {
    const refreshed = await refreshBringAccessToken(cleanRefresh, cleanUuid);
    if (refreshed.ok && refreshed.auth) {
      return { ok: true, auth: refreshed.auth, refreshed: true };
    }
  }

  if (creds.email?.trim() && creds.password?.trim()) {
    return authenticateBringWithPassword(creds.email, creds.password);
  }

  return {
    ok: false,
    error: 'Bring! Zugangsdaten oder Session-Token fehlen. Bitte zuerst mit Bring! verbinden.',
  };
}

async function bringFetchWithAutoRefresh(
  creds: BringCredentialsInput,
  buildRequest: (auth: BringAuthResponse) => { url: string; init: RequestInit }
): Promise<{
  ok: boolean;
  res?: Response;
  auth?: BringAuthResponse;
  error?: string;
}> {
  const initial = await resolveBringAuth(creds);
  if (!initial.ok || !initial.auth) {
    return { ok: false, error: initial.error };
  }

  let auth = initial.auth;
  const req1 = buildRequest(auth);
  let res = await fetch(req1.url, { ...req1.init, signal: AbortSignal.timeout(8000) });

  if (res.status === 401) {
    // Try refresh token first (including imported session refresh_token), then password fallback
    const refreshTok = auth.refresh_token?.trim() || creds.refreshToken?.trim();
    if (refreshTok) {
      const ref = await refreshBringAccessToken(refreshTok, auth.uuid);
      if (ref.ok && ref.auth) {
        auth = ref.auth;
        const req2 = buildRequest(auth);
        res = await fetch(req2.url, { ...req2.init, signal: AbortSignal.timeout(8000) });
      }
    }
    if (res.status === 401 && creds.email?.trim() && creds.password?.trim()) {
      const relogin = await authenticateBringWithPassword(creds.email, creds.password);
      if (relogin.ok && relogin.auth) {
        auth = relogin.auth;
        const req2 = buildRequest(auth);
        res = await fetch(req2.url, { ...req2.init, signal: AbortSignal.timeout(8000) });
      }
    }
  }

  return { ok: true, res, auth };
}

export async function listBringLists(
  input: BringCredentialsInput | string,
  legacyPassword?: string
): Promise<{
  ok: boolean;
  lists: Array<{ listUuid: string; name: string }>;
  auth?: BringAuthResponse;
  error?: string;
}> {
  const creds: BringCredentialsInput =
    typeof input === 'string' ? { email: input, password: legacyPassword ?? '' } : input;

  try {
    const req = await bringFetchWithAutoRefresh(creds, (auth) => ({
      url: `${BRING_API_BASE}/bringusers/${encodeURIComponent(auth.uuid)}/lists`,
      init: {
        headers: {
          ...BRING_HEADERS,
          Authorization: `Bearer ${auth.access_token}`,
          'X-BRING-USER-UUID': auth.uuid,
        },
      },
    }));

    if (!req.ok || !req.res || !req.auth) {
      return { ok: false, lists: [], error: req.error || 'Bring! authentication failed' };
    }
    if (!req.res.ok) {
      return {
        ok: false,
        lists: [],
        // Return (possibly refreshed) auth so callers can persist rotated tokens even on failure
        auth: req.auth,
        error:
          req.res.status === 401
            ? 'Bring! Session abgelaufen oder ungültig (HTTP 401). Bitte neu anmelden.'
            : `Bring! Listen konnten nicht geladen werden (HTTP ${req.res.status}).`,
      };
    }
    const data = (await req.res.json()) as { lists?: Array<{ listUuid: string; name: string }> };
    return { ok: true, lists: data.lists ?? [], auth: req.auth };
  } catch (err) {
    return { ok: false, lists: [], error: err instanceof Error ? err.message : 'Failed to load Bring! lists' };
  }
}

export async function fetchBringListItems(
  cfg: BringSettings
): Promise<{
  ok: boolean;
  purchase: Array<{ name: string; specification: string }>;
  recently: Array<{ name: string; specification: string }>;
  listUuid?: string;
  auth?: BringAuthResponse;
  error?: string;
}> {
  try {
    const loginCheck = await resolveBringAuth(cfg);
    if (!loginCheck.ok || !loginCheck.auth) {
      return { ok: false, purchase: [], recently: [], error: loginCheck.error };
    }
    // Track the newest auth (refresh tokens may rotate) so it can be persisted even on failure
    let latestAuth: BringAuthResponse = loginCheck.auth;
    let targetListUuid = cfg.listUuid?.trim() || loginCheck.auth.bringListUUID;
    if (!targetListUuid) {
      const listsRes = await listBringLists(cfg);
      if (listsRes.auth) latestAuth = listsRes.auth;
      targetListUuid = listsRes.lists[0]?.listUuid;
    }
    if (!targetListUuid) {
      return {
        ok: false,
        purchase: [],
        recently: [],
        auth: latestAuth,
        error: 'Keine Bring!-Einkaufsliste ausgewählt.',
      };
    }

    const authedCfg: BringCredentialsInput = {
      ...cfg,
      accessToken: latestAuth.access_token,
      refreshToken: latestAuth.refresh_token || cfg.refreshToken,
      userUuid: latestAuth.uuid,
    };
    const req = await bringFetchWithAutoRefresh(authedCfg, (auth) => ({
      url: `${BRING_API_BASE}/bringlists/${encodeURIComponent(targetListUuid!)}`,
      init: {
        headers: {
          ...BRING_HEADERS,
          Authorization: `Bearer ${auth.access_token}`,
          'X-BRING-USER-UUID': auth.uuid,
        },
      },
    }));

    if (!req.ok || !req.res || !req.auth) {
      return {
        ok: false,
        purchase: [],
        recently: [],
        auth: latestAuth,
        error: req.error || 'Bring! Abruf fehlgeschlagen.',
      };
    }
    if (!req.res.ok) {
      return {
        ok: false,
        purchase: [],
        recently: [],
        auth: req.auth,
        error:
          req.res.status === 401
            ? 'Bring! Session abgelaufen oder ungültig (HTTP 401). Bitte im Admin-Bereich neu verbinden.'
            : `Bring! Liste konnte nicht abgerufen werden (HTTP ${req.res.status}).`,
      };
    }

    const data = (await req.res.json()) as {
      purchase?: Array<{ name?: string; specification?: string }>;
      recently?: Array<{ name?: string; specification?: string }>;
    };
    const normalize = (arr?: Array<{ name?: string; specification?: string }>) =>
      (arr ?? [])
        .map((x) => ({
          name: (x.name ?? '').trim(),
          specification: (x.specification ?? '').trim(),
        }))
        .filter((x) => Boolean(x.name));

    return {
      ok: true,
      purchase: normalize(data.purchase),
      recently: normalize(data.recently),
      listUuid: targetListUuid,
      auth: req.auth,
    };
  } catch (err) {
    return {
      ok: false,
      purchase: [],
      recently: [],
      error: err instanceof Error ? err.message : 'Bring! Abruf fehlgeschlagen.',
    };
  }
}

export async function sendItemsToBring(
  cfg: BringSettings,
  items: Array<{ name: string; quantity?: string }>
): Promise<{
  ok: boolean;
  sentCount: number;
  listUuid?: string;
  auth?: BringAuthResponse;
  error?: string;
}> {
  if (!items.length) {
    return { ok: false, sentCount: 0, error: 'Bitte mindestens einen Artikel für Bring! auswählen.' };
  }

  const login = await resolveBringAuth(cfg);
  if (!login.ok || !login.auth) {
    logEvent('warn', 'bring', 'Auth failed during sync', login.error);
    return { ok: false, sentCount: 0, error: login.error };
  }

  let targetListUuid = cfg.listUuid?.trim() || login.auth.bringListUUID;
  if (!targetListUuid) {
    const listsRes = await listBringLists(cfg);
    targetListUuid = listsRes.lists[0]?.listUuid;
  }
  if (!targetListUuid) {
    return { ok: false, sentCount: 0, error: 'Keine Bring!-Einkaufsliste ausgewählt.' };
  }

  let sentCount = 0;
  let latestAuth = login.auth;
  try {
    for (const item of items) {
      const name = item.name.trim();
      if (!name) continue;
      const body = new URLSearchParams({
        uuid: targetListUuid,
        purchase: name,
        specification: (item.quantity ?? '').trim(),
      });
      const req = await bringFetchWithAutoRefresh(
        {
          ...cfg,
          accessToken: latestAuth.access_token,
          refreshToken: latestAuth.refresh_token ?? cfg.refreshToken,
          userUuid: latestAuth.uuid,
        },
        (auth) => ({
          url: `${BRING_API_BASE}/bringlists/${encodeURIComponent(targetListUuid!)}`,
          init: {
            method: 'PUT',
            headers: {
              ...BRING_HEADERS,
              Authorization: `Bearer ${auth.access_token}`,
              'X-BRING-USER-UUID': auth.uuid,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: body.toString(),
          },
        })
      );
      if (!req.ok || !req.res) {
        return {
          ok: false,
          sentCount,
          listUuid: targetListUuid,
          auth: latestAuth,
          error: req.error || 'Bring! sync failed',
        };
      }
      if (req.auth) latestAuth = req.auth;
      if (!req.res.ok) {
        return {
          ok: false,
          sentCount,
          listUuid: targetListUuid,
          auth: latestAuth,
          error: `Bring! hat „${name}“ abgelehnt (HTTP ${req.res.status}).`,
        };
      }
      sentCount += 1;
    }

    logEvent('info', 'bring', `Synced ${sentCount} item(s) to Bring! list`);
    return { ok: true, sentCount, listUuid: targetListUuid, auth: latestAuth };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Bring! sync failed';
    logEvent('error', 'bring', 'Sync error', msg);
    return { ok: false, sentCount, listUuid: targetListUuid, auth: latestAuth, error: msg };
  }
}

/**
 * Builds a deterministic comparison key from normalized item name + specification/quantity.
 */
export function buildBringItemKey(name: string, specification?: string): string {
  const n = name.trim().toLowerCase().replace(/\s+/g, ' ');
  const s = (specification ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  return s ? `${n}::${s}` : n;
}

function normalizeBringName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Removes items from the open Bring! shopping list: `remove` deletes them, `recently` checks them off.
 */
export async function removeItemsFromBring(
  cfg: BringSettings,
  itemNames: string[],
  operation: 'remove' | 'recently' = 'remove'
): Promise<{
  ok: boolean;
  removedCount: number;
  listUuid?: string;
  auth?: BringAuthResponse;
  error?: string;
}> {
  const uniqueNames = Array.from(new Set(itemNames.map((n) => n.trim()).filter(Boolean)));
  if (!uniqueNames.length) return { ok: true, removedCount: 0 };

  const login = await resolveBringAuth(cfg);
  if (!login.ok || !login.auth) {
    return { ok: false, removedCount: 0, error: login.error };
  }

  let targetListUuid = cfg.listUuid?.trim() || login.auth.bringListUUID;
  if (!targetListUuid) {
    const listsRes = await listBringLists(cfg);
    targetListUuid = listsRes.lists[0]?.listUuid;
  }
  if (!targetListUuid) {
    return { ok: false, removedCount: 0, error: 'Keine Bring!-Einkaufsliste ausgewählt.' };
  }

  let removedCount = 0;
  let latestAuth = login.auth;
  try {
    for (const name of uniqueNames) {
      const body = new URLSearchParams({
        uuid: targetListUuid,
        [operation]: name,
      });
      const req = await bringFetchWithAutoRefresh(
        {
          ...cfg,
          accessToken: latestAuth.access_token,
          refreshToken: latestAuth.refresh_token ?? cfg.refreshToken,
          userUuid: latestAuth.uuid,
        },
        (auth) => ({
          url: `${BRING_API_BASE}/bringlists/${encodeURIComponent(targetListUuid!)}`,
          init: {
            method: 'PUT',
            headers: {
              ...BRING_HEADERS,
              Authorization: `Bearer ${auth.access_token}`,
              'X-BRING-USER-UUID': auth.uuid,
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: body.toString(),
          },
        })
      );
      if (req.auth) latestAuth = req.auth;
      if (!req.ok || !req.res || !req.res.ok) {
        return {
          ok: false,
          removedCount,
          listUuid: targetListUuid,
          auth: latestAuth,
          error: req.error || `Bring! removeItem fehlgeschlagen (HTTP ${req.res?.status ?? 'ERR'}).`,
        };
      }
      removedCount += 1;
    }
    return { ok: true, removedCount, listUuid: targetListUuid, auth: latestAuth };
  } catch (err) {
    return {
      ok: false,
      removedCount,
      listUuid: targetListUuid,
      auth: latestAuth,
      error: err instanceof Error ? err.message : 'Bring! removeItem failed',
    };
  }
}

export function inferBringItemCategory(name: string): ShoppingCategory {
  const n = name.toLowerCase();
  if (/(apfel|banane|tomate|gurke|salat|zwiebel|kartoffel|möhre|karotte|obst|gemüse|paprika|beere|zitrone|avocado|brokkoli)/.test(n)) {
    return 'Produce';
  }
  if (/(milch|käse|butter|joghurt|quark|sahne|eier|ei\b|mozzarella|frischkäse)/.test(n)) {
    return 'Dairy';
  }
  if (/(brot|brötchen|toast|mehl|kuchen|croissant|baguette)/.test(n)) {
    return 'Bakery';
  }
  if (/(fleisch|wurst|hähnchen|huhn|rind|schwein|hack|schinken|salami|lachs|fisch|thunfisch)/.test(n)) {
    return 'Meat';
  }
  if (/(wasser|saft|cola|bier|wein|kaffee|tee|limo|sprudel|getränk)/.test(n)) {
    return 'Drinks';
  }
  if (/(tiefkühl|tk |eis|pommes|pizza)/.test(n)) {
    return 'Frozen';
  }
  if (/(seife|shampoo|papier|spülmittel|waschmittel|zahnpasta|reiniger|müllbeutel|küchenrolle|toilettenpapier)/.test(n)) {
    return 'Household';
  }
  if (/(nudel|pasta|reis|öl|zucker|salz|gewürz|soße|sauce|dose|konserve|müsli|hafer|marmelade|honig|nutella)/.test(n)) {
    return 'Pantry';
  }
  return 'Other';
}

/**
 * Flag-based 4-step Bring! reconciliation (compares EXCLUSIVELY against Bring!'s open `purchase` list — NEVER `recently`):
 * Aborts without any local deletion on API error.
 *
 *   1. New in Bring! (`purchase`) -> create in OneHome (`syncedWithBring: true`, `createdByName: 'Bring!'`); mark existing matches `syncedWithBring: true`.
 *   2. Checked off in Bring! -> local items with `syncedWithBring === true` missing from `purchase` are deleted from shoppingList & booked into inventory.
 *   3. New in OneHome (`syncedWithBring === false`) -> push to Bring! (`saveItem`) & mark `syncedWithBring: true`.
 *   4. Checked off in OneHome (`checked === true`) -> remove from Bring! (`removeItem`), delete from shoppingList & book into inventory.
 */
export async function reconcileBringWithShoppingList(
  cfg: BringSettings,
  localList: ShoppingItem[],
  currentInventory: InventoryItem[] = []
): Promise<{
  ok: boolean;
  nextList: ShoppingItem[];
  nextInventory: InventoryItem[];
  changed: boolean;
  removedCount: number;
  pulledCount: number;
  pushedCount: number;
  bookedCount: number;
  listUuid?: string;
  auth?: BringAuthResponse;
  error?: string;
}> {
  // Fetch ONLY open Bring! `purchase` items; abort immediately without deleting anything on API error
  const pullRes = await fetchBringListItems(cfg);
  if (!pullRes.ok) {
    return {
      ok: false,
      nextList: localList,
      nextInventory: currentInventory,
      changed: false,
      removedCount: 0,
      pulledCount: 0,
      pushedCount: 0,
      bookedCount: 0,
      // Propagate refreshed auth so rotated tokens are persisted even though the pull failed
      auth: pullRes.auth,
      error: pullRes.error,
    };
  }

  let latestAuth = pullRes.auth;
  const effectiveCfg: BringSettings = {
    ...cfg,
    listUuid: pullRes.listUuid || cfg.listUuid,
    ...(latestAuth
      ? {
          accessToken: latestAuth.access_token,
          refreshToken: latestAuth.refresh_token || cfg.refreshToken,
          userUuid: latestAuth.uuid,
        }
      : {}),
  };

  // Index ONLY Bring!'s open `purchase` list (never `recently`)
  const purchaseByKey = new Map<string, { name: string; specification: string }>();
  const purchaseByName = new Map<string, { name: string; specification: string }>();
  for (const item of pullRes.purchase) {
    const key = buildBringItemKey(item.name, item.specification);
    const nName = normalizeBringName(item.name);
    purchaseByKey.set(key, item);
    if (!purchaseByName.has(nName)) purchaseByName.set(nName, item);
  }

  const matchedBringNames = new Set<string>();
  const toRemoveFromBring: string[] = [];
  const toPushToBring: Array<{ indexInNext: number; name: string; quantity?: string }> = [];
  const nextList: ShoppingItem[] = [];
  const nextInventory: InventoryItem[] = [...currentInventory];
  const nowIso = new Date().toISOString();

  let removedCount = 0;
  let pushedCount = 0;
  let pulledCount = 0;
  let bookedCount = 0;
  let changed = false;

  const bookIntoInventory = (item: ShoppingItem, source: 'bring' | 'onehome') => {
    nextInventory.unshift({
      id: `inv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: item.name.trim(),
      quantity: item.quantity,
      category: item.category || inferBringItemCategory(item.name),
      purchasedAt: nowIso,
      source,
      purchasedByName: source === 'bring' ? 'Bring!' : item.createdByName,
    });
    bookedCount += 1;
  };

  for (const rawItem of localList) {
    const name = rawItem.name.trim();
    if (!name) continue;
    const isSynced = Boolean(rawItem.syncedWithBring ?? rawItem.bringSynced);
    const itemKey = rawItem.bringItemKey || buildBringItemKey(name, rawItem.quantity);
    const nName = normalizeBringName(name);
    const onBring = purchaseByKey.get(itemKey) ?? purchaseByName.get(nName);

    // Step 4: Checked off in OneHome -> removeItem from Bring!, delete from shoppingList & book into inventory
    if (rawItem.checked) {
      if (onBring) {
        toRemoveFromBring.push(onBring.name);
        matchedBringNames.add(normalizeBringName(onBring.name));
      } else if (isSynced) {
        toRemoveFromBring.push(name);
      }
      bookIntoInventory(rawItem, 'onehome');
      removedCount += 1;
      changed = true;
      continue;
    }

    // Step 1b: Existing open match on both sides -> ensure syncedWithBring = true & bringItemKey updated
    if (onBring) {
      const nextKey = buildBringItemKey(onBring.name, rawItem.quantity || onBring.specification);
      const updatedItem: ShoppingItem = {
        ...rawItem,
        quantity: rawItem.quantity || onBring.specification || undefined,
        syncedWithBring: true,
        bringItemKey: nextKey,
      };
      delete updatedItem.bringSynced;
      if (
        !rawItem.syncedWithBring ||
        rawItem.bringItemKey !== nextKey ||
        updatedItem.quantity !== rawItem.quantity
      ) {
        changed = true;
      }
      nextList.push(updatedItem);
      matchedBringNames.add(normalizeBringName(onBring.name));
      continue;
    }

    // Step 2: syncedWithBring === true AND missing from Bring! `purchase` -> purchased in Bring! -> delete & book into inventory
    if (isSynced) {
      bookIntoInventory(rawItem, 'bring');
      removedCount += 1;
      changed = true;
      continue;
    }

    // Step 3: New in OneHome (syncedWithBring === false) -> queue saveItem to Bring!
    const idx = nextList.length;
    nextList.push({
      ...rawItem,
      syncedWithBring: false,
      bringItemKey: itemKey,
    });
    toPushToBring.push({ indexInNext: idx, name, quantity: rawItem.quantity });
  }

  // Execute Step 4 removals in Bring! (abort without committing deletions if API fails!)
  if (toRemoveFromBring.length > 0) {
    const remRes = await removeItemsFromBring(effectiveCfg, toRemoveFromBring);
    if (remRes.auth) latestAuth = remRes.auth;
    if (!remRes.ok) {
      return {
        ok: false,
        nextList: localList,
        nextInventory: currentInventory,
        changed: false,
        removedCount: 0,
        pulledCount: 0,
        pushedCount: 0,
        bookedCount: 0,
        listUuid: effectiveCfg.listUuid,
        auth: latestAuth,
        error: remRes.error || 'Bring! removeItem fehlgeschlagen – Abbruch ohne Löschung.',
      };
    }
  }

  // Execute Step 3 saves in Bring! (only flip syncedWithBring = true on API success)
  if (toPushToBring.length > 0) {
    const pushRes = await sendItemsToBring(
      {
        ...effectiveCfg,
        ...(latestAuth
          ? {
              accessToken: latestAuth.access_token,
              refreshToken: latestAuth.refresh_token || effectiveCfg.refreshToken,
              userUuid: latestAuth.uuid,
            }
          : {}),
      },
      toPushToBring.map((x) => ({ name: x.name, quantity: x.quantity }))
    );
    if (pushRes.auth) latestAuth = pushRes.auth;
    if (!pushRes.ok) {
      return {
        ok: false,
        nextList: localList,
        nextInventory: currentInventory,
        changed: false,
        removedCount: 0,
        pulledCount: 0,
        pushedCount: 0,
        bookedCount: 0,
        listUuid: effectiveCfg.listUuid,
        auth: latestAuth,
        error: pushRes.error || 'Bring! saveItem fehlgeschlagen – Abbruch ohne Löschung.',
      };
    }
    for (const entry of toPushToBring) {
      nextList[entry.indexInNext] = {
        ...nextList[entry.indexInNext],
        syncedWithBring: true,
        bringItemKey: buildBringItemKey(entry.name, entry.quantity),
      };
    }
    pushedCount = pushRes.sentCount;
    changed = true;
  }

  // Step 1a: New open items in Bring! (`purchase`) without match in OneHome -> add with syncedWithBring: true, createdByName: 'Bring!'
  let pullIdx = 0;
  for (const bItem of pullRes.purchase) {
    const nName = normalizeBringName(bItem.name);
    if (matchedBringNames.has(nName)) continue;
    nextList.push({
      id: `bring-${Date.now()}-${pullIdx++}`,
      name: bItem.name,
      quantity: bItem.specification || undefined,
      category: inferBringItemCategory(bItem.name),
      checked: false,
      addedAt: nowIso,
      syncedWithBring: true,
      bringItemKey: buildBringItemKey(bItem.name, bItem.specification),
      createdByName: 'Bring!',
    });
    matchedBringNames.add(nName);
    pulledCount += 1;
    changed = true;
  }

  // Keep inventory bounded to most recent 200 entries
  const trimmedInventory = nextInventory.slice(0, 200);

  return {
    ok: true,
    nextList,
    nextInventory: trimmedInventory,
    changed,
    removedCount,
    pulledCount,
    pushedCount,
    bookedCount,
    listUuid: effectiveCfg.listUuid,
    auth: latestAuth,
  };
}
