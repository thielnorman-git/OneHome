import type { BringSettings, ChefkochRecipe } from '../shared/types.js';
import { logEvent } from './logger.js';

const USER_AGENT = 'NetworkPulse-SmartHomeHub/1.0 (+https://localhost)';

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

export async function searchChefkochRecipes(
  query: string
): Promise<{ ok: boolean; recipes: ChefkochRecipe[]; error?: string }> {
  const q = query.trim();
  if (!q) return { ok: true, recipes: [] };

  try {
    const url = `https://api.chefkoch.de/v2/search-gateway/recipes?query=${encodeURIComponent(q)}&limit=8&offset=0`;
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': USER_AGENT,
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      return { ok: false, recipes: [], error: `Chefkoch search returned HTTP ${res.status}` };
    }

    const data = (await res.json()) as {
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

    return { ok: true, recipes };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Chefkoch search failed';
    logEvent('warn', 'chefkoch', 'Search failed', msg);
    return { ok: false, recipes: [], error: msg };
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

const BRING_API_BASE = 'https://api.getbring.com/rest/v2';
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
  bringListUUID?: string;
  name?: string;
}

async function authenticateBring(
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
        error: res.status === 401
          ? 'Bring! rejected email or password (HTTP 401).'
          : `Bring! login failed (HTTP ${res.status}).`,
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

export async function listBringLists(
  email: string,
  password: string
): Promise<{ ok: boolean; lists: Array<{ listUuid: string; name: string }>; error?: string }> {
  const login = await authenticateBring(email, password);
  if (!login.ok || !login.auth) {
    return { ok: false, lists: [], error: login.error };
  }

  try {
    const res = await fetch(`${BRING_API_BASE}/bringusers/${encodeURIComponent(login.auth.uuid)}/lists`, {
      headers: {
        ...BRING_HEADERS,
        Authorization: `Bearer ${login.auth.access_token}`,
        'X-BRING-USER-UUID': login.auth.uuid,
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      return { ok: false, lists: [], error: `Bring! lists request failed (HTTP ${res.status}).` };
    }
    const data = (await res.json()) as { lists?: Array<{ listUuid: string; name: string }> };
    return { ok: true, lists: data.lists ?? [] };
  } catch (err) {
    return { ok: false, lists: [], error: err instanceof Error ? err.message : 'Failed to load Bring! lists' };
  }
}

export async function sendItemsToBring(
  cfg: BringSettings,
  items: Array<{ name: string; quantity?: string }>
): Promise<{ ok: boolean; sentCount: number; listUuid?: string; error?: string }> {
  if (!items.length) {
    return { ok: false, sentCount: 0, error: 'Select at least one item to send to Bring!.' };
  }
  if (!cfg.email?.trim() || !cfg.password?.trim()) {
    return { ok: false, sentCount: 0, error: 'Bring! account credentials are not configured yet (Admin Settings -> Bring!).' };
  }

  const login = await authenticateBring(cfg.email, cfg.password);
  if (!login.ok || !login.auth) {
    logEvent('warn', 'bring', 'Auth failed during sync', login.error);
    return { ok: false, sentCount: 0, error: login.error };
  }

  const targetListUuid = cfg.listUuid?.trim() || login.auth.bringListUUID;
  if (!targetListUuid) {
    return { ok: false, sentCount: 0, error: 'No Bring! shopping list UUID found.' };
  }

  let sentCount = 0;
  try {
    for (const item of items) {
      const name = item.name.trim();
      if (!name) continue;
      const body = new URLSearchParams({
        uuid: targetListUuid,
        purchase: name,
        specification: (item.quantity ?? '').trim(),
      });
      const res = await fetch(`${BRING_API_BASE}/bringlists/${encodeURIComponent(targetListUuid)}`, {
        method: 'PUT',
        headers: {
          ...BRING_HEADERS,
          Authorization: `Bearer ${login.auth.access_token}`,
          'X-BRING-USER-UUID': login.auth.uuid,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        return {
          ok: false,
          sentCount,
          listUuid: targetListUuid,
          error: `Bring! rejected "${name}" (HTTP ${res.status}).`,
        };
      }
      sentCount += 1;
    }

    logEvent('info', 'bring', `Synced ${sentCount} item(s) to Bring! list`);
    return { ok: true, sentCount, listUuid: targetListUuid };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Bring! sync failed';
    logEvent('error', 'bring', 'Sync error', msg);
    return { ok: false, sentCount, listUuid: targetListUuid, error: msg };
  }
}
