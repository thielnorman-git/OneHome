import { useEffect, useRef, useState } from 'react';
import type { MemberVoucher, TreasureChestConfig } from '@shared/types';
import type { RewardsView } from '@shared/rewardsVisibility';
import { openTreasureChestApi } from './api';
import { playChestFanfare, playChestRattle, unlockChestSound } from './chestSound';

/** A fast answer from the local server must not cut the shaking short. */
export const CHEST_SHAKE_MS = 450;
/** Lid, lock, light and particles before the result covers them. */
const CHEST_BURST_MS = 950;
const HIGHLIGHT_MS = 1500;

export interface ChestReveal {
  chest: TreasureChestConfig;
  voucher: MemberVoucher;
  /** New ledger entry of this opening, lit up after closing */
  ledgerId?: string;
}

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/**
 * Opening a chest: shake until the server has answered, open the lid only for a real prize, then
 * show it. `key` is the chest id, or the bonus chest id for an earned one.
 */
export function useChestOpening({
  onRewards,
  onError,
}: {
  onRewards: (rewards: RewardsView) => void;
  onError: (message?: string) => void;
}) {
  const [opening, setOpening] = useState<{ key: string; open: boolean } | null>(null);
  const [reveal, setReveal] = useState<ChestReveal | null>(null);
  const [burst, setBurst] = useState<{ run: number; x: number; y: number } | null>(null);
  const [highlight, setHighlight] = useState<{ voucherId: string; ledgerId?: string } | null>(null);
  // State arrives too late against a double tap, and every request costs points
  const lock = useRef(false);

  useEffect(() => {
    if (!highlight) return;
    const timer = window.setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [highlight]);

  const openChest = async (chest: TreasureChestConfig, profileId: string, bonusChestId?: string) => {
    if (!profileId || lock.current) return;
    lock.current = true;
    const calm = reducedMotion();
    const key = bonusChestId ?? chest.id;
    unlockChestSound();
    if (!calm) playChestRattle();
    setOpening({ key, open: false });
    try {
      const [res] = await Promise.all([
        // A lost connection must not leave the chest shaking
        openTreasureChestApi({ chestId: chest.id, bonusChestId, profileId }).catch(() => null),
        wait(calm ? 0 : CHEST_SHAKE_MS),
      ]);
      if (!res?.ok || !res.voucher) {
        onError(res?.error);
        return;
      }
      playChestFanfare(chest.tier);
      if (!calm) {
        setOpening({ key, open: true });
        const art = document.querySelector(`[data-chest-key="${CSS.escape(key)}"]`)?.getBoundingClientRect();
        if (art) setBurst((prev) => ({ run: (prev?.run ?? 0) + 1, x: art.left + art.width / 2, y: art.top + art.height / 2 }));
        await wait(CHEST_BURST_MS);
      }
      // Only now: points, inventory and ledger would give the prize away
      if (res.rewards) onRewards(res.rewards);
      const entry = res.rewards?.ledger.find((e) => e.profileId === profileId && e.chestId === chest.id);
      setReveal({ chest, voucher: res.voucher, ledgerId: entry?.id });
    } finally {
      setOpening(null);
      lock.current = false;
    }
  };

  const closeReveal = () => {
    if (reveal) setHighlight({ voucherId: reveal.voucher.id, ledgerId: reveal.ledgerId });
    setReveal(null);
  };

  return { opening, reveal, burst, highlight, openChest, closeReveal, endBurst: () => setBurst(null) };
}
