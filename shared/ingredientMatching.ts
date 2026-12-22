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
  lauchzwiebeln: 'lauchzwiebel',
  fruehlingszwiebeln: 'fruehlingszwiebel',
  knoblauchzehen: 'knoblauch',
  knoblauchzehe: 'knoblauch',
  kartoffeln: 'kartoffel',
  suesskartoffeln: 'suesskartoffel',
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
  fladenbrote: 'fladenbrot',
  brote: 'brot',
  wraps: 'wrap',
  tortillas: 'tortilla',
  pitas: 'pita',
  oliven: 'olive',
  peperonis: 'peperoni',
  chilis: 'chili',
  bohnen: 'bohne',
  erbsen: 'erbse',
  linsen: 'linse',
  kichererbsen: 'kichererbse',
  mandeln: 'mandel',
  nuesse: 'nuss',
  beeren: 'beere',
  erdbeeren: 'erdbeere',
  himbeeren: 'himbeere',
  heidelbeeren: 'heidelbeere',
  trauben: 'traube',
  birnen: 'birne',
  orangen: 'orange',
  avocados: 'avocado',
  steaks: 'steak',
  schlagsahne: 'sahne',
  kochsahne: 'sahne',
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
  'etwa',
  'ungefaehr',
  'evtl',
  'optional',
  'ca',
  'tk',
  'tiefkuehl',
  'tiefgekuehlt',
  'gefroren',
  'gefrorene',
  'gefrorener',
  'gefrorenes',
  'aufgetaut',
  'halbiert',
  'geviertelt',
  'entkernt',
  'natur',
  'fettarm',
  'ungesuesst',
  'schuss',
  'handvoll',
  'kopf',
  'koepfe',
  'knolle',
  'knollen',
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
    .replace(/\((?:n|s|e|es|en|er)\)/gi, '')
    .replace(/\/(?:n|s|e|es|en|er)\b/gi, '')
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
    if (tok.endsWith('filets') && tok.length > 6) return tok.slice(0, -1);
    if (tok.endsWith('brote') && tok.length > 5) return tok.slice(0, -1);
    if (tok.endsWith('tomaten') && tok.length > 7) return tok.slice(0, -1);
    if (tok.endsWith('zwiebeln') && tok.length > 8) return tok.slice(0, -1);
    if (tok.endsWith('kartoffeln') && tok.length > 10) return tok.slice(0, -1);
    if (tok.endsWith('gurken') && tok.length > 6) return tok.slice(0, -1);
    if (tok.endsWith('paprikas') && tok.length > 8) return tok.slice(0, -1);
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

    const m = line.match(new RegExp(`^(\\d+(?:[.,]\\d+)?)\\s*(${UNIT_WORDS})?\\s+(.+)$`, 'i'));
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

/**
 * Words that change the identity of a compound product so single-word ingredients
 * (e.g. "knoblauch") never falsely match spices, sauces, oils, powders, or mixes
 * (e.g. "chili knoblauch gewuerz", "knoblauch pulver", "knoblauch sauce").
 */
const COMPOUND_DIFFERENTIATORS = new Set([
  'gewuerz',
  'gewuerzmischung',
  'mischung',
  'pulver',
  'granulat',
  'salz',
  'pfeffer',
  'oel',
  'sauce',
  'sosse',
  'sose',
  'dip',
  'creme',
  'paste',
  'mark',
  'bruehe',
  'fond',
  'essig',
  'flocken',
  'extrakt',
  'aroma',
  'saft',
  'sirup',
  'ketchup',
  'mayonnaise',
  'dressing',
  'marinade',
  'butter',
  'kaese',
  'brot',
  'chips',
  'suppe',
  'chili',
  'curry',
  'kraeuter',
  'zimt',
  'vanille',
  'honig',
  'senf',
  'schokolade',
  'zucker',
  'mehl',
  'tee',
  'kaffee',
  'wein',
  'bier',
  'essenz',
]);

export type CulinaryUnitKind = 'el' | 'tl' | 'becher' | 'prise' | 'scheibe' | 'zehe' | 'zweig' | 'handvoll';

/** Menge eines Kleinmaßes (Zehe, Zweig/Blatt/Stiel, Handvoll) in der Einheit des Vorratsartikels. */
export function smallMeasureAmount(kind: 'zehe' | 'zweig' | 'handvoll', qty: number, target: InventoryUnit): number {
  const grams = qty * (kind === 'zehe' ? 5 : kind === 'zweig' ? 2 : 30);
  if (target === 'g' || target === 'ml') return grams;
  if (target === 'kg' || target === 'l') return grams / 1000;
  // Stück: rund zehn Zehen je Knolle bzw. zehn Zweige je Bund
  return Math.round(qty * (kind === 'handvoll' ? 1 : 0.1) * 100) / 100;
}

/** Entfernt Mengenzusätze, die sonst den Namen verdecken: „2 EL, gehäuft Mehl“, „n. B. Salz“, „Öl zum Braten“. */
export function stripIngredientQualifiers(line: string): string {
  return line
    .replace(/,?\s*(?<![a-zäöüß])(?:gehäuft|gehaeuft|gestrichen|gestr\.)(?:e[rsmn]?)?(?![a-zäöüß]),?/gi, ' ')
    .replace(/(?<![a-zäöüß])n\.\s?B\.(?![a-zäöüß])/gi, ' ')
    .replace(/\s+(?:(?:zum|zur|für)\s+.+|nach\s+(?:belieben|bedarf|geschmack))$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface ParsedRecipeIngredient {
  quantity: number | null;
  /** Einheit, wie sie im Rezept steht (klein geschrieben), z. B. „dosen“ oder „becher“. */
  unitWord?: string;
  unit: InventoryUnit | null;
  culinaryUnit?: CulinaryUnitKind;
  isSmallAmount?: boolean;
  name: string;
  normalizedKey: string;
}

/** Einheiten hinter der Zahl; `sanitizeCatalogProductName` und `mergeDuplicateIngredients` nutzen dieselbe Liste. */
const UNIT_WORDS = [
  'kg', 'g', 'gr\\.?', 'gramm', 'ml', 'l', 'liter',
  'stück', 'stueck', 'stk\\.?',
  'packung(?:en)?', 'pck\\.?', 'pkg\\.?', 'pkt\\.?', 'päckchen', 'paeckchen', 'tüte(?:n)?', 'tube(?:n)?', 'würfel', 'wuerfel',
  'sack', 'säcke', 'saecke', 'netz(?:e)?', 'beutel', 'dose(?:n)?', 'glas', 'gläser', 'glaeser', 'flasche(?:n)?',
  'bund', 'kasten', 'kästen', 'kaesten', 'becher', 'tasse(?:n)?',
  'esslöffel', 'essloeffel', 'teelöffel', 'teeloeffel', 'essl\\.?', 'teel\\.?', 'löffel', 'loeffel', 'el\\.?', 'tl\\.?',
  'prise(?:n)?', 'msp\\.?', 'messerspitze(?:n)?', 'spritzer', 'schuss', 'handvoll',
  'zweig(?:e)?', 'blatt', 'blätter', 'blaetter', 'stiel(?:e)?',
  'zehe(?:\\/n|\\(n\\)|n)?', 'scheibe(?:\\/n|\\(n\\)|n)?', 'stange(?:\\/n|\\(n\\)|n)?', 'kopf', 'köpfe', 'koepfe',
  'knolle(?:\\/n|\\(n\\)|n)?',
].join('|');

const UNIT_PREFIX = new RegExp(`^(${UNIT_WORDS})\\s+(.+)$`, 'i');

function parseLeadingAmountToken(raw: string): { value: number; rest: string } | null {
  const s = raw.trim();
  // Mixed fraction e.g. "1 1/2 ..." or "1 ½ ..."
  const mixedUnicode = s.match(/^(\d+)\s*([½¼¾⅓⅔])\s*(?:x|×)?\s*(.*)$/i);
  if (mixedUnicode) {
    const fracMap: Record<string, number> = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 0.33, '⅔': 0.67 };
    return {
      value: parseInt(mixedUnicode[1], 10) + (fracMap[mixedUnicode[2]] ?? 0),
      rest: mixedUnicode[3].trim(),
    };
  }
  const mixedSlash = s.match(/^(\d+)\s+(\d+)\/(\d+)\s*(?:x|×)?\s*(.*)$/i);
  if (mixedSlash && Number(mixedSlash[3]) > 0) {
    return {
      value: parseInt(mixedSlash[1], 10) + parseInt(mixedSlash[2], 10) / parseInt(mixedSlash[3], 10),
      rest: mixedSlash[4].trim(),
    };
  }
  const unicodeFrac = s.match(/^([½¼¾⅓⅔])\s*(?:x|×)?\s*(.*)$/i);
  if (unicodeFrac) {
    const fracMap: Record<string, number> = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 0.33, '⅔': 0.67 };
    return { value: fracMap[unicodeFrac[1]] ?? 0.5, rest: unicodeFrac[2].trim() };
  }
  const slashFrac = s.match(/^(\d+)\/(\d+)\s*(?:x|×)?\s*(.*)$/i);
  if (slashFrac && Number(slashFrac[2]) > 0) {
    return {
      value: parseInt(slashFrac[1], 10) / parseInt(slashFrac[2], 10),
      rest: slashFrac[3].trim(),
    };
  }
  // Range e.g. "2-3 ..." -> take upper/average sensibly (average rounded to 0.5)
  const rangeMatch = s.match(/^(\d+(?:[.,]\d+)?)\s*[-–]\s*(\d+(?:[.,]\d+)?)\s*(?:x|×)?\s*(.*)$/i);
  if (rangeMatch) {
    const a = parseFloat(rangeMatch[1].replace(',', '.'));
    const b = parseFloat(rangeMatch[2].replace(',', '.'));
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return { value: Math.round(((a + b) / 2) * 100) / 100, rest: rangeMatch[3].trim() };
    }
  }
  const numMatch = s.match(/^(\d+(?:[.,]\d+)?)\s*(?:x|×)?\s*(.*)$/i);
  if (numMatch) {
    const val = parseFloat(numMatch[1].replace(',', '.'));
    if (Number.isFinite(val)) {
      return { value: val, rest: numMatch[2].trim() };
    }
  }
  return null;
}

/**
 * Unified recipe ingredient line parser shared between backend pantry deduction and frontend preview.
 * Handles leading fillers ("ca. 200 ml", "etwas Sahne"), fractions ("½ Gurke"),
 * parenthetical plurals ("4 kleine Fladenbrot(e)"), culinary units ("2 EL Joghurt", "1 Becher Sahne"),
 * and items without a leading number ("Dönerfleisch TK").
 */
export function parseRecipeIngredient(line: string): ParsedRecipeIngredient {
  const cleaned = stripIngredientQualifiers(line);
  if (!cleaned) {
    return { quantity: null, unit: null, name: '', normalizedKey: '' };
  }

  // Detect small-amount filler prefix ("etwas Sahne", "wenig Milch", "ein Schuss Sahne")
  const smallAmountMatch = cleaned.match(/^(?:etwas|wenig|ein\s+schuss|1\s+schuss|nach\s+geschmack|nach\s+bedarf)\s+(.+)$/i);
  if (smallAmountMatch) {
    const rest = smallAmountMatch[1].trim();
    return {
      quantity: null,
      unit: null,
      isSmallAmount: true,
      name: rest,
      normalizedKey: normalizeIngredientKey(rest),
    };
  }

  // Strip approximate prefixes before a number ("ca. 200 g ...", "etwa 2 ...")
  const withoutApprox = cleaned.replace(/^(?:ca\.?|etwa|ungefähr|ungefaehr|evtl\.?|optional|gut|knapp)\s+/i, '');
  const amountParsed = parseLeadingAmountToken(withoutApprox);
  if (!amountParsed || !amountParsed.rest) {
    return {
      quantity: null,
      unit: null,
      name: cleaned,
      normalizedKey: normalizeIngredientKey(cleaned),
    };
  }

  const unitMatch = amountParsed.rest.match(UNIT_PREFIX);

  const uRaw = unitMatch ? unitMatch[1].toLowerCase() : '';
  const restName = unitMatch ? unitMatch[2].trim() : amountParsed.rest;

  let unit: InventoryUnit | null = 'Stk.';
  let culinaryUnit: CulinaryUnitKind | undefined;

  if (uRaw) {
    if (/^(kg)$/.test(uRaw)) unit = 'kg';
    else if (/^(g|gr\.?|gramm)$/.test(uRaw)) unit = 'g';
    else if (/^(ml)$/.test(uRaw)) unit = 'ml';
    else if (/^(l|liter)$/.test(uRaw)) unit = 'l';
    else if (/^(pack|pck|pkg|pkt|päckchen|paeckchen|tüte|tube|würfel|wuerfel)/.test(uRaw)) unit = 'Packung';
    else if (/^(sack|säck|saeck)/.test(uRaw)) unit = 'Sack';
    else if (/^netz/.test(uRaw)) unit = 'Netz';
    else if (/^beutel/.test(uRaw)) unit = 'Beutel';
    else if (/^dose/.test(uRaw)) unit = 'Dose';
    else if (/^(glas|gläs|glaes)/.test(uRaw)) unit = 'Glas';
    else if (/^flasch/.test(uRaw)) unit = 'Flasche';
    else if (/^bund/.test(uRaw)) unit = 'Bund';
    else if (/^k(a|ä|ae)sten/.test(uRaw)) unit = 'Kasten';
    else if (/^(el\.?|essl\.?|esslöffel|essloeffel|löffel|loeffel)$/.test(uRaw)) {
      unit = null;
      culinaryUnit = 'el';
    } else if (/^(tl\.?|teel\.?|teelöffel|teeloeffel)$/.test(uRaw)) {
      unit = null;
      culinaryUnit = 'tl';
    } else if (/^(becher|tasse)/.test(uRaw)) {
      unit = null;
      culinaryUnit = 'becher';
    } else if (/^(prise|msp|messerspitze|spritzer|schuss)/.test(uRaw)) {
      unit = null;
      culinaryUnit = 'prise';
    } else if (/^scheibe/.test(uRaw)) {
      unit = 'Stk.';
      culinaryUnit = 'scheibe';
    } else if (/^zehe/.test(uRaw)) {
      unit = 'Stk.';
      culinaryUnit = 'zehe';
    } else if (/^(zweig|blatt|blätter|blaetter|stiel)/.test(uRaw)) {
      unit = null;
      culinaryUnit = 'zweig';
    } else if (uRaw === 'handvoll') {
      unit = null;
      culinaryUnit = 'handvoll';
    } else {
      // Stk., Zehe(n), Stange(n), Kopf, Knolle -> piece
      unit = 'Stk.';
    }
  }

  return {
    quantity: amountParsed.value,
    unit,
    ...(culinaryUnit ? { culinaryUnit } : {}),
    ...(uRaw ? { unitWord: uRaw } : {}),
    name: restName,
    normalizedKey: normalizeIngredientKey(restName),
  };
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

  // Safe 1-token <-> 2-token qualifier match ONLY (never 3+ tokens like "chili knoblauch gewuerz",
  // and never when the extra token changes identity like "pulver", "gewuerz", "sauce", "salz", "chili"!)
  if (tokensA.length === 1 && tokensB.length === 2 && tokensA[0].length >= 4 && setB.has(tokensA[0])) {
    const extra = tokensB.find((t) => t !== tokensA[0]) ?? '';
    if (extra && !COMPOUND_DIFFERENTIATORS.has(extra)) return true;
  }
  if (tokensB.length === 1 && tokensA.length === 2 && tokensB[0].length >= 4 && setA.has(tokensB[0])) {
    const extra = tokensA.find((t) => t !== tokensB[0]) ?? '';
    if (extra && !COMPOUND_DIFFERENTIATORS.has(extra)) return true;
  }

  return false;
}

/**
 * Ranks all pantry items and returns the best match for `parsedKey`:
 * 1. Exact key equality (checking both stored `normalizedKey` and fresh `normalizeIngredientKey(name)`)
 * 2. Exact same token set regardless of order
 * 3. Safe 1-token <-> 2-token match (blocking spice/sauce/compound collisions)
 * Within the same tier: prefers `quantity` items with `quantity > 0` over exhausted or `staple` items.
 */
export function findBestPantryMatch<
  T extends {
    name: string;
    normalizedKey: string;
    trackingMode: string;
    quantity: number;
    inStock: boolean;
  },
>(pantry: T[], parsedKey: string): { item: T; index: number } | null {
  const target = parsedKey.trim();
  if (!target) return null;
  const targetTokens = target.split(' ').filter(Boolean);
  const targetSet = new Set(targetTokens);

  let best: { item: T; index: number; score: number } | null = null;

  for (let i = 0; i < pantry.length; i++) {
    const item = pantry[i];
    const freshKey = normalizeIngredientKey(item.name);
    const storedKey = (item.normalizedKey || '').trim();
    const candidates = freshKey && freshKey !== storedKey ? [freshKey, storedKey] : [freshKey || storedKey];

    let tier = 0;
    for (const cand of candidates) {
      if (!cand) continue;
      if (cand === target) {
        tier = Math.max(tier, 300);
        break;
      }
      const cTokens = cand.split(' ').filter(Boolean);
      const cSet = new Set(cTokens);
      if (cSet.size === targetSet.size && cTokens.every((t) => targetSet.has(t))) {
        tier = Math.max(tier, 200);
      } else if (isExactIngredientMatch(cand, target)) {
        tier = Math.max(tier, 100);
      }
    }

    if (tier === 0) continue;

    // Tie-breakers within same match tier
    let bonus = 0;
    if (item.trackingMode === 'quantity') {
      bonus += item.quantity > 0 ? 30 : 10;
    } else if (item.inStock) {
      bonus += 20;
    }

    const score = tier + bonus;
    if (!best || score > best.score) {
      best = { item, index: i, score };
    }
  }

  return best ? { item: best.item, index: best.index } : null;
}

/**
 * Cleans a raw string into a pure product name for the Product Catalog
 * (strips leading quantities/units like "150 ml ", filler words like "etwas ", comma qualifiers, and "(n)"/"(s)").
 */
export function sanitizeCatalogProductName(raw: string): string {
  let s = (raw.split(',')[0] ?? raw).trim();
  // Strip leading numeric quantity + optional unit (e.g. "150 ml ", "2,5 kg ", "0.5 TL ", "1 Packung (10 Stk.) ")
  s = s.replace(
    new RegExp(`^\\d+(?:[.,]\\d+)?\\s*(?:(?:${UNIT_WORDS})(?=\\s|\\()\\s*(?:\\([^)]*\\))?)?\\s+`, 'i'),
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
