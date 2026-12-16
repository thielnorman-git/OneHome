import type { ShoppingCategory } from '@shared/types';

export interface FoodCatalogItem {
  id: string;
  nameDe: string;
  nameEn: string;
  category: ShoppingCategory;
  icon: string;
  defaultQty?: string;
  popular?: boolean;
  aliases?: string[];
}

export const SHOPPING_CATEGORIES: Array<{
  id: ShoppingCategory;
  labelDe: string;
  labelEn: string;
  icon: string;
  accent: string;
}> = [
  { id: 'Produce', labelDe: 'Obst & Gemüse', labelEn: 'Produce', icon: '🥬', accent: 'text-emerald-400' },
  { id: 'Dairy', labelDe: 'Milch & Kühlung', labelEn: 'Dairy & Chilled', icon: '🥛', accent: 'text-cyan-400' },
  { id: 'Bakery', labelDe: 'Brot & Backwaren', labelEn: 'Bakery', icon: '🥖', accent: 'text-amber-400' },
  { id: 'Meat', labelDe: 'Fleisch, Fisch & Veggie', labelEn: 'Meat, Fish & Veggie', icon: '🥩', accent: 'text-rose-400' },
  { id: 'Pantry', labelDe: 'Vorrat & Trockenwaren', labelEn: 'Pantry', icon: '🍝', accent: 'text-yellow-400' },
  { id: 'Frozen', labelDe: 'Tiefkühl', labelEn: 'Frozen', icon: '🧊', accent: 'text-sky-400' },
  { id: 'Drinks', labelDe: 'Getränke', labelEn: 'Drinks', icon: '🥤', accent: 'text-indigo-400' },
  { id: 'Household', labelDe: 'Haushalt & Drogerie', labelEn: 'Household', icon: '🧻', accent: 'text-slate-300' },
  { id: 'Other', labelDe: 'Sonstiges', labelEn: 'Other', icon: '📦', accent: 'text-slate-400' },
];

export const FOOD_CATALOG: FoodCatalogItem[] = [
  // ── Obst & Gemüse (Produce) ────────────────────────────────────────────────
  { id: 'apples', nameDe: 'Äpfel', nameEn: 'Apples', category: 'Produce', icon: '🍎', defaultQty: '1 kg', popular: true },
  { id: 'bananas', nameDe: 'Bananen', nameEn: 'Bananas', category: 'Produce', icon: '🍌', defaultQty: '1 Bund', popular: true },
  { id: 'tomatoes', nameDe: 'Tomaten', nameEn: 'Tomatoes', category: 'Produce', icon: '🍅', defaultQty: '500 g', popular: true, aliases: ['cherrytomaten', 'rispentomaten'] },
  { id: 'cucumber', nameDe: 'Gurke', nameEn: 'Cucumber', category: 'Produce', icon: '🥒', defaultQty: '1 Stk', popular: true, aliases: ['salatgurke'] },
  { id: 'bellpepper', nameDe: 'Paprika', nameEn: 'Bell Pepper', category: 'Produce', icon: '🫑', defaultQty: '3 Stk', popular: true },
  { id: 'potatoes', nameDe: 'Kartoffeln', nameEn: 'Potatoes', category: 'Produce', icon: '🥔', defaultQty: '2 kg', popular: true },
  { id: 'onions', nameDe: 'Zwiebeln', nameEn: 'Onions', category: 'Produce', icon: '🧅', defaultQty: '1 kg', popular: true },
  { id: 'garlic', nameDe: 'Knoblauch', nameEn: 'Garlic', category: 'Produce', icon: '🧄', defaultQty: '1 Knolle' },
  { id: 'carrots', nameDe: 'Möhren', nameEn: 'Carrots', category: 'Produce', icon: '🥕', defaultQty: '1 kg', popular: true, aliases: ['karotten'] },
  { id: 'lettuce', nameDe: 'Salat', nameEn: 'Lettuce', category: 'Produce', icon: '🥬', defaultQty: '1 Kopf', aliases: ['eisbergsalat', 'feldsalat', 'rucola'] },
  { id: 'broccoli', nameDe: 'Brokkoli', nameEn: 'Broccoli', category: 'Produce', icon: '🥦', defaultQty: '1 Stk' },
  { id: 'zucchini', nameDe: 'Zucchini', nameEn: 'Zucchini', category: 'Produce', icon: '🥒', defaultQty: '2 Stk' },
  { id: 'mushrooms', nameDe: 'Champignons', nameEn: 'Mushrooms', category: 'Produce', icon: '🍄', defaultQty: '400 g', aliases: ['pilze'] },
  { id: 'avocado', nameDe: 'Avocado', nameEn: 'Avocado', category: 'Produce', icon: '🥑', defaultQty: '2 Stk' },
  { id: 'lemons', nameDe: 'Zitronen', nameEn: 'Lemons', category: 'Produce', icon: '🍋', defaultQty: '3 Stk' },
  { id: 'oranges', nameDe: 'Orangen', nameEn: 'Oranges', category: 'Produce', icon: '🍊', defaultQty: '1 Netz', aliases: ['mandarinen', 'clementinen'] },
  { id: 'grapes', nameDe: 'Weintrauben', nameEn: 'Grapes', category: 'Produce', icon: '🍇', defaultQty: '500 g', aliases: ['trauben'] },
  { id: 'strawberries', nameDe: 'Erdbeeren', nameEn: 'Strawberries', category: 'Produce', icon: '🍓', defaultQty: '500 g' },
  { id: 'blueberries', nameDe: 'Blaubeeren', nameEn: 'Blueberries', category: 'Produce', icon: '🫐', defaultQty: '250 g', aliases: ['heidelbeeren', 'beeren'] },
  { id: 'pears', nameDe: 'Birnen', nameEn: 'Pears', category: 'Produce', icon: '🍐', defaultQty: '500 g' },
  { id: 'spinach', nameDe: 'Spinat', nameEn: 'Spinach', category: 'Produce', icon: '🌿', defaultQty: '250 g', aliases: ['babyspinat'] },
  { id: 'leek', nameDe: 'Lauch', nameEn: 'Leek', category: 'Produce', icon: '🥬', defaultQty: '1 Stange', aliases: ['porree', 'frühlingszwiebeln'] },
  { id: 'cauliflower', nameDe: 'Blumenkohl', nameEn: 'Cauliflower', category: 'Produce', icon: '🥦', defaultQty: '1 Stk' },
  { id: 'sweetpotato', nameDe: 'Süßkartoffeln', nameEn: 'Sweet Potatoes', category: 'Produce', icon: '🍠', defaultQty: '500 g' },
  { id: 'ginger', nameDe: 'Ingwer', nameEn: 'Ginger', category: 'Produce', icon: '🫚', defaultQty: '1 Stk' },
  { id: 'herbs', nameDe: 'Frische Kräuter', nameEn: 'Fresh Herbs', category: 'Produce', icon: '🌿', defaultQty: '1 Bund', aliases: ['basilikum', 'petersilie', 'schnittlauch', 'koriander'] },

  // ── Milch & Kühlung (Dairy) ────────────────────────────────────────────────
  { id: 'milk', nameDe: 'Milch', nameEn: 'Milk', category: 'Dairy', icon: '🥛', defaultQty: '2 L', popular: true, aliases: ['vollmilch', 'h-milch'] },
  { id: 'oatmilk', nameDe: 'Hafermilch', nameEn: 'Oat Milk', category: 'Dairy', icon: '🌾', defaultQty: '1 L', aliases: ['haferdrink', 'sojamilch'] },
  { id: 'butter', nameDe: 'Butter', nameEn: 'Butter', category: 'Dairy', icon: '🧈', defaultQty: '250 g', popular: true, aliases: ['margarine'] },
  { id: 'eggs', nameDe: 'Eier', nameEn: 'Eggs', category: 'Dairy', icon: '🥚', defaultQty: '10 Stk', popular: true },
  { id: 'cheese', nameDe: 'Käse (Scheiben)', nameEn: 'Sliced Cheese', category: 'Dairy', icon: '🧀', defaultQty: '200 g', popular: true, aliases: ['gouda', 'emmentaler', 'cheddar'] },
  { id: 'creamcheese', nameDe: 'Frischkäse', nameEn: 'Cream Cheese', category: 'Dairy', icon: '🧈', defaultQty: '200 g', popular: true },
  { id: 'yogurt', nameDe: 'Joghurt', nameEn: 'Yogurt', category: 'Dairy', icon: '🥣', defaultQty: '500 g', popular: true, aliases: ['naturjoghurt', 'fruchtjoghurt'] },
  { id: 'quark', nameDe: 'Quark', nameEn: 'Quark', category: 'Dairy', icon: '🥣', defaultQty: '500 g', aliases: ['magerquark', 'skyr'] },
  { id: 'mozzarella', nameDe: 'Mozzarella', nameEn: 'Mozzarella', category: 'Dairy', icon: '🧀', defaultQty: '2 Stk' },
  { id: 'parmesan', nameDe: 'Parmesan', nameEn: 'Parmesan', category: 'Dairy', icon: '🧀', defaultQty: '150 g', aliases: ['reibekäse'] },
  { id: 'feta', nameDe: 'Feta / Hirtenkäse', nameEn: 'Feta Cheese', category: 'Dairy', icon: '🧀', defaultQty: '200 g' },
  { id: 'cream', nameDe: 'Schlagsahne', nameEn: 'Heavy Cream', category: 'Dairy', icon: '🥛', defaultQty: '200 ml', aliases: ['sahne', 'kochsamne'] },
  { id: 'cremefraiche', nameDe: 'Crème fraîche', nameEn: 'Crème fraîche', category: 'Dairy', icon: '🥣', defaultQty: '200 g', aliases: ['schmand', 'saure sahne'] },
  { id: 'yeast', nameDe: 'Frische Hefe', nameEn: 'Fresh Yeast', category: 'Dairy', icon: '🍞', defaultQty: '1 Würfel' },
  { id: 'hummus', nameDe: 'Hummus', nameEn: 'Hummus', category: 'Dairy', icon: '🧆', defaultQty: '200 g' },

  // ── Brot & Backwaren (Bakery) ──────────────────────────────────────────────
  { id: 'bread', nameDe: 'Brot', nameEn: 'Bread', category: 'Bakery', icon: '🍞', defaultQty: '1 Laib', popular: true, aliases: ['vollkornbrot', 'mischbrot'] },
  { id: 'rolls', nameDe: 'Brötchen', nameEn: 'Bread Rolls', category: 'Bakery', icon: '🥖', defaultQty: '6 Stk', popular: true, aliases: ['aufbackbrötchen'] },
  { id: 'toast', nameDe: 'Toastbrot', nameEn: 'Toast Bread', category: 'Bakery', icon: '🥪', defaultQty: '1 Pkg', popular: true, aliases: ['sandwich'] },
  { id: 'baguette', nameDe: 'Baguette', nameEn: 'Baguette', category: 'Bakery', icon: '🥖', defaultQty: '1 Stk' },
  { id: 'croissants', nameDe: 'Croissants', nameEn: 'Croissants', category: 'Bakery', icon: '🥐', defaultQty: '4 Stk' },
  { id: 'wraps', nameDe: 'Tortilla Wraps', nameEn: 'Tortilla Wraps', category: 'Bakery', icon: '🌯', defaultQty: '1 Pkg', aliases: ['tortillas'] },
  { id: 'pizzadough', nameDe: 'Pizzateig', nameEn: 'Pizza Dough', category: 'Bakery', icon: '🍕', defaultQty: '1 Rolle', aliases: ['blätterteig'] },
  { id: 'pretzels', nameDe: 'Brezeln', nameEn: 'Pretzels', category: 'Bakery', icon: '🥨', defaultQty: '4 Stk' },
  { id: 'crispbread', nameDe: 'Knäckebrot', nameEn: 'Crispbread', category: 'Bakery', icon: '🍘', defaultQty: '1 Pkg' },

  // ── Fleisch, Fisch & Veggie (Meat) ─────────────────────────────────────────
  { id: 'chicken', nameDe: 'Hähnchenbrust', nameEn: 'Chicken Breast', category: 'Meat', icon: '🍗', defaultQty: '500 g', popular: true, aliases: ['hähnchen', 'geflügel', 'pute'] },
  { id: 'mincedmeat', nameDe: 'Hackfleisch', nameEn: 'Ground Meat', category: 'Meat', icon: '🥩', defaultQty: '500 g', popular: true, aliases: ['rinderhack', 'hack'] },
  { id: 'salami', nameDe: 'Salami', nameEn: 'Salami', category: 'Meat', icon: '🍖', defaultQty: '150 g', popular: true },
  { id: 'ham', nameDe: 'Schinken', nameEn: 'Ham', category: 'Meat', icon: '🥓', defaultQty: '150 g', aliases: ['kochschinken', 'bacon', 'speck'] },
  { id: 'sausages', nameDe: 'Bratwurst / Würstchen', nameEn: 'Sausages', category: 'Meat', icon: '🌭', defaultQty: '1 Pkg', aliases: ['wiener', 'bockwurst'] },
  { id: 'salmon', nameDe: 'Lachs', nameEn: 'Salmon', category: 'Meat', icon: '🐟', defaultQty: '300 g', aliases: ['räucherlachs', 'fisch'] },
  { id: 'tuna', nameDe: 'Thunfisch (Dose)', nameEn: 'Canned Tuna', category: 'Meat', icon: '🐟', defaultQty: '2 Dosen' },
  { id: 'tofu', nameDe: 'Tofu', nameEn: 'Tofu', category: 'Meat', icon: '🧈', defaultQty: '200 g', aliases: ['veggie', 'falafel'] },
  { id: 'veggieburger', nameDe: 'Veggie-Patties', nameEn: 'Veggie Patties', category: 'Meat', icon: '🍔', defaultQty: '1 Pkg' },

  // ── Vorrat & Trockenwaren (Pantry) ─────────────────────────────────────────
  { id: 'pasta', nameDe: 'Nudeln', nameEn: 'Pasta', category: 'Pantry', icon: '🍝', defaultQty: '500 g', popular: true, aliases: ['spaghetti', 'penne', 'fusilli'] },
  { id: 'rice', nameDe: 'Reis', nameEn: 'Rice', category: 'Pantry', icon: '🍚', defaultQty: '1 kg', popular: true, aliases: ['basmati', 'risotto'] },
  { id: 'passata', nameDe: 'Passierte Tomaten', nameEn: 'Tomato Passata', category: 'Pantry', icon: '🥫', defaultQty: '500 ml', popular: true, aliases: ['dosentomaten', 'tomatensoße'] },
  { id: 'tomatopaste', nameDe: 'Tomatenmark', nameEn: 'Tomato Paste', category: 'Pantry', icon: '🥫', defaultQty: '1 Tube' },
  { id: 'pesto', nameDe: 'Pesto', nameEn: 'Pesto', category: 'Pantry', icon: '🫙', defaultQty: '1 Glas' },
  { id: 'oats', nameDe: 'Haferflocken', nameEn: 'Oats', category: 'Pantry', icon: '🌾', defaultQty: '500 g', popular: true },
  { id: 'muesli', nameDe: 'Müsli / Cornflakes', nameEn: 'Muesli / Cereal', category: 'Pantry', icon: '🥣', defaultQty: '1 Pkg' },
  { id: 'flour', nameDe: 'Mehl', nameEn: 'Flour', category: 'Pantry', icon: '🌾', defaultQty: '1 kg' },
  { id: 'sugar', nameDe: 'Zucker', nameEn: 'Sugar', category: 'Pantry', icon: '🧂', defaultQty: '1 kg' },
  { id: 'salt', nameDe: 'Salz & Pfeffer', nameEn: 'Salt & Pepper', category: 'Pantry', icon: '🧂', defaultQty: '1 Stk', aliases: ['salz', 'pfeffer'] },
  { id: 'oliveoil', nameDe: 'Olivenöl', nameEn: 'Olive Oil', category: 'Pantry', icon: '🫒', defaultQty: '500 ml', aliases: ['öl', 'rapsöl', 'sonnenblumenöl'] },
  { id: 'vinegar', nameDe: 'Essig / Balsamico', nameEn: 'Vinegar', category: 'Pantry', icon: '🍾', defaultQty: '250 ml' },
  { id: 'coffee', nameDe: 'Kaffee', nameEn: 'Coffee', category: 'Pantry', icon: '☕', defaultQty: '500 g', popular: true, aliases: ['kaffeebohnen', 'espresso'] },
  { id: 'tea', nameDe: 'Tee', nameEn: 'Tea', category: 'Pantry', icon: '🍵', defaultQty: '1 Pkg' },
  { id: 'jam', nameDe: 'Marmelade', nameEn: 'Jam', category: 'Pantry', icon: '🍓', defaultQty: '1 Glas' },
  { id: 'honey', nameDe: 'Honig', nameEn: 'Honey', category: 'Pantry', icon: '🍯', defaultQty: '1 Glas' },
  { id: 'nutella', nameDe: 'Nuss-Nougat-Creme', nameEn: 'Hazelnut Spread', category: 'Pantry', icon: '🍫', defaultQty: '1 Glas', aliases: ['nutella'] },
  { id: 'ketchup', nameDe: 'Ketchup', nameEn: 'Ketchup', category: 'Pantry', icon: '🍅', defaultQty: '1 Flasche', aliases: ['mayonnaise', 'senf'] },
  { id: 'soysauce', nameDe: 'Sojasauce', nameEn: 'Soy Sauce', category: 'Pantry', icon: '🥢', defaultQty: '1 Flasche' },
  { id: 'broth', nameDe: 'Gemüsebrühe', nameEn: 'Vegetable Broth', category: 'Pantry', icon: '🍲', defaultQty: '1 Glas' },
  { id: 'coconut', nameDe: 'Kokosmilch', nameEn: 'Coconut Milk', category: 'Pantry', icon: '🥥', defaultQty: '400 ml' },
  { id: 'beans', nameDe: 'Mais & Bohnen', nameEn: 'Corn & Beans', category: 'Pantry', icon: '🥫', defaultQty: '1 Dose', aliases: ['kichererbsen', 'linsen', 'kidneybohnen'] },
  { id: 'nuts', nameDe: 'Nüsse / Studentenfutter', nameEn: 'Nuts / Trail Mix', category: 'Pantry', icon: '🥜', defaultQty: '200 g' },
  { id: 'chocolate', nameDe: 'Schokolade / Snacks', nameEn: 'Chocolate / Snacks', category: 'Pantry', icon: '🍫', defaultQty: '1 Tafel', aliases: ['chips', 'kekse', 'gummibärchen'] },

  // ── Tiefkühl (Frozen) ──────────────────────────────────────────────────────
  { id: 'fzpizza', nameDe: 'Tiefkühl-Pizza', nameEn: 'Frozen Pizza', category: 'Frozen', icon: '🍕', defaultQty: '2 Stk', popular: true },
  { id: 'fries', nameDe: 'Pommes', nameEn: 'French Fries', category: 'Frozen', icon: '🍟', defaultQty: '750 g' },
  { id: 'fzpeas', nameDe: 'TK-Erbsen / Gemüse', nameEn: 'Frozen Vegetables', category: 'Frozen', icon: '🫛', defaultQty: '500 g', aliases: ['tk-gemüse', 'kaisergemüse'] },
  { id: 'fzspinach', nameDe: 'Rahmspinat (TK)', nameEn: 'Frozen Spinach', category: 'Frozen', icon: '🥬', defaultQty: '450 g' },
  { id: 'fishfingers', nameDe: 'Fischstäbchen', nameEn: 'Fish Fingers', category: 'Frozen', icon: '🐟', defaultQty: '1 Pkg' },
  { id: 'fzberries', nameDe: 'TK-Beerenmix', nameEn: 'Frozen Berries', category: 'Frozen', icon: '🫐', defaultQty: '500 g' },
  { id: 'icecream', nameDe: 'Eis', nameEn: 'Ice Cream', category: 'Frozen', icon: '🍨', defaultQty: '1 Becher' },

  // ── Getränke (Drinks) ──────────────────────────────────────────────────────
  { id: 'water', nameDe: 'Mineralwasser', nameEn: 'Sparkling Water', category: 'Drinks', icon: '💧', defaultQty: '1 Kiste', popular: true, aliases: ['wasser', 'sprudel'] },
  { id: 'applejuice', nameDe: 'Apfelschorle / Saft', nameEn: 'Apple Juice', category: 'Drinks', icon: '🧃', defaultQty: '2 L', popular: true, aliases: ['apfelsaft', 'saft'] },
  { id: 'orangejuice', nameDe: 'Orangensaft', nameEn: 'Orange Juice', category: 'Drinks', icon: '🍊', defaultQty: '1 L' },
  { id: 'cola', nameDe: 'Cola / Limo', nameEn: 'Soda / Cola', category: 'Drinks', icon: '🥤', defaultQty: '1 Flasche', aliases: ['spezi', 'fanta', 'sprite'] },
  { id: 'cocoa', nameDe: 'Kakao', nameEn: 'Cocoa', category: 'Drinks', icon: '🍫', defaultQty: '1 Pkg' },
  { id: 'beer', nameDe: 'Bier', nameEn: 'Beer', category: 'Drinks', icon: '🍺', defaultQty: '6er Pack' },
  { id: 'wine', nameDe: 'Wein', nameEn: 'Wine', category: 'Drinks', icon: '🍷', defaultQty: '1 Flasche' },

  // ── Haushalt & Drogerie (Household) ────────────────────────────────────────
  { id: 'toiletpaper', nameDe: 'Toilettenpapier', nameEn: 'Toilet Paper', category: 'Household', icon: '🧻', defaultQty: '1 Pkg', popular: true, aliases: ['klopapier'] },
  { id: 'kitchentowel', nameDe: 'Küchenrolle', nameEn: 'Paper Towels', category: 'Household', icon: '🧻', defaultQty: '1 Pkg', popular: true, aliases: ['zewa'] },
  { id: 'dishsoap', nameDe: 'Spülmittel', nameEn: 'Dish Soap', category: 'Household', icon: '🫧', defaultQty: '1 Flasche' },
  { id: 'dishtabs', nameDe: 'Spülmaschinentabs', nameEn: 'Dishwasher Tabs', category: 'Household', icon: '🧼', defaultQty: '1 Pkg', popular: true },
  { id: 'laundry', nameDe: 'Waschmittel', nameEn: 'Laundry Detergent', category: 'Household', icon: '🧺', defaultQty: '1 Pkg' },
  { id: 'trashbags', nameDe: 'Müllbeutel', nameEn: 'Trash Bags', category: 'Household', icon: '🗑️', defaultQty: '1 Rolle' },
  { id: 'bakingpaper', nameDe: 'Backpapier', nameEn: 'Baking Paper', category: 'Household', icon: '📜', defaultQty: '1 Rolle' },
  { id: 'foil', nameDe: 'Alu- / Frischhaltefolie', nameEn: 'Foil / Cling Wrap', category: 'Household', icon: '🎞️', defaultQty: '1 Rolle' },
  { id: 'toothpaste', nameDe: 'Zahnpasta', nameEn: 'Toothpaste', category: 'Household', icon: '🪥', defaultQty: '1 Tube' },
  { id: 'shampoo', nameDe: 'Shampoo & Duschgel', nameEn: 'Shampoo & Body Wash', category: 'Household', icon: '🧴', defaultQty: '1 Flasche', aliases: ['duschgel', 'seife'] },
  { id: 'tissues', nameDe: 'Taschentücher', nameEn: 'Tissues', category: 'Household', icon: '🤧', defaultQty: '1 Pkg' },
  { id: 'sponges', nameDe: 'Schwämme & Tücher', nameEn: 'Sponges', category: 'Household', icon: '🧽', defaultQty: '1 Pkg' },
];

/** Match an arbitrary item name (e.g. from Chefkoch or free typing) to the best supermarket category. */
export function inferCategoryFromName(rawName: string): ShoppingCategory {
  const lower = rawName.trim().toLowerCase();
  if (!lower) return 'Other';

  for (const item of FOOD_CATALOG) {
    if (
      lower.includes(item.nameDe.toLowerCase()) ||
      lower.includes(item.nameEn.toLowerCase()) ||
      item.aliases?.some((a) => lower.includes(a))
    ) {
      return item.category;
    }
  }

  if (/(salat|obst|gemüse|beeren|apfel|tomate|zwiebel|kartoffel|möhre|karotte|paprika|gurke|kräuter|kohl|pilz)/i.test(lower)) {
    return 'Produce';
  }
  if (/(milch|käse|butter|joghurt|quark|sahne|ei\b|eier|schmand|frischkäse|mozzarella|parmesan)/i.test(lower)) {
    return 'Dairy';
  }
  if (/(brot|brötchen|toast|baguette|teig|brezel|croissant|wrap|tortilla)/i.test(lower)) {
    return 'Bakery';
  }
  if (/(fleisch|wurst|schinken|salami|hähnchen|pute|rind|schwein|lachs|fisch|thunfisch|tofu|hack)/i.test(lower)) {
    return 'Meat';
  }
  if (/(tiefkühl|tk-|pommes|eis\b|fischstäbchen)/i.test(lower)) {
    return 'Frozen';
  }
  if (/(wasser|saft|schorle|cola|limo|bier|wein|kakao|eistee)/i.test(lower)) {
    return 'Drinks';
  }
  if (/(papier|rolle|spül|wasch|müll|seife|shampoo|zahnpasta|reiniger|tücher|folie|schwamm)/i.test(lower)) {
    return 'Household';
  }
  return 'Pantry';
}

export function findCatalogMatch(rawName: string): FoodCatalogItem | undefined {
  const lower = rawName.trim().toLowerCase();
  if (!lower) return undefined;
  return FOOD_CATALOG.find(
    (item) =>
      item.nameDe.toLowerCase() === lower ||
      item.nameEn.toLowerCase() === lower ||
      item.aliases?.some((a) => a === lower)
  );
}
