import { describe, expect, it } from 'vitest';
import {
  isIgnoredIngredientLine,
  normalizeShoppingIngredient,
  shoppingItemsFromLines,
  splitIngredientLine,
} from '../../shared/shoppingIngredient.js';
import { planRecipeShoppingItems, normalizeSelectedShoppingItems } from '../../server/lib/recipeShopping.js';
import { bookPurchasesIntoPantry, cleanCatalogEntry, cleanPantryItem } from '../../server/inventoryStore.js';

describe('normalizeShoppingIngredient', () => {
  it.each([
    ['2 Scheiben Toast', 'Toastbrot'],
    ['Toast', 'Toastbrot'],
    ['1 Löffel Senf', 'Senf'],
    ['25 Gr Butter', 'Butter'],
    ['25g Butter', 'Butter'],
    ['2 EL, gehäuft Mehl', 'Mehl'],
    ['1 Msp. Muskat', 'Muskat'],
    ['2 Päckchen Vanillezucker', 'Vanillezucker'],
    ['1 Würfel Hefe', 'Hefe'],
    ['Öl zum Braten', 'Öl'],
    ['3 Zweige Thymian', 'Thymian'],
    ['100 g Salzgurken', 'Salzgurken'],
    ['1 TL Zitronenpfeffer', 'Zitronenpfeffer'],
    ['3 EL Olivenöl', 'Olivenöl'],
    ['500 ml Gemüsebrühe', 'Gemüsebrühe'],
    ['2 große Zwiebel(n), rote', 'Zwiebel'],
  ])('%s -> %s', (raw, expected) => {
    expect(normalizeShoppingIngredient(raw)).toBe(expected);
  });

  it.each([
    'Wasser',
    'Salzwasser',
    'Leitungswasser',
    '500 ml Wasser',
    'kaltes Wasser',
    '4 Eiswürfel',
    '',
    'etwas Salz',
    '1 Prise Salz',
    '1 TL Meersalz',
    'Jodsalz',
    'n. B. Salz',
    'Salz und Pfeffer',
    'etwas Salz und Pfeffer',
    'Salz, Pfeffer',
    'Pfeffer aus der Mühle',
    'schwarzer Pfeffer, frisch gemahlen',
  ])(
    '%j wird ignoriert',
    (raw) => {
      expect(normalizeShoppingIngredient(raw)).toBeNull();
    }
  );

  it('ignoriert Mineralwasser nicht', () => {
    expect(normalizeShoppingIngredient('1 Flasche Mineralwasser')).not.toBeNull();
  });
});

const staple = (name: string, inStock: boolean) =>
  cleanPantryItem({ name, trackingMode: 'staple', inStock });
const stock = (name: string, quantity: number, unit: 'g' | 'Stk.', minQuantity?: number) =>
  cleanPantryItem({ name, trackingMode: 'quantity', quantity, unit, minQuantity, inStock: quantity > 0 });

describe('planRecipeShoppingItems', () => {
  it('überspringt vorrätige Zutaten, setzt fehlende normalisiert auf die Liste', () => {
    const plan = planRecipeShoppingItems({
      ingredients: ['1 Prise Salz', '2 Scheiben Toast', '3 EL Olivenöl', '1 l Wasser'],
      pantry: [staple('Olivenöl', false)],
    });
    expect(plan.map((p) => p.name)).toEqual(['Toastbrot', 'Olivenöl']);
  });

  it('Basiszutat auf „leer“ kommt einmalig als Produktname auf die Liste', () => {
    const plan = planRecipeShoppingItems({
      ingredients: ['1 EL Senf', '2 TL Senf'],
      pantry: [staple('Senf', false)],
    });
    expect(plan).toEqual([{ name: 'Senf' }]);
  });

  it('Salz und Pfeffer kommen auch bei leerem Vorrat nicht auf die Liste, die Beilage schon', () => {
    const plan = planRecipeShoppingItems({
      ingredients: ['etwas Salz und Pfeffer', 'Salz, Pfeffer und Muskat'],
      pantry: [staple('Salz', false)],
    });
    expect(plan).toEqual([{ name: 'Muskat' }]);
  });

  it('knapper Bestand (unter Mindestbestand) wird nachgekauft, ausreichender nicht', () => {
    const low = planRecipeShoppingItems({
      ingredients: ['100 g Mehl'],
      pantry: [stock('Mehl', 250, 'g', 250)],
    });
    expect(low).toEqual([{ name: 'Mehl' }]);
    const ok = planRecipeShoppingItems({
      ingredients: ['100 g Mehl'],
      pantry: [stock('Mehl', 1000, 'g', 250)],
    });
    expect(ok).toEqual([]);
  });

  it('Bestand reicht nicht für die Menge -> auf die Liste', () => {
    const plan = planRecipeShoppingItems({
      ingredients: ['500 g Mehl'],
      pantry: [stock('Mehl', 200, 'g')],
    });
    expect(plan).toEqual([{ name: 'Mehl' }]);
  });

  it.each([
    [['25 g Butter'], undefined],
    [['600 g Butter'], '3 Packungen'],
    [['1,5 l Milch'], '2 Packungen'],
    [['3 Eier'], undefined],
    [['12 Eier'], '2 Packungen'],
    [['1 Zwiebel', '2 Zwiebeln'], '3'],
    [['1/2 Gurke'], undefined],
    [['3 Zehen Knoblauch'], undefined],
    [['4 Scheiben Toast'], undefined],
    [['1 Dose Tomaten'], undefined],
    [['2 Dosen Tomaten'], '2 Dosen'],
    [['2 Becher Sahne'], '2 Becher'],
    [['750 g Hackfleisch'], '2 Packungen'],
    [['5 Champignons'], undefined],
    [['2 Hähnchenbrustfilets'], undefined],
  ])('Einkaufsmenge %j -> %s', (ingredients, quantity) => {
    const plan = planRecipeShoppingItems({ ingredients, pantry: [] });
    expect(plan).toHaveLength(1);
    expect(plan[0].quantity).toBe(quantity);
  });

  it('rechnet Portionen und den vorhandenen Bestand ein', () => {
    expect(planRecipeShoppingItems({ ingredients: ['2 Zwiebeln'], pantry: [], portionFactor: 2 })).toEqual([
      { name: 'Zwiebeln', quantity: '4' },
    ]);
    expect(
      planRecipeShoppingItems({ ingredients: ['5 Zwiebeln'], pantry: [stock('Zwiebeln', 3, 'Stk.')] })
    ).toEqual([{ name: 'Zwiebeln', quantity: '2' }]);
  });

  it('vermeidet Duplikate (im Rezept und gegen offene Listeneinträge, ohne Groß-/Kleinschreibung)', () => {
    const plan = planRecipeShoppingItems({
      ingredients: ['2 Scheiben Toast', 'Toastbrot', 'Nudeln'],
      pantry: [],
      openNames: ['toastbrot'],
    });
    expect(plan).toEqual([{ name: 'Nudeln' }]);
  });
});

describe('normalizeSelectedShoppingItems', () => {
  it('normalisiert, filtert Wasser und Duplikate', () => {
    const out = normalizeSelectedShoppingItems(
      [
        { name: '2 Dosen Tomaten' },
        { name: 'Toast', quantity: '2 Stk.' },
        { name: 'Salzwasser' },
        { name: 'Toastbrot' },
        { name: 'Jodsalz' },
      ],
      ['SALZ']
    );
    expect(out).toEqual([
      { name: 'Tomaten', quantity: '2 Dosen' },
      { name: 'Toastbrot', quantity: '2' },
    ]);
  });
});

describe('Auswahl und Katalog', () => {
  it('die Auswahl zieht den Vorrat von der Menge ab, streicht aber nichts', () => {
    const pantry = [stock('Zwiebeln', 3, 'Stk.'), staple('Senf', true)];
    expect(
      normalizeSelectedShoppingItems([{ name: '5 Zwiebeln' }, { name: '1 EL Senf' }], [], 1, pantry)
    ).toEqual([{ name: 'Zwiebeln', quantity: '2' }, { name: 'Senf' }]);
  });

  it('Katalognamen mit „für …“ bleiben unverändert', () => {
    expect(cleanCatalogEntry({ name: 'Salz für Spülmaschine' }).name).toBe('Salz für Spülmaschine');
  });
});

describe('Buchen in den Warenbestand mit gängigen Größen', () => {
  const book = (name: string, quantity?: string, pantry = [] as ReturnType<typeof cleanPantryItem>[]) =>
    bookPurchasesIntoPantry(pantry, [{ name, quantity }]).nextItems[0];

  it.each([
    ['Butter', undefined, 250, 'g'],
    ['Kartoffeln', '1 kg', 1, 'kg'],
    ['Eier', '6 Stk.', 6, 'Stk.'],
    ['Champignons', '5', 5, 'Stk.'],
    ['Butter', '2', 500, 'g'],
    ['Butter', '2 Packungen', 500, 'g'],
    ['Mehl', undefined, 1, 'kg'],
    ['Eier', undefined, 10, 'Stk.'],
    ['Zwiebeln', '3', 3, 'Stk.'],
    ['Hackfleisch', '750 g', 750, 'g'],
  ])('%s %s -> %s %s', (name, quantity, amount, unit) => {
    expect(book(name, quantity)).toMatchObject({ quantity: amount, unit });
  });

  it('bucht Löffelangaben nicht als Stückzahl und Gramm nicht als Packungszahl', () => {
    expect(book('Tomatenmark', '2 EL')).toMatchObject({ quantity: 200, unit: 'g' });
    const packs = cleanPantryItem({ name: 'Butter', trackingMode: 'quantity', quantity: 1, unit: 'Packung' });
    expect(book('Butter', '25 g', [packs])).toMatchObject({ quantity: 2, unit: 'Packung' });
  });
});

describe('Salz und Pfeffer in zusammengesetzten Zeilen', () => {
  it.each(['Salz zum Abschmecken', 'etwas Salz zum Abschmecken', 'Salz für das Nudelwasser', 'Pfeffer zum Würzen'])(
    '%j wird ignoriert',
    (line) => {
      expect(isIgnoredIngredientLine(line)).toBe(true);
      expect(shoppingItemsFromLines([line])).toEqual([]);
    }
  );

  it.each([
    ['250 g Hackfleisch, Salz und Pfeffer', ['250 g Hackfleisch']],
    ['Tomaten, etwas Salz und Pfeffer', ['Tomaten']],
    ['Salz, Pfeffer und Muskat', ['Muskat']],
    ['Tomaten, passiert', ['Tomaten, passiert']],
    ['Tomaten, passiert, Salz', ['Tomaten, passiert']],
    ['1/2 TL Salz', ['1/2 TL Salz']],
    ['1,5 kg Kartoffeln, Salz', ['1,5 kg Kartoffeln']],
  ])('%j -> %j', (line, parts) => {
    expect(splitIngredientLine(line)).toEqual(parts);
  });

  it.each(['Salzkartoffeln', 'Salzhering'])('%j bleibt ein Artikel', (name) => {
    expect(normalizeShoppingIngredient(name)).toBe(name);
  });

  it('von Hand eingetragenes Salz bleibt ein normaler Artikel', () => {
    const { nextItems } = bookPurchasesIntoPantry([], [{ name: 'Salz' }]);
    expect(nextItems.map((i) => i.name)).toEqual(['Salz']);
    expect(cleanCatalogEntry({ name: 'Salz' }).name).toBe('Salz');
  });
});

describe('Gebinde und Stücke gemischt', () => {
  it('eine Dose und zwei Tomaten werden beide genannt', () => {
    expect(shoppingItemsFromLines(['1 Dose Tomaten', '2 Tomaten'])).toEqual([
      { name: 'Tomaten', quantity: '1 Dose + 2 Stück' },
    ]);
  });

  it.each([
    ['2 Kästen', '2 Kästen'],
    ['2 Tüten', '2 Tüten'],
    ['2 Päckchen', '2 Päckchen'],
    ['2 Tuben', '2 Tuben'],
    ['2 Gläser', '2 Gläser'],
    ['2 Netze', '2 Netze'],
  ])('%s behält die Einheit', (amount, quantity) => {
    expect(shoppingItemsFromLines([`${amount} Testartikel`])[0].quantity).toBe(quantity);
  });
});

describe('Vorrat abziehen', () => {
  const unitStock = (name: string, quantity: number, unit: 'Dose' | 'ml' | 'l' | 'Stk.') =>
    cleanPantryItem({ name, trackingMode: 'quantity', quantity, unit, inStock: true });
  const plan = (ingredients: string[], item: ReturnType<typeof cleanPantryItem>) =>
    planRecipeShoppingItems({ ingredients, pantry: [item] });

  it('Dosen: 2 minus 1 ohne Menge, 3 minus 1 sind zwei', () => {
    expect(plan(['2 Dosen Tomaten'], unitStock('Tomaten', 1, 'Dose'))).toEqual([{ name: 'Tomaten' }]);
    expect(plan(['3 Dosen Tomaten'], unitStock('Tomaten', 1, 'Dose'))).toEqual([
      { name: 'Tomaten', quantity: '2 Dosen' },
    ]);
  });

  it('derselbe Bestand deckt nicht Gramm und Stück zugleich', () => {
    // 3 Zwiebeln = 300 g: nach „200 g“ ist noch eine übrig, von 3 weiteren fehlen zwei
    expect(plan(['200 g Zwiebeln', '3 Zwiebeln'], unitStock('Zwiebeln', 3, 'Stk.'))).toEqual([
      { name: 'Zwiebeln', quantity: '2' },
    ]);
  });

  it('Milliliter-Bestand deckt Liter-Bedarf und Gebinde', () => {
    expect(plan(['1,5 l Milch', '500 ml Milch'], unitStock('Milch', 1, 'l'))).toEqual([{ name: 'Milch' }]);
    expect(plan(['2 Becher Sahne'], unitStock('Sahne', 400, 'ml'))).toEqual([]);
  });
});

describe('Auswahl mit und ohne Menge', () => {
  it('der Portionsfaktor gilt je Zeile ohne Menge', () => {
    expect(
      normalizeSelectedShoppingItems([{ name: '2 Zwiebeln' }, { name: 'Eier', quantity: '12' }], [], 2)
    ).toEqual([
      { name: 'Zwiebeln', quantity: '4' },
      { name: 'Eier', quantity: '2 Packungen' },
    ]);
  });

  it('eine Menge im Namen wird durch quantity ersetzt, nicht verdoppelt', () => {
    expect(normalizeSelectedShoppingItems([{ name: '250 g Mehl', quantity: '2' }])).toEqual([
      { name: 'Mehl', quantity: '2' },
    ]);
  });
});

describe('Salz und Pfeffer in Rezeptschreibweise', () => {
  it.each([
    'Pfeffer, schwarzer',
    'Pfeffer, schwarzer, frisch gemahlen',
    'Pfeffer, weißer',
    'Salz, grobes',
    'Salz, feines',
    'Meersalz, feines',
    'Salz und Pfeffer aus der Mühle',
    'Salz und Pfeffer, nach Geschmack',
  ])('%j ergibt keinen Artikel', (line) => {
    expect(shoppingItemsFromLines([line])).toEqual([]);
  });
});
