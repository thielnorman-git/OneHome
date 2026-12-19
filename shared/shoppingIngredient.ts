import { normalizeIngredientKey, parseRecipeIngredient, sanitizeCatalogProductName } from './ingredientMatching.js';

/**
 * Normalisierung von Rezeptzutaten für die Einkaufsliste.
 *
 * ERWEITERN: nur die beiden Tabellen unten pflegen.
 *  - `SHOPPING_IGNORE_KEYS`: Zutaten, die nie auf die Einkaufsliste kommen (Schlüssel = `normalizeIngredientKey`, klein, ohne Umlaute).
 *  - `SHOPPING_SYNONYMS`: Schlüssel -> Anzeigename (Kurzformen und Varianten zusammenführen).
 */

/** Zubereitungs-Zutaten, die man nicht einkauft. */
export const SHOPPING_IGNORE_KEYS: ReadonlySet<string> = new Set([
  'wasser',
  'salzwasser',
  'leitungswasser',
  'kochwasser',
  'nudelwasser',
  'eiswuerfel',
  'eis',
  'crushed eis',
]);

/** Wörter, die vor „Wasser“ stehen dürfen und es weiter zur Zubereitungs-Zutat machen („kaltes Wasser“). */
const WATER_QUALIFIERS = new Set([
  'kalt',
  'kaltes',
  'warm',
  'warmes',
  'lauwarm',
  'lauwarmes',
  'heiss',
  'heisses',
  'kochend',
  'kochendes',
  'siedend',
  'siedendes',
  'eiskalt',
  'eiskaltes',
  'salz',
  'leitung',
]);

/** Kurzformen und Varianten -> kanonischer Produktname. */
export const SHOPPING_SYNONYMS: Readonly<Record<string, string>> = {
  toast: 'Toastbrot',
  toastbrot: 'Toastbrot',
  sandwichtoast: 'Toastbrot',
  salz: 'Salz',
  meersalz: 'Salz',
  speisesalz: 'Salz',
  jodsalz: 'Salz',
  kochsalz: 'Salz',
  tafelsalz: 'Salz',
  pfeffer: 'Pfeffer',
  'schwarzer pfeffer': 'Pfeffer',
  schwarzpfeffer: 'Pfeffer',
  olivenoel: 'Olivenöl',
  'olivenoel extra vergine': 'Olivenöl',
  sonnenblumenoel: 'Sonnenblumenöl',
  gemuesebruehe: 'Gemüsebrühe',
  'bruehe gemuese': 'Gemüsebrühe',
};

function isWaterIngredient(key: string): boolean {
  const tokens = key.split(' ').filter(Boolean);
  if (!tokens.includes('wasser')) return false;
  return tokens.every((t) => t === 'wasser' || WATER_QUALIFIERS.has(t));
}

/** True, wenn der Schlüssel (`normalizeIngredientKey`) nie eingekauft wird. */
export function isIgnoredShoppingKey(key: string): boolean {
  return !key || SHOPPING_IGNORE_KEYS.has(key) || isWaterIngredient(key);
}

function capitalizeFirst(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/**
 * Macht aus einer Rezeptzeile den Produktnamen für die Einkaufsliste:
 * `"2 Scheiben Toast"` -> `"Toastbrot"`, `"1 Prise Salz"` -> `"Salz"`, `"3 EL Olivenöl"` -> `"Olivenöl"`.
 * Liefert `null` für Nicht-Einkaufsartikel („Wasser“, „Salzwasser“, „Eiswürfel“) und leere Zeilen.
 */
export function normalizeShoppingIngredient(raw: string): string | null {
  const parsed = parseRecipeIngredient(String(raw ?? ''));
  const key = parsed.normalizedKey || normalizeIngredientKey(parsed.name);
  if (isIgnoredShoppingKey(key)) return null;
  const synonym = SHOPPING_SYNONYMS[key];
  if (synonym) return synonym;
  const name = capitalizeFirst(sanitizeCatalogProductName(parsed.name));
  return name || null;
}

/** Schlüssel zum Vergleich mit offenen Listeneinträgen (ohne Groß-/Kleinschreibung). */
export function shoppingDedupeKey(name: string): string {
  return name.trim().toLowerCase();
}
