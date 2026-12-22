import { normalizeIngredientKey, parseRecipeIngredient, sanitizeCatalogProductName } from './ingredientMatching.js';
import { lookupPackSize } from './packageSizes.js';

/**
 * Normalisierung von Rezeptzutaten für Einkaufsliste und Warenbestand (nur Rezeptübernahme;
 * von Hand eingetragene Artikel wie „Salz“ laufen nicht hier durch).
 *
 * ERWEITERN: die Tabellen unten (Ignorieren, Synonyme) und `PACK_SIZES` in `packageSizes.ts` pflegen.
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

/** Salz und Pfeffer sind in jedem Haushalt da. */
const SEASONINGS = new Set([
  'salz',
  'meersalz',
  'speisesalz',
  'jodsalz',
  'kochsalz',
  'tafelsalz',
  'steinsalz',
  'pfeffer',
  'schwarzpfeffer',
]);

/** Wörter, die neben Salz/Pfeffer stehen dürfen („schwarzer Pfeffer, frisch gemahlen“). */
const SEASONING_QUALIFIERS = new Set([
  'schwarz',
  'schwarzer',
  'weiss',
  'weisser',
  'bunt',
  'bunter',
  'frisch',
  'gemahlen',
  'gemahlener',
  'grob',
  'grober',
  'fein',
  'feines',
  'aus',
  'der',
  'muehle',
  'und',
  'oder',
  'n',
  'b',
  'nach',
  'geschmack',
  'belieben',
  'bedarf',
  'etwas',
  'evtl',
  'eventuell',
  'prise',
  'prisen',
]);

/** Kurzformen und Varianten -> kanonischer Produktname. */
export const SHOPPING_SYNONYMS: Readonly<Record<string, string>> = {
  toast: 'Toastbrot',
  toastbrot: 'Toastbrot',
  sandwichtoast: 'Toastbrot',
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

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .split(/[^a-z]+/)
    .filter(Boolean);
}

/** True, wenn die Zeile nur aus Salz und/oder Pfeffer besteht. */
function isSeasoningOnly(name: string): boolean {
  const tokens = words(name);
  return tokens.some((t) => SEASONINGS.has(t)) && tokens.every((t) => SEASONINGS.has(t) || SEASONING_QUALIFIERS.has(t));
}

/** True, wenn der Schlüssel (`normalizeIngredientKey`) nie eingekauft wird. */
export function isIgnoredShoppingKey(key: string): boolean {
  return !key || SHOPPING_IGNORE_KEYS.has(key) || isWaterIngredient(key) || isSeasoningOnly(key);
}

/** True für Rezeptzeilen, die weder eingekauft noch im Vorrat geprüft werden (Wasser, Salz, Pfeffer). */
export function isIgnoredIngredientLine(line: string): boolean {
  return splitIngredientLine(line).every((part) => {
    const parsed = parseRecipeIngredient(part);
    return isSeasoningOnly(parsed.name) || isIgnoredShoppingKey(parsed.normalizedKey);
  });
}

/** „Salz, Pfeffer und Muskat“ -> drei Teile. Getrennt wird nur, wenn die Zeile mit Salz oder Pfeffer beginnt. */
export function splitIngredientLine(line: string): string[] {
  const text = String(line ?? '').trim();
  const parts = text.split(/\s*(?:,|&|\+|\/|\bund\b|\boder\b)\s*/i).filter(Boolean);
  if (parts.length < 2 || !isSeasoningOnly(parseRecipeIngredient(parts[0]).name)) return text ? [text] : [];
  return parts.filter((part) => words(part).some((t) => !SEASONING_QUALIFIERS.has(t)));
}

function capitalizeFirst(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/**
 * Macht aus einer Rezeptzeile den Produktnamen für die Einkaufsliste:
 * `"2 Scheiben Toast"` -> `"Toastbrot"`, `"1 Löffel Senf"` -> `"Senf"`, `"3 EL Olivenöl"` -> `"Olivenöl"`.
 * Liefert `null` für Nicht-Einkaufsartikel („Salzwasser“, „etwas Salz und Pfeffer“) und leere Zeilen.
 */
export function normalizeShoppingIngredient(raw: string): string | null {
  const parsed = parseRecipeIngredient(String(raw ?? ''));
  const key = parsed.normalizedKey || normalizeIngredientKey(parsed.name);
  if (isSeasoningOnly(parsed.name) || isIgnoredShoppingKey(key)) return null;
  const synonym = SHOPPING_SYNONYMS[key];
  if (synonym) return synonym;
  const name = capitalizeFirst(sanitizeCatalogProductName(parsed.name));
  return name || null;
}

/** Schlüssel zum Vergleich mit offenen Listeneinträgen („Zwiebel“ = „Zwiebeln“, aber nicht „passierte Tomaten“). */
export function shoppingDedupeKey(name: string): string {
  const key = normalizeIngredientKey(name) || name.trim().toLowerCase();
  const processed = words(name).find((t) => /^(gehackt|passiert|getrocknet|geschaelt)/.test(t));
  return processed ? `${processed.slice(0, 6)} ${key}` : key;
}

/** Was ein Rezept von einem Produkt braucht, über alle Zeilen summiert. */
export interface ShoppingNeed {
  name: string;
  key: string;
  dedupeKey: string;
  lines: string[];
  grams: number;
  millilitres: number;
  pieces: number;
  packs: number;
  /** Gebindewort aus dem Rezept („Dose“, „Becher“). */
  packWord?: string;
}

const PACK_LABELS: Array<[RegExp, string, string]> = [
  [/^dose/, 'Dose', 'Dosen'],
  [/^(glas|gläs|glaes)/, 'Glas', 'Gläser'],
  [/^flasch/, 'Flasche', 'Flaschen'],
  [/^becher/, 'Becher', 'Becher'],
  [/^beutel/, 'Beutel', 'Beutel'],
  [/^bund/, 'Bund', 'Bund'],
  [/^netz/, 'Netz', 'Netze'],
  [/^(sack|säck|saeck)/, 'Sack', 'Säcke'],
  [/^kasten/, 'Kasten', 'Kästen'],
  [/^tube/, 'Tube', 'Tuben'],
  [/^(würfel|wuerfel)/, 'Würfel', 'Würfel'],
  [/^(pack|pck|pkg|pkt|päck|paeck|tüte)/, 'Packung', 'Packungen'],
];

/** Rezeptzeilen zu Bedarf je Produkt zusammenfassen; Nicht-Einkaufsartikel entfallen. */
export function collectShoppingNeeds(lines: string[], portionFactor = 1): ShoppingNeed[] {
  const factor = Math.max(0.25, Math.min(20, Number.isFinite(portionFactor) ? portionFactor : 1));
  const needs = new Map<string, ShoppingNeed>();
  for (const line of lines.flatMap((l) => (typeof l === 'string' ? splitIngredientLine(l) : []))) {
    const name = normalizeShoppingIngredient(line);
    if (!name) continue;
    const parsed = parseRecipeIngredient(line);
    const key = normalizeIngredientKey(name);
    const dedupeKey = shoppingDedupeKey(name);
    const need =
      needs.get(dedupeKey) ??
      { name, key, dedupeKey, lines: [], grams: 0, millilitres: 0, pieces: 0, packs: 0 };
    needs.set(dedupeKey, need);
    need.lines.push(line);

    const qty = parsed.quantity === null ? 0 : parsed.quantity * factor;
    const word = parsed.unitWord ?? '';
    const isPack = PACK_LABELS.some(([re]) => re.test(word));
    if (qty <= 0) continue;
    if (isPack) {
      need.packs += qty;
      need.packWord ??= word;
    } else if (parsed.unit === 'g') need.grams += qty;
    else if (parsed.unit === 'kg') need.grams += qty * 1000;
    else if (parsed.unit === 'ml') need.millilitres += qty;
    else if (parsed.unit === 'l') need.millilitres += qty * 1000;
    // Löffel, Prise, Zehe, Scheibe, Zweig …: ein Gebinde genügt
    else if (parsed.unit === 'Stk.' && !parsed.culinaryUnit) need.pieces += qty;
  }
  return Array.from(needs.values());
}

/**
 * Menge für den Listeneintrag: nur, wenn mehr als ein Stück bzw. Gebinde zu kaufen ist
 * (`"3"`, `"2 Dosen"`), sonst nur der Artikel.
 */
export function shoppingQuantityFor(need: ShoppingNeed): string | undefined {
  const pack = lookupPackSize(need.key);
  let packs = need.packs;
  let pieces = need.pieces;
  if (pack) {
    const size = pack.base === 'kg' || pack.base === 'l' ? pack.amount * 1000 : pack.amount;
    // Gramm und Milliliter werden gleichgesetzt (Sahne, Öl): es geht nur um die Zahl der Packungen
    if (pack.loose) pieces = 0;
    if (pack.base !== 'Stk.') packs += (need.grams + need.millilitres) / size;
    else if (pieces > 0) {
      packs += pieces / size;
      pieces = 0;
    }
  }
  const packCount = Math.ceil(packs - 0.001);
  const pieceCount = Math.ceil(pieces - 0.001);
  if (Math.max(packCount, pieceCount) < 2) return undefined;
  if (pieceCount >= packCount) return String(pieceCount);
  const label = PACK_LABELS.find(([re]) => re.test(need.packWord ?? (pack?.unit ?? 'Packung').toLowerCase()));
  return `${packCount} ${label ? label[2] : 'Packungen'}`;
}

/** Einkaufseinträge ohne Vorratsabgleich (z. B. für eine fremde Bring!-Liste). */
export function shoppingItemsFromLines(lines: string[], portionFactor = 1): Array<{ name: string; quantity?: string }> {
  return collectShoppingNeeds(lines, portionFactor).map((need) => {
    const quantity = shoppingQuantityFor(need);
    return { name: need.name, ...(quantity ? { quantity } : {}) };
  });
}
