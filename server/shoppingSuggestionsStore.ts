import fs from 'node:fs/promises';
import path from 'node:path';
import type { ShoppingSuggestion } from '../shared/types.js';
import { getDataDir } from './dataDir.js';
import { writeJsonAtomic } from './atomicFile.js';

const SUGGESTIONS_FILE = path.join(getDataDir(), 'shopping-suggestions.json');

let cache: Promise<ShoppingSuggestion[]> | null = null;

async function readFromDisk(): Promise<ShoppingSuggestion[]> {
  try {
    const parsed = JSON.parse(await fs.readFile(SUGGESTIONS_FILE, 'utf8')) as { suggestions?: ShoppingSuggestion[] };
    return Array.isArray(parsed.suggestions) ? parsed.suggestions : [];
  } catch (err) {
    // A broken file must not be overwritten with an empty list: only "not there yet" starts empty
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw err;
  }
}

/** Open suggestions, oldest first. The returned array is the live list. */
export function loadShoppingSuggestions(): Promise<ShoppingSuggestion[]> {
  cache ??= readFromDisk().catch((err) => {
    cache = null;
    throw err;
  });
  return cache;
}

/** Persists the live list after a synchronous change to it. */
export async function saveShoppingSuggestions(): Promise<void> {
  await writeJsonAtomic(SUGGESTIONS_FILE, { suggestions: await loadShoppingSuggestions() });
}
