import crypto from 'node:crypto';
import express from 'express';
import type { FamilyProfile, ShoppingCategory, ShoppingItem, ShoppingSuggestion } from '../../shared/types.js';
import { canReviewShoppingSuggestions, canSuggestShopping } from '../../shared/profilePermissions.js';
import { extractRequestSession, type SessionAuth } from '../profileStore.js';
import {
  addShoppingDecision,
  loadShoppingDecisions,
  loadShoppingSuggestions,
  saveShoppingSuggestions,
} from '../shoppingSuggestionsStore.js';
import { reviewerName } from '../lib/todoRules.js';
import { inferBringItemCategory } from '../recipesBring.js';

const MAX_NAME = 80;
const MAX_QUANTITY = 40;
const MAX_OPEN_PER_PROFILE = 30;

const CATEGORIES: Record<ShoppingCategory, true> = {
  Produce: true,
  Dairy: true,
  Bakery: true,
  Meat: true,
  Pantry: true,
  Frozen: true,
  Drinks: true,
  Household: true,
  Other: true,
};

/** A client value outside the known list is dropped. */
function cleanCategory(value: unknown): ShoppingCategory | undefined {
  return typeof value === 'string' && Object.hasOwn(CATEGORIES, value) ? (value as ShoppingCategory) : undefined;
}

export interface HouseholdListResult {
  shoppingList: ShoppingItem[];
  /** Missing while Bring! is not connected. */
  bring?: { ok: boolean; error?: string };
}

interface Deps {
  getProfiles: () => FamilyProfile[];
  sessionAuth: SessionAuth;
  /** Adds an approved item to the household list and syncs it to Bring!. */
  addToHouseholdList: (item: ShoppingItem) => Promise<HouseholdListResult>;
  /** Tells open clients that suggestions or the list changed. */
  notifyChanged: () => void;
}

function cleanText(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, max) : '';
}

/**
 * Shopping suggestions of child (`member`) profiles. They never reach the household list or Bring!
 * until a parent or admin approves them. Author and time come from the server session only.
 */
export function createShoppingSuggestionsRouter({
  getProfiles,
  sessionAuth,
  addToHouseholdList,
  notifyChanged,
}: Deps) {
  const router = express.Router();

  // Express 4 does not catch rejected handlers (e.g. an unreadable suggestions file)
  const handle =
    (fn: (req: express.Request, res: express.Response) => Promise<void>): express.RequestHandler =>
    (req, res, next) => {
      fn(req, res).catch(next);
    };

  /** Signed-in caller with its rights; answers 403 and returns null for guests. */
  const caller = (req: express.Request, res: express.Response) => {
    const session = extractRequestSession(req, getProfiles(), sessionAuth);
    const reviewer = canReviewShoppingSuggestions(session.profile, session.isAdmin);
    if (!reviewer && !session.profile) {
      res.status(403).json({ ok: false, error: 'Forbidden: sign in to a profile first.' });
      return null;
    }
    return { profile: session.profile, reviewer };
  };

  /** Reviewers see everything, everyone else only the own suggestions. */
  const visibleTo = (all: ShoppingSuggestion[], who: { profile: FamilyProfile | null; reviewer: boolean }) =>
    who.reviewer ? [...all] : all.filter((s) => s.profileId === who.profile?.id);

  /** The visible suggestions and, for a child, what was decided about the own ones. */
  const answer = async (all: ShoppingSuggestion[], who: { profile: FamilyProfile | null; reviewer: boolean }) => ({
    ok: true,
    suggestions: visibleTo(all, who),
    decisions: who.reviewer || !who.profile ? [] : await loadShoppingDecisions(who.profile.id),
  });

  const decide = (
    suggestion: ShoppingSuggestion,
    status: 'approved' | 'rejected',
    profile: FamilyProfile | null,
    listedAs?: string
  ) =>
    addShoppingDecision({
      id: suggestion.id,
      name: suggestion.name,
      listedAs,
      profileId: suggestion.profileId,
      status,
      at: new Date().toISOString(),
      byName: reviewerName(profile),
    });

  router.get('/api/shopping-suggestions', handle(async (req, res) => {
    const who = caller(req, res);
    if (!who) return;
    res.json(await answer(await loadShoppingSuggestions(), who));
  }));

  router.post('/api/shopping-suggestions', handle(async (req, res) => {
    const who = caller(req, res);
    if (!who) return;
    const { profile } = who;
    if (!profile || !canSuggestShopping(profile)) {
      res.status(403).json({ ok: false, error: 'Forbidden: this profile cannot suggest shopping items.' });
      return;
    }
    const body = (req.body ?? {}) as { name?: unknown; quantity?: unknown; category?: unknown };
    const name = cleanText(body.name, MAX_NAME);
    if (!name) {
      res.status(400).json({ ok: false, error: 'Item name is required.' });
      return;
    }
    const all = await loadShoppingSuggestions();
    const own = all.filter((s) => s.profileId === profile.id);
    if (!own.some((s) => s.name.toLowerCase() === name.toLowerCase())) {
      if (own.length >= MAX_OPEN_PER_PROFILE) {
        res.status(409).json({ ok: false, error: 'Too many open suggestions.' });
        return;
      }
      all.push({
        id: crypto.randomUUID(),
        name,
        quantity: cleanText(body.quantity, MAX_QUANTITY) || undefined,
        category: cleanCategory(body.category),
        profileId: profile.id,
        profileName: profile.displayName || profile.name,
        createdAt: new Date().toISOString(),
      });
      await saveShoppingSuggestions();
      notifyChanged();
    }
    res.json(await answer(all, who));
  }));

  /** Withdraw (own suggestion) or reject (parent/admin). */
  router.delete('/api/shopping-suggestions/:id', handle(async (req, res) => {
    const who = caller(req, res);
    if (!who) return;
    const all = await loadShoppingSuggestions();
    const index = all.findIndex((s) => s.id === req.params.id);
    // Somebody else's suggestion looks like a missing one to non-reviewers
    if (index < 0 || (!who.reviewer && all[index].profileId !== who.profile?.id)) {
      res.status(404).json({ ok: false, error: 'Suggestion not found.' });
      return;
    }
    const [removed] = all.splice(index, 1);
    // Withdrawing an own suggestion is no decision
    if (who.reviewer) await decide(removed, 'rejected', who.profile);
    await saveShoppingSuggestions();
    notifyChanged();
    res.json(await answer(all, who));
  }));

  router.post('/api/shopping-suggestions/:id/approve', handle(async (req, res) => {
    const who = caller(req, res);
    if (!who) return;
    if (!who.reviewer) {
      res.status(403).json({ ok: false, error: 'Forbidden: only parents and admins approve suggestions.' });
      return;
    }
    const all = await loadShoppingSuggestions();
    const index = all.findIndex((s) => s.id === req.params.id);
    if (index < 0) {
      res.status(404).json({ ok: false, error: 'Suggestion not found.' });
      return;
    }
    const body = (req.body ?? {}) as { name?: unknown; quantity?: unknown };
    // Claim it before any await, so a second click or device cannot approve it again
    const [suggestion] = all.splice(index, 1);
    const name = cleanText(body.name, MAX_NAME) || suggestion.name;
    const quantity =
      body.quantity === undefined ? suggestion.quantity : cleanText(body.quantity, MAX_QUANTITY) || undefined;
    let result: HouseholdListResult;
    try {
      result = await addToHouseholdList({
        id: `shop-${suggestion.id}`,
        name,
        quantity,
        // A renamed item may belong elsewhere
        category: (name === suggestion.name && suggestion.category) || inferBringItemCategory(name),
        checked: false,
        addedAt: new Date().toISOString(),
        syncedWithBring: false,
        createdByProfileId: suggestion.profileId,
        createdByName: suggestion.profileName,
      });
    } catch (err) {
      all.splice(index, 0, suggestion);
      throw err;
    }
    await decide(suggestion, 'approved', who.profile, name === suggestion.name ? undefined : name);
    await saveShoppingSuggestions();
    notifyChanged();
    res.json({ ...(await answer(all, who)), ...result });
  }));

  return router;
}
