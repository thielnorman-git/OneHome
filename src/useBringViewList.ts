import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ShoppingItem } from '@shared/types';
import {
  addBringViewItemsApi,
  checkBringViewItemApi,
  deleteBringViewItemApi,
  fetchBringViewItemsApi,
  fetchBringViewListsApi,
} from './api';
import { inferCategoryFromName } from './data/foodCatalog';

const STORAGE_PREFIX = 'onehome_bring_view_list:';

interface Options {
  /** `canViewOtherBringLists` AND Bring! connected. */
  enabled: boolean;
  /** Profile the choice belongs to; stored on this device only. */
  ownerKey: string;
  /** `settings.bring.listUuid`: the household list, never changed from here. */
  familyListUuid?: string;
  lang: string;
}

function readChoice(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
}

function writeChoice(key: string, listUuid: string): void {
  try {
    if (listUuid) window.localStorage.setItem(key, listUuid);
    else window.localStorage.removeItem(key);
  } catch {
    // Storage blocked (private mode): the choice then lasts until reload
  }
}

/**
 * An admin's own view of another Bring! list. `listUuid` is empty while the household list is shown;
 * that list keeps running through the hub data and reconcile as for everybody else.
 */
export function useBringViewList({ enabled, ownerKey, familyListUuid, lang }: Options) {
  const storageKey = `${STORAGE_PREFIX}${ownerKey}`;
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [lists, setLists] = useState<Array<{ listUuid: string; name: string }>>([]);
  const [loaded, setLoaded] = useState<{ listUuid: string; items: ShoppingItem[] } | null>(null);
  const [error, setError] = useState('');
  const [listError, setListError] = useState('');

  const choice = choices[storageKey] ?? readChoice(storageKey);
  const listUuid = enabled && choice && choice !== familyListUuid ? choice : '';

  const select = useCallback(
    (next: string) => {
      writeChoice(storageKey, next);
      setChoices((prev) => ({ ...prev, [storageKey]: next }));
      setError('');
    },
    [storageKey]
  );

  const failureText =
    lang === 'de' ? 'Bring! ist gerade nicht erreichbar.' : 'Bring! is not reachable right now.';

  const reloadLists = useCallback(async () => {
    try {
      const res = await fetchBringViewListsApi();
      if (res.ok) setLists(res.lists ?? []);
      setListError(res.ok ? '' : res.error || failureText);
    } catch {
      setListError(failureText);
    }
  }, [failureText]);

  useEffect(() => {
    if (enabled) void reloadLists();
  }, [enabled, reloadLists]);

  // A stored list that no longer exists in the account falls back to the household list
  useEffect(() => {
    if (!listUuid || !lists.length || lists.some((l) => l.listUuid === listUuid)) return;
    select('');
    setError(
      lang === 'de'
        ? 'Die gewählte Bring!-Liste gibt es nicht mehr. Du siehst wieder die Familienliste.'
        : 'The selected Bring! list no longer exists. Showing the household list again.'
    );
  }, [listUuid, lists, select, lang]);

  const fetchItems = useCallback(async (): Promise<string> => {
    if (!listUuid) return '';
    try {
      const res = await fetchBringViewItemsApi(listUuid);
      if (!res.ok) return res.error || failureText;
      const items = (res.items ?? []).map<ShoppingItem>((item) => ({
        id: `bring-view-${item.name}`,
        name: item.name,
        quantity: item.specification || undefined,
        category: inferCategoryFromName(item.name),
        checked: false,
        addedAt: '',
      }));
      setLoaded({ listUuid, items });
      return '';
    } catch {
      return failureText;
    }
  }, [listUuid, failureText]);

  const reload = useCallback(async () => {
    setError(await fetchItems());
  }, [fetchItems]);

  useEffect(() => {
    if (!listUuid) return;
    void reload();
    const timer = window.setInterval(() => void reload(), 60_000);
    return () => window.clearInterval(timer);
  }, [listUuid, reload]);

  /** Runs a change and reloads, keeping the change's error visible. */
  const change = async (request: () => Promise<{ ok: boolean; error?: string }>): Promise<boolean> => {
    let failed = '';
    try {
      const res = await request();
      if (!res.ok) failed = res.error || failureText;
    } catch {
      failed = failureText;
    }
    const reloadError = await fetchItems();
    setError(failed || reloadError);
    return !failed;
  };

  const items = useMemo(() => (loaded && loaded.listUuid === listUuid ? loaded.items : []), [loaded, listUuid]);

  return {
    listUuid,
    lists,
    items,
    error: error || listError,
    loading: Boolean(listUuid) && loaded?.listUuid !== listUuid && !error,
    select,
    reload,
    reloadLists,
    add: (next: Array<{ name: string; quantity?: string }>) =>
      change(() =>
        addBringViewItemsApi(
          listUuid,
          next.map(({ name, quantity }) => ({ name, quantity }))
        )
      ),
    checkOff: (name: string) => change(() => checkBringViewItemApi(listUuid, name)),
    remove: (name: string) => change(() => deleteBringViewItemApi(listUuid, name)),
  };
}
