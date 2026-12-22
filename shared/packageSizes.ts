import type { InventoryBaseUnit, InventoryPackageUnit } from './types.js';

/**
 * Gängige Handelsgrößen für den Warenbestand und die Einkaufsliste.
 *
 * ERWEITERN: nur `PACK_SIZES` pflegen. Schlüssel = `normalizeIngredientKey` (klein, ohne Umlaute, Einzahl),
 * mehrere Schreibweisen mit `|` trennen. Treffer nur bei exaktem Schlüssel („Buttermilch“ ist nicht „Butter“).
 */
export interface PackSize {
  unit: InventoryPackageUnit;
  amount: number;
  base: InventoryBaseUnit;
  /** Wird auch einzeln gekauft bzw. gezählt: „3 Zwiebeln“ sind drei Stück, nicht drei Netze. */
  countable?: boolean;
  /** Lose Stücke aus einer Packung: „5 Champignons“ sind keine fünf Packungen. */
  loose?: boolean;
}

const LOOSE = new Set(['champignon', 'mandel', 'haehnchenbrust', 'lachs', 'schinken']);

const TABLE: Array<[string, InventoryPackageUnit, number, InventoryBaseUnit, boolean?]> = [
  ['butter|kraeuterbutter', 'Packung', 250, 'g'],
  ['margarine', 'Packung', 500, 'g'],
  ['mehl|weizenmehl|dinkelmehl', 'Packung', 1, 'kg'],
  ['zucker', 'Packung', 1, 'kg'],
  ['puderzucker', 'Packung', 250, 'g'],
  ['speisestaerke|staerke', 'Packung', 400, 'g'],
  ['semmelbroesel|paniermehl', 'Packung', 400, 'g'],
  ['haferflocken', 'Packung', 500, 'g'],
  ['nudel|spaghetti|penne|fusilli|tagliatelle|pasta', 'Packung', 500, 'g'],
  ['reis|risottoreis|basmatireis', 'Packung', 500, 'g'],
  ['linse', 'Packung', 500, 'g'],
  ['mandel|nuss|walnuss|haselnuss|cashewkerne', 'Packung', 200, 'g'],
  ['schokolade|zartbitterschokolade', 'Packung', 100, 'g'],
  ['milch|hafermilch|sojamilch|mandelmilch', 'Packung', 1, 'l'],
  ['sahne|schlagsahne', 'Packung', 200, 'ml'],
  ['schmand|saure sahne|creme fraiche|cr me fraiche|sauerrahm', 'Packung', 200, 'g'],
  ['joghurt|naturjoghurt', 'Packung', 500, 'g'],
  ['quark|magerquark|speisequark', 'Packung', 250, 'g'],
  ['frischkaese', 'Packung', 200, 'g'],
  ['mozzarella', 'Packung', 125, 'g'],
  ['feta|schafskaese|hirtenkaese', 'Packung', 200, 'g'],
  ['parmesan', 'Packung', 150, 'g'],
  ['kaese|gouda|emmentaler|reibekaese', 'Packung', 200, 'g'],
  ['schinken|kochschinken|schinkenwuerfel|speck|speckwuerfel|bacon', 'Packung', 150, 'g'],
  ['hackfleisch|rinderhackfleisch|hack|rinderhack|gemischtes hackfleisch', 'Packung', 500, 'g'],
  ['haehnchenbrust|haehnchenbrustfilet|haehnchenfilet|putenbrust|putenbrustfilet', 'Packung', 400, 'g'],
  ['lachs|lachsfilet', 'Packung', 250, 'g'],
  ['champignon', 'Packung', 400, 'g'],
  ['spinat|blattspinat', 'Packung', 500, 'g'],
  ['ei', 'Packung', 10, 'Stk.'],
  ['kartoffel', 'Sack', 2.5, 'kg', true],
  ['zwiebel', 'Netz', 1, 'kg', true],
  ['karotte|moehre', 'Beutel', 1, 'kg', true],
  ['passierte tomate', 'Packung', 500, 'g'],
  ['tomatenmark', 'Packung', 200, 'g'],
  ['kokosmilch', 'Dose', 400, 'ml'],
  ['kichererbse|kidneybohne|mais', 'Dose', 400, 'g'],
  ['senf|mittelscharfer senf|dijonsenf', 'Glas', 250, 'g'],
  ['honig', 'Glas', 500, 'g'],
  ['ketchup', 'Flasche', 500, 'ml'],
  ['mayonnaise', 'Glas', 250, 'ml'],
  ['olivenoel', 'Flasche', 500, 'ml'],
  ['sonnenblumenoel|rapsoel|oel|speiseoel', 'Flasche', 1, 'l'],
  ['essig|balsamico', 'Flasche', 750, 'ml'],
  ['sojasauce|sojasosse', 'Flasche', 150, 'ml'],
  ['hefe', 'Packung', 42, 'g'],
];

export const PACK_SIZES: ReadonlyMap<string, PackSize> = new Map(
  TABLE.flatMap(([keys, unit, amount, base, countable]) =>
    keys.split('|').map((key): [string, PackSize] => [
      key,
      {
        unit,
        amount,
        base,
        ...(countable ? { countable } : {}),
        // Gilt für alle Schreibweisen der Zeile
        ...(LOOSE.has(keys.split('|')[0]) ? { loose: true } : {}),
      },
    ])
  )
);

export function lookupPackSize(normalizedKey: string): PackSize | null {
  return PACK_SIZES.get(normalizedKey) ?? null;
}
