import { describe, expect, it } from 'vitest';
import { normalizeShoppingIngredient } from '../../shared/shoppingIngredient.js';
import { planRecipeShoppingItems, normalizeSelectedShoppingItems } from '../../server/lib/recipeShopping.js';
import { cleanPantryItem } from '../../server/inventoryStore.js';

describe('normalizeShoppingIngredient', () => {
  it.each([
    ['2 Scheiben Toast', 'Toastbrot'],
    ['Toast', 'Toastbrot'],
    ['etwas Salz', 'Salz'],
    ['1 Prise Salz', 'Salz'],
    ['1 TL Meersalz', 'Salz'],
    ['Speisesalz', 'Salz'],
    ['Jodsalz', 'Salz'],
    ['3 EL Olivenöl', 'Olivenöl'],
    ['500 ml Gemüsebrühe', 'Gemüsebrühe'],
    ['2 große Zwiebel(n), rote', 'Zwiebel'],
  ])('%s -> %s', (raw, expected) => {
    expect(normalizeShoppingIngredient(raw)).toBe(expected);
  });

  it.each(['Wasser', 'Salzwasser', 'Leitungswasser', '500 ml Wasser', 'kaltes Wasser', '4 Eiswürfel', ''])(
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
      pantry: [staple('Salz', true), staple('Olivenöl', false)],
    });
    expect(plan.map((p) => p.name)).toEqual(['Toastbrot', 'Olivenöl']);
  });

  it('Basiszutat auf „leer“ kommt einmalig als Produktname auf die Liste', () => {
    const plan = planRecipeShoppingItems({
      ingredients: ['etwas Salz', '1 Prise Meersalz'],
      pantry: [staple('Salz', false)],
    });
    expect(plan).toEqual([{ name: 'Salz' }]);
  });

  it('Synonym trifft den Vorrat (Meersalz vs. Salz)', () => {
    const plan = planRecipeShoppingItems({
      ingredients: ['1 TL Meersalz'],
      pantry: [staple('Salz', true)],
    });
    expect(plan).toEqual([]);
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
        { name: 'Toast', quantity: '2 Stk.' },
        { name: 'Salzwasser' },
        { name: 'Toastbrot' },
        { name: 'Jodsalz' },
      ],
      ['SALZ']
    );
    expect(out).toEqual([{ name: 'Toastbrot', quantity: '2 Stk.' }]);
  });
});
