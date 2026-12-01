import fs from 'node:fs/promises';
import path from 'node:path';
import type { HubData } from '../shared/types.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const HUB_FILE = path.join(DATA_DIR, 'hub.json');

export const DEFAULT_HUB_DATA: HubData = {
  mealPlan: [
    { day: 'Monday', breakfast: 'Oatmeal & Berries', lunch: 'Chicken Caesar Wrap', dinner: 'Pasta Pesto', ingredients: ['Oats', 'Berries', 'Pasta', 'Basil Pesto'] },
    { day: 'Tuesday', breakfast: 'Greek Yogurt', lunch: 'Tomato Soup', dinner: 'Stir-Fry Veggies & Rice', ingredients: ['Rice', 'Broccoli', 'Bell Pepper', 'Soy Sauce'] },
    { day: 'Wednesday', breakfast: 'Avocado Toast', lunch: 'Quinoa Salad', dinner: 'Grilled Salmon & Potatoes', ingredients: ['Avocado', 'Bread', 'Salmon', 'Potatoes'] },
    { day: 'Thursday', breakfast: 'Scrambled Eggs', lunch: 'Leftover Salmon Bowl', dinner: 'Homemade Pizza', ingredients: ['Eggs', 'Pizza Dough', 'Mozzarella', 'Tomato Sauce'] },
    { day: 'Friday', breakfast: 'Smoothie Bowl', lunch: 'Mediterranean Sandwich', dinner: 'Taco Night', ingredients: ['Tortillas', 'Ground Beef', 'Salsa', 'Cheese'] },
    { day: 'Saturday', breakfast: 'Pancakes', lunch: 'Caprese Panini', dinner: 'Herb Roast Chicken', ingredients: ['Flour', 'Milk', 'Chicken', 'Rosemary'] },
    { day: 'Sunday', breakfast: 'Croissants & Coffee', lunch: 'Garden Salad', dinner: 'Creamy Mushroom Risotto', ingredients: ['Arborio Rice', 'Mushrooms', 'Parmesan'] },
  ],
  shoppingList: [
    { id: 'shop-1', name: 'Milk', quantity: '2L', category: 'Dairy', checked: false, addedAt: new Date().toISOString() },
    { id: 'shop-2', name: 'Fresh Berries', quantity: '250g', category: 'Produce', checked: false, addedAt: new Date().toISOString() },
    { id: 'shop-3', name: 'Coffee Beans', quantity: '500g', category: 'Pantry', checked: false, addedAt: new Date().toISOString() },
  ],
  mediaPresets: [
    {
      id: 'radio-somafm-groove',
      kind: 'radio',
      title: 'SomaFM Groove Salad',
      subtitle: 'Ambient / Downtempo',
      url: 'https://ice1.somafm.com/groovesalad-128-mp3',
    },
    {
      id: 'radio-somafm-lush',
      kind: 'radio',
      title: 'SomaFM Lush',
      subtitle: 'Electronic & Chill',
      url: 'https://ice1.somafm.com/lush-128-mp3',
    },
    {
      id: 'radio-dlf',
      kind: 'radio',
      title: 'Deutschlandfunk',
      subtitle: 'News & Culture (DE)',
      url: 'https://st01.sslstream.dlf.de/dlf/01/128/mp3/stream.mp3',
    },
    {
      id: 'spotify-lofi',
      kind: 'spotify',
      title: 'Lo-Fi Beats Focus',
      subtitle: 'Spotify Playlist',
      url: 'https://open.spotify.com/playlist/37i9dQZF1DWWQRwui0ExPn',
    },
    {
      id: 'yt-lofi',
      kind: 'youtube',
      title: 'Lofi Girl Radio',
      subtitle: 'YouTube Stream',
      url: 'https://www.youtube.com/watch?v=jfKfPfyJRdk',
    },
  ],
  todoLists: [
    {
      id: 'todo-home',
      name: 'Haushalt',
      color: '#06b6d4',
      items: [
        {
          id: 'task-1',
          title: 'Pflanzen gießen',
          done: false,
          priority: 'normal',
          createdAt: new Date().toISOString(),
        },
        {
          id: 'task-2',
          title: 'Batterien für Thermostate prüfen',
          done: false,
          priority: 'high',
          createdAt: new Date().toISOString(),
        },
      ],
    },
    {
      id: 'todo-family',
      name: 'Familie',
      color: '#10b981',
      items: [],
    },
  ],
  savedRecipes: [
    {
      id: 'rec-pasta-pesto',
      title: 'Cremige Basilikum-Pesto-Pasta',
      servings: '4',
      prepTime: '20 min',
      ingredients: ['400g Spaghetti', '1 Glas Basilikum-Pesto', '200g Kirschtomaten', '60g Parmesan', '30g Pinienkerne'],
      instructions:
        '1. Pasta in reichlich Salzwasser al dente kochen und eine Tasse Kochwasser auffangen.\n2. Pinienkerne in einer trockenen Pfanne goldbraun rösten, Kirschtomaten halbieren.\n3. Nudeln abgießen, mit Pesto, etwas Kochwasser und Tomaten vermengen.\n4. Mit geriebenem Parmesan und Pinienkernen servieren.',
      tags: ['Schnell', 'Vegetarisch'],
    },
  ],
  familyProfiles: [
    {
      id: 'profile-parents',
      name: 'Eltern',
      avatar: '👨‍👩‍👧‍👦',
      color: '#06b6d4',
      role: 'parent',
      permissions: {
        canManageSmartHome: true,
        canEditMeals: true,
        canEditShopping: true,
        canEditTodos: true,
      },
      assignedCalendarIds: [],
      assignedTimetableIds: [],
      assignedTodoListIds: ['todo-home', 'todo-family'],
      mealWishes: ['Cremige Basilikum-Pesto-Pasta'],
    },
    {
      id: 'profile-kids',
      name: 'Kinder',
      avatar: '🧒',
      color: '#f59e0b',
      role: 'child',
      permissions: {
        canManageSmartHome: true,
        canEditMeals: true,
        canEditShopping: true,
        canEditTodos: true,
      },
      assignedCalendarIds: [],
      assignedTimetableIds: [],
      assignedTodoListIds: ['todo-family'],
      mealWishes: ['Pfannkuchen', 'Selbstgemachte Pizza'],
    },
  ],
};

export async function loadHubData(): Promise<HubData> {
  try {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const raw = await fs.readFile(HUB_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<HubData>;
    return {
      mealPlan: Array.isArray(parsed.mealPlan) && parsed.mealPlan.length ? parsed.mealPlan : DEFAULT_HUB_DATA.mealPlan,
      mealCalendar:
        parsed.mealCalendar && typeof parsed.mealCalendar === 'object' ? parsed.mealCalendar : {},
      savedRecipes: Array.isArray(parsed.savedRecipes) ? parsed.savedRecipes : DEFAULT_HUB_DATA.savedRecipes,
      shoppingList: Array.isArray(parsed.shoppingList) ? parsed.shoppingList : DEFAULT_HUB_DATA.shoppingList,
      mediaPresets: Array.isArray(parsed.mediaPresets) && parsed.mediaPresets.length ? parsed.mediaPresets : DEFAULT_HUB_DATA.mediaPresets,
      todoLists: Array.isArray(parsed.todoLists) ? parsed.todoLists : DEFAULT_HUB_DATA.todoLists,
      familyProfiles: Array.isArray(parsed.familyProfiles) && parsed.familyProfiles.length
        ? parsed.familyProfiles
        : DEFAULT_HUB_DATA.familyProfiles,
    };
  } catch {
    return { ...structuredClone(DEFAULT_HUB_DATA), mealCalendar: {} };
  }
}

export async function saveHubData(next: HubData): Promise<HubData> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(HUB_FILE, JSON.stringify(next, null, 2), 'utf8');
  return next;
}
