import { useEffect, useMemo, useState } from 'react';
import { Package, ShoppingCart } from 'lucide-react';
import type { BringSettings, FamilyProfile, HubData, PantryItem } from '@shared/types';
import { ShoppingListView } from './ShoppingListView';
import { InventoryView, computeFreshness } from './InventoryView';
import { useI18n } from '../i18n';
import { canEditDomain } from '@shared/profilePermissions';

export type PantryShoppingSubTab = 'shopping' | 'inventory';

interface PantryShoppingViewProps {
  hub: HubData;
  bring?: BringSettings;
  /** Server-computed Bring! connection status (`configuredSecrets.bringConnected`). */
  bringConnected: boolean;
  /** Verified admin session (from App state). */
  isAdmin: boolean;
  activeProfile?: FamilyProfile | null;
  pantryItems: PantryItem[];
  canViewShopping: boolean;
  canViewInventory: boolean;
  initialSubTab?: PantryShoppingSubTab;
  onSaveHub: (next: Partial<HubData>) => Promise<void>;
  /** Applies server-side Bring! sync results to local state without re-saving them. */
  onShoppingSynced: (patch: Pick<HubData, 'shoppingList'> & Partial<Pick<HubData, 'inventory'>>) => void;
  onBringSettingsChanged?: (nextBring: BringSettings, connected: boolean) => void;
  onPantryChanged: (next: PantryItem[]) => void;
  onOpenEditRecipe?: (recipe: import('@shared/types').MealRecipe) => void;
}

function readInitialSubTab(
  initialSubTab: PantryShoppingSubTab | undefined,
  canViewShopping: boolean,
  canViewInventory: boolean
): PantryShoppingSubTab {
  if (typeof window !== 'undefined') {
    const param = new URLSearchParams(window.location.search).get('tab');
    if (param === 'inventory' && canViewInventory) return 'inventory';
    if (param === 'shopping' && canViewShopping) return 'shopping';
  }
  if (initialSubTab === 'inventory' && canViewInventory) return 'inventory';
  if (initialSubTab === 'shopping' && canViewShopping) return 'shopping';
  return canViewShopping ? 'shopping' : 'inventory';
}

export function PantryShoppingView({
  hub,
  bring,
  bringConnected,
  isAdmin,
  activeProfile,
  pantryItems,
  canViewShopping,
  canViewInventory,
  initialSubTab,
  onSaveHub,
  onShoppingSynced,
  onBringSettingsChanged,
  onPantryChanged,
  onOpenEditRecipe,
}: PantryShoppingViewProps) {
  const { lang } = useI18n();
  const canEditInventory = canEditDomain(activeProfile, isAdmin, 'inventory');
  const [subTab, setSubTab] = useState<PantryShoppingSubTab>(() =>
    readInitialSubTab(initialSubTab, canViewShopping, canViewInventory)
  );

  // Respect explicit initialSubTab updates (e.g. from dashboard widget links)
  useEffect(() => {
    if (initialSubTab === 'inventory' && canViewInventory) setSubTab('inventory');
    else if (initialSubTab === 'shopping' && canViewShopping) setSubTab('shopping');
  }, [initialSubTab, canViewShopping, canViewInventory]);

  // Keep subTab valid if role permissions change
  useEffect(() => {
    if (subTab === 'shopping' && !canViewShopping && canViewInventory) {
      setSubTab('inventory');
    } else if (subTab === 'inventory' && !canViewInventory && canViewShopping) {
      setSubTab('shopping');
    }
  }, [subTab, canViewShopping, canViewInventory]);

  const selectSubTab = (next: PantryShoppingSubTab) => {
    setSubTab(next);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('tab', next);
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
  };

  const openShoppingCount = useMemo(
    () => (hub.shoppingList ?? []).filter((i) => !i.checked).length,
    [hub.shoppingList]
  );

  const redPantryCount = useMemo(
    () => pantryItems.filter((item) => computeFreshness(item).status === 'red').length,
    [pantryItems]
  );

  return (
    <div className="space-y-4">
      {/* Unified 2-Tab Sub-Navigation: Einkaufsliste | Warenbestand */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label={lang === 'de' ? 'Vorräte & Einkauf' : 'Pantry & Shopping'}
          className="inline-flex rounded-2xl border border-slate-800 bg-slate-950/90 p-1"
        >
          {canViewShopping && (
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'shopping'}
              onClick={() => selectSubTab('shopping')}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition ${
                subTab === 'shopping'
                  ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <ShoppingCart className="h-4 w-4" />
              <span>{lang === 'de' ? 'Einkaufsliste' : 'Shopping List'}</span>
              {openShoppingCount > 0 && (
                <span className="rounded-md bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 tabular-nums">
                  {openShoppingCount}
                </span>
              )}
            </button>
          )}

          {canViewInventory && (
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'inventory'}
              onClick={() => selectSubTab('inventory')}
              className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition ${
                subTab === 'inventory'
                  ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/40'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Package className="h-4 w-4" />
              <span>{lang === 'de' ? 'Warenbestand' : 'Pantry / Stock'}</span>
              {redPantryCount > 0 && (
                <span
                  title={
                    lang === 'de'
                      ? `${redPantryCount} Artikel bald verbrauchen`
                      : `${redPantryCount} item(s) to use soon`
                  }
                  className="rounded-full bg-rose-500/25 px-1.5 py-0.5 font-mono text-[10px] font-bold text-rose-300 ring-1 ring-rose-500/40 tabular-nums"
                >
                  {redPantryCount}
                </span>
              )}
            </button>
          )}
        </div>
      </div>

      {subTab === 'shopping' && canViewShopping && (
        <ShoppingListView
          hub={hub}
          bring={bring}
          bringConnected={bringConnected}
          isAdmin={isAdmin}
          canEditInventory={canEditInventory}
          activeProfile={activeProfile}
          onSaveHub={onSaveHub}
          onShoppingSynced={onShoppingSynced}
          onBringSettingsChanged={onBringSettingsChanged}
          onPantryChanged={onPantryChanged}
          onOpenEditRecipe={onOpenEditRecipe}
        />
      )}

      {subTab === 'inventory' && canViewInventory && (
        <InventoryView
          items={pantryItems}
          canEdit={canEditInventory}
          onItemsChanged={onPantryChanged}
        />
      )}
    </div>
  );
}
