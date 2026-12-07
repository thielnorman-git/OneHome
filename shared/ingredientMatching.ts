import type { InventoryUnit } from './types.js';

/**
 * Typical piece-to-gram weights for German/English household produce & basics
 * when a recipe specifies pieces (`Stk.`) and pantry stores weight (`g`/`kg`) or vice versa.
 */
export const PIECE_WEIGHT_GRAMS: Record<string, number> = {
  zwiebel: 100,
  onion: 100,
  schalotte: 30,
  shallot: 30,
  knoblauchzehe: 5,
  garlic: 5,
  kartoffel: 120,
  potato: 120,
  tomate: 120,
  tomato: 120,
  karotte: 80,
  moehre: 80,
  carrot: 80,
  paprika: 180,
  pepper: 180,
  gurke: 400,
  cucumber: 400,
  zucchini: 250,
  apfel: 150,
  apple: 150,
  banane: 130,
  banana: 130,
  zitrone: 100,
  lemon: 100,
  limette: 60,
  lime: 60,
  ei: 60,
  egg: 60,
};

const PLURAL_SINGULAR_MAP: Record<string, string> = {
  zwiebeln: 'zwiebel',
  schalotten: 'schalotte',
  knoblauchzehen: 'knoblauchzehe',
  kartoffeln: 'kartoffel',
  tomaten: 'tomate',
  karotten: 'karotte',
  moehren: 'moehre',
  gurken: 'gurke',
  zucchinis: 'zucchini',
  aepfel: 'apfel',
  bananen: 'banane',
  zitronen: 'zitrone',
  limetten: 'limette',
  eier: 'ei',
  paprikas: 'paprika',
  haehnchenbrustfilets: 'haehnchenbrustfilet',
  haehnchenfilets: 'haehnchenfilet',
  putenbrustfilets: 'putenbrustfilet',
  filets: 'filet',
  nudeln: 'nudel',
  champignons: 'champignon',
  pilze: 'pilz',
  onions: 'onion',
  potatoes: 'potato',
  tomatoes: 'tomato',
  carrots: 'carrot',
  apples: 'apple',
  bananas: 'banana',
  lemons: 'lemon',
  limes: 'lime',
  eggs: 'egg',
};

/**
 * Normalizes an ingredient or product name into a canonical singular key:
 * - Strips parenthetical plural suffixes like `(n)`, `(s)`, `(e)`, `(es)`, `(en)`
 * - Converts umlauts (`ä`->`ae`, `ö`->`oe`, `ü`->`ue`, `ß`->`ss`)
 * - Maps common German & English plural forms to singular (`Zwiebel(n)` / `Zwiebeln` -> `zwiebel`)
 */
export function normalizeIngredientKey(raw: string): string {
  const withoutParens = raw
    .trim()
    .replace(/\((?:n|s|e|es|en)\)/gi, '')
    .toLowerCase()
    .replace(/[ä]/g, 'ae')
    .replace(/[ö]/g, 'oe')
    .replace(/[ü]/g, 'ue')
    .replace(/[ß]/g, 'ss')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

  if (!withoutParens) return '';

  const tokens = withoutParens.split(' ').map((tok) => {
    if (PLURAL_SINGULAR_MAP[tok]) return PLURAL_SINGULAR_MAP[tok];
    // Strip trailing 's' on compound nouns ending in 'filets'
    if (tok.endsWith('filets')) return tok.slice(0, -1);
    return tok;
  });

  return tokens.join(' ').trim();
}

export function lookupPieceWeightGrams(normalizedKey: string): number | null {
  if (!normalizedKey) return null;
  if (PIECE_WEIGHT_GRAMS[normalizedKey]) return PIECE_WEIGHT_GRAMS[normalizedKey];
  for (const [k, g] of Object.entries(PIECE_WEIGHT_GRAMS)) {
    if (normalizedKey === k || normalizedKey.includes(k)) {
      return g;
    }
  }
  return null;
}

function canonicalUnit(u: InventoryUnit): InventoryUnit {
  return u === 'Stück' ? 'Stk.' : u;
}

/**
 * Converts a quantity between compatible units:
 * - Weight: `g` <-> `kg`
 * - Volume: `ml` <-> `l`
 * - Piece <-> Weight (`Stk.` <-> `g`/`kg`) using `PIECE_WEIGHT_GRAMS` for known produce
 */
export function convertIngredientQuantity(
  qty: number,
  from: InventoryUnit,
  to: InventoryUnit,
  normalizedKey?: string
): number | null {
  const f = canonicalUnit(from);
  const t = canonicalUnit(to);
  if (f === t) return qty;
  if (f === 'g' && t === 'kg') return qty / 1000;
  if (f === 'kg' && t === 'g') return qty * 1000;
  if (f === 'ml' && t === 'l') return qty / 1000;
  if (f === 'l' && t === 'ml') return qty * 1000;

  // Piece <-> Weight conversion for known ingredients (e.g. 3 Zwiebel(n) <-> 1 kg Zwiebeln)
  const gramsPerPiece = normalizedKey ? lookupPieceWeightGrams(normalizedKey) : null;
  if (gramsPerPiece) {
    if (f === 'Stk.' && t === 'g') return qty * gramsPerPiece;
    if (f === 'Stk.' && t === 'kg') return (qty * gramsPerPiece) / 1000;
    if (f === 'g' && t === 'Stk.') return qty / gramsPerPiece;
    if (f === 'kg' && t === 'Stk.') return (qty * 1000) / gramsPerPiece;
  }

  return null;
}
