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
  knoblauch: 5,
  knoblauchzehe: 5,
  garlic: 5,
  kartoffel: 120,
  potato: 120,
  tomate: 120,
  fleischtomate: 180,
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
  knoblauchzehen: 'knoblauch',
  knoblauchzehe: 'knoblauch',
  kartoffeln: 'kartoffel',
  tomaten: 'tomate',
  fleischtomaten: 'tomate',
  fleischtomate: 'tomate',
  kirschtomaten: 'tomate',
  cherrytomaten: 'tomate',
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
  paprikaschote: 'paprika',
  paprikaschoten: 'paprika',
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

/** Descriptive adjectives, sizes, colors, and filler words stripped when building `normalizedKey` */
const STOP_WORDS = new Set([
  'klein',
  'kleine',
  'kleiner',
  'kleines',
  'gross',
  'grosse',
  'grosser',
  'grosses',
  'mittelgross',
  'mittelgrosse',
  'mittelgrosser',
  'm',
  'dick',
  'dicke',
  'dicker',
  'dickes',
  'duenn',
  'duenne',
  'frisch',
  'frische',
  'frischer',
  'frisches',
  'rot',
  'rote',
  'roter',
  'rotes',
  'weiss',
  'weisse',
  'weisser',
  'weisses',
  'gelb',
  'gelbe',
  'gelber',
  'gelbes',
  'gruen',
  'gruene',
  'gruener',
  'braun',
  'braune',
  'edelsuess',
  'edelsuesse',
  'edelsuesses',
  'rosenscharf',
  'rosenscharfe',
  'rosenscharfes',
  'griechisch',
  'griechische',
  'griechischer',
  'griechisches',
  'italienisch',
  'italienische',
  'fein',
  'feine',
  'grob',
  'grobe',
  'gehackt',
  'gehackte',
  'gewuerfelt',
  'gewuerfelte',
  'geschnitten',
  'gerieben',
  'geriebener',
  'geschalt',
  'geschaelt',
  'bio',
  'fuer',
  'die',
  'der',
  'das',
  'den',
  'form',
  'nach',
  'geschmack',
  'bedarf',
  'etwas',
  'wenig',
  'evtl',
  'optional',
  'ca',
  'zehe',
  'zehen',
  'stange',
  'stangen',
  'scheibe',
  'scheiben',
  'stueck',
  'stuecke',
  'el',
  'tl',
  'prise',
  'prisen',
  'msp',
  'messerspitze',
  'small',
  'medium',
  'large',
  'fresh',
  'red',
  'white',
  'yellow',
  'green',
  'greek',
  'chopped',
  'diced',
  'clove',
  'cloves',
]);

/**
 * Normalizes an ingredient or product name into a canonical singular key:
 * - Drops comma qualifiers (`, rote`, `, gewürfelt`, `, für die Form`, …)
 * - Strips parenthetical & slash endings (`(n)`, `(s)`, `(e)`, `(es)`, `(en)`, `/n`, `/e`)
 * - Removes size/color/filler adjectives (`kleine`, `große`, `dicke`, `frische`, `griechischer`, `Zehe/n`, …)
 * - Maps common German & English plural forms to singular (`0.5 kleine Zwiebel(n)` -> `zwiebel`)
 */
export function normalizeIngredientKey(raw: string): string {
  // Drop trailing comma qualifiers (e.g. "2 große Zwiebel(n), rote" -> "2 große Zwiebel(n)")
  const beforeComma = raw.split(',')[0] ?? raw;

  const cleaned = beforeComma
    .trim()
    .replace(/\((?:n|s|e|es|en)\)/gi, '')
    .replace(/\/(?:n|s|e|es|en)\b/gi, '')
    .toLowerCase()
    .replace(/[ä]/g, 'ae')
    .replace(/[ö]/g, 'oe')
    .replace(/[ü]/g, 'ue')
    .replace(/[ß]/g, 'ss')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

  if (!cleaned) return '';

  const rawTokens = cleaned.split(' ').filter((tok) => tok && !/^\d+$/.test(tok));
  const filtered = rawTokens.filter((tok) => !STOP_WORDS.has(tok));
  const effectiveTokens = filtered.length > 0 ? filtered : rawTokens;

  const mapped = effectiveTokens.map((tok) => {
    if (PLURAL_SINGULAR_MAP[tok]) return PLURAL_SINGULAR_MAP[tok];
    if (tok.endsWith('filets')) return tok.slice(0, -1);
    return tok;
  });

  return mapped.join(' ').trim();
}

/**
 * Merges duplicate ingredient lines that share the same `normalizedKey` and same unit
 * (e.g. `0.5 TL Salz` + `0.5 TL Salz` -> `1 TL Salz`, `1 Zehe/n Knoblauch` + `2 Zehe/n Knoblauch` -> `3 Zehe/n Knoblauch`).
 */
export function mergeDuplicateIngredients(ingredients: string[]): string[] {
  const entries: Array<{
    key: string;
    unitKey: string;
    amount: number | null;
    unitDisplay: string;
    nameDisplay: string;
    rawFallback: string;
  }> = [];

  for (const rawLine of ingredients) {
    const line = rawLine.trim().replace(/\s+/g, ' ');
    if (!line) continue;

    const m = line.match(
      /^(\d+(?:[.,]\d+)?)\s*(kg|g|gr|ml|l|liter|el|tl|prise|prisen|zehe\/n|zehen?|stück|stk\.?|packung(?:en)?|pck\.?|pkg\.?|sack|säcke|netz|beutel|dose[n]?|glas|gläser|flasche[n]?|bund|kasten|becher)?\s+(.+)$/i
    );
    const amount = m ? parseFloat(m[1].replace(',', '.')) : null;
    const unitDisplay = m && m[2] ? m[2].trim() : '';
    const unitKey = unitDisplay.toLowerCase().replace(/\/n$/i, '').replace(/n$/i, '');
    const nameDisplay = m ? m[3].trim() : line;
    const key = normalizeIngredientKey(nameDisplay);

    if (!key) {
      entries.push({ key: line.toLowerCase(), unitKey: '', amount: null, unitDisplay: '', nameDisplay: line, rawFallback: line });
      continue;
    }

    const existing = entries.find((e) => e.key === key && e.unitKey === unitKey);
    if (existing) {
      if (existing.amount !== null && amount !== null) {
        existing.amount = Math.round((existing.amount + amount) * 100) / 100;
      } else if (existing.amount === null && amount !== null) {
        existing.amount = amount;
        existing.unitDisplay = unitDisplay;
      }
    } else {
      entries.push({
        key,
        unitKey,
        amount: Number.isFinite(amount as number) ? amount : null,
        unitDisplay,
        nameDisplay,
        rawFallback: line,
      });
    }
  }

  return entries.map((e) => {
    if (e.amount === null) return e.rawFallback;
    const amtStr = String(e.amount).replace('.', ',');
    return [amtStr, e.unitDisplay, e.nameDisplay].filter(Boolean).join(' ');
  });
}

export function isExactIngredientMatch(keyA: string, keyB: string): boolean {
  const a = keyA.trim();
  const b = keyB.trim();
  if (!a || !b) return false;
  if (a === b) return true;

  // Whole-word token matching only (prevents substring bugs like "ei" matching "rotwein"!)
  const tokensA = a.split(' ').filter(Boolean);
  const tokensB = b.split(' ').filter(Boolean);
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);

  // Same word set regardless of order (e.g. "passierte tomate" === "tomate passiert")
  if (setA.size === setB.size && tokensA.every((t) => setB.has(t))) return true;

  // Single-word whole-token match only for words >= 4 chars (e.g. "tomate" in "rispen tomate", never "ei" in "rotwein")
  if (tokensA.length === 1 && tokensA[0].length >= 4 && setB.has(tokensA[0])) return true;
  if (tokensB.length === 1 && tokensB[0].length >= 4 && setA.has(tokensB[0])) return true;

  return false;
}

/**
 * Cleans a raw string into a pure product name for the Product Catalog
 * (strips leading quantities/units like "150 ml ", filler words like "etwas ", comma qualifiers, and "(n)"/"(s)").
 */
export function sanitizeCatalogProductName(raw: string): string {
  let s = (raw.split(',')[0] ?? raw).trim();
  // Strip leading numeric quantity + optional unit (e.g. "150 ml ", "2,5 kg ", "0.5 TL ", "1 Packung (10 Stk.) ")
  s = s.replace(
    /^\d+(?:[.,]\d+)?\s*(?:(?:packung(?:en)?|pck\.?|pkg\.?|sack|säcke|netz|beutel|dose[n]?|glas|gläser|flasche[n]?|bund|kasten|becher)\s*(?:\([^)]*\))?|(?:kg|g|gr|ml|l|liter|el|tl|prise[n]?|msp\.?|messerspitze[n]?|zehe\/n|zehen?|stange\/n|stangen?|scheibe[n]?|stück|stk\.?))?\s+/i,
    ''
  );
  // Strip leading filler / size / color words
  const leadStop =
    /^(?:etwas|wenig|ca\.?|evtl\.?|optional|m\.-große[rs]?|m\.-grosse[rs]?|kleine[rs]?|große[rs]?|grosse[rs]?|mittelgroße[rs]?|dicke[rs]?|frische[rs]?|rote[rs]?|weiße[rs]?|weisse[rs]?|gelbe[rs]?|grüne[rs]?|gruene[rs]?|edelsüße[rs]?|rosenscharfe[rs]?|griechische[rs]?|bio|zehe\/n|zehen?)\s+/i;
  for (let i = 0; i < 4; i++) {
    const next = s.replace(leadStop, '').trim();
    if (next === s) break;
    s = next;
  }
  // Remove parenthetical plural suffixes like "(n)", "(s)", "(e)", "(es)"
  s = s.replace(/\((?:n|s|e|es|en)\)/gi, '').replace(/\/(?:n|s|e|es|en)\b/gi, '').replace(/\s+/g, ' ').trim();
  return s;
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
