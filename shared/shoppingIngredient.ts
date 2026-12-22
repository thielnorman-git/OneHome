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
  'schwarze',
  'schwarzes',
  'weisse',
  'weisses',
  'bunte',
  'buntes',
  'frische',
  'frischer',
  'frisches',
  'gemahlenes',
  'grobe',
  'grobes',
  'feine',
  'feiner',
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
  'zum',
  'zur',
  'fuer',
  'die',
  'das',
  'den',
  'abschmecken',
  'wuerzen',
  'bestreuen',
  'kochwasser',
  'nudelwasser',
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

/** Trennstellen einer Aufzählung; „1,5“ und „1/2“ bleiben ganz. */
const LIST_SEPARATOR = /(\s*(?:(?<!\d),|,(?!\d)|&|\+|(?<!\d)\/|\/(?!\d)|\bund\b|\boder\b)\s*)/i;

/** True für Teile ohne eigenen Artikel („frisch gemahlen“, „zum Abschmecken“). */
function isQualifierOnly(part: string): boolean {
  return words(part).every((t) => SEASONING_QUALIFIERS.has(t));
}

/**
 * Trennt Salz und Pfeffer von den übrigen Zutaten einer Zeile. Beginnt die Zeile damit („Salz, Pfeffer und
 * Muskat“), ist jeder Teil ein eigener Artikel; hängen sie hinten an („Tomaten, passiert, Salz“), bleibt
 * alles davor zusammen.
 */
export function splitIngredientLine(line: string): string[] {
  const text = String(line ?? '').trim();
  if (!text) return [];
  // Gerade Indizes sind Teile, ungerade die Trennzeichen
  const tokens = text.split(LIST_SEPARATOR);
  const seasoning = (part: string) => isSeasoningOnly(parseRecipeIngredient(part).name);
  const first = tokens.findIndex((t, i) => i % 2 === 0 && seasoning(t));
  if (first < 0 || tokens.length < 2) return [text];
  const head = tokens.slice(0, Math.max(0, first - 1)).join('');
  const tail = tokens.slice(first).filter((t, i) => i % 2 === 0 && !isQualifierOnly(t) && !seasoning(t));
  return [head, ...tail].filter((part) => part.trim() && !isQualifierOnly(part));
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
  [/^k[aä]ste/, 'Kasten', 'Kästen'],
  [/^tüte/, 'Tüte', 'Tüten'],
  [/^(päck|paeck)/, 'Päckchen', 'Päckchen'],
  [/^tube/, 'Tube', 'Tuben'],
  [/^(würfel|wuerfel)/, 'Würfel', 'Würfel'],
  [/^(pack|pck|pkg|pkt)/, 'Packung', 'Packungen'],
];

/** Rezeptzeile; `factor` ersetzt für diese Zeile den Portionsfaktor. */
export type IngredientInput = string | { line: string; factor: number };

function clampFactor(factor: number): number {
  return Math.max(0.25, Math.min(20, Number.isFinite(factor) ? factor : 1));
}

/** Rezeptzeilen zu Bedarf je Produkt zusammenfassen; Nicht-Einkaufsartikel entfallen. */
export function collectShoppingNeeds(lines: IngredientInput[], portionFactor = 1): ShoppingNeed[] {
  const entries = lines.flatMap((input) => {
    const text = typeof input === 'string' ? input : input?.line;
    const factor = clampFactor(typeof input === 'string' ? portionFactor : input?.factor);
    return typeof text === 'string' ? splitIngredientLine(text).map((line) => ({ line, factor })) : [];
  });
  const needs = new Map<string, ShoppingNeed>();
  for (const { line, factor } of entries) {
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
  const word = need.packWord ?? (pack?.unit ?? 'Packung').toLowerCase();
  const [, one, many] = PACK_LABELS.find(([re]) => re.test(word)) ?? [null, 'Packung', 'Packungen'];
  const packText = `${packCount} ${packCount === 1 ? one : many}`;
  // Im Rezept genannte Gebinde UND einzelne Stücke („1 Dose Tomaten“ + „2 Tomaten“): beides nennen
  if (need.packs > 0 && pieceCount > 0) return `${packText} + ${pieceCount} Stück`;
  if (Math.max(packCount, pieceCount) < 2) return undefined;
  return pieceCount >= packCount ? String(pieceCount) : packText;
}

/** Einkaufseinträge ohne Vorratsabgleich (z. B. für eine fremde Bring!-Liste). */
export function shoppingItemsFromLines(lines: IngredientInput[], portionFactor = 1): Array<{ name: string; quantity?: string }> {
  return collectShoppingNeeds(lines, portionFactor).map((need) => {
    const quantity = shoppingQuantityFor(need);
    return { name: need.name, ...(quantity ? { quantity } : {}) };
  });
}
