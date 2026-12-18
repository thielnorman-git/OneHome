import { useRef } from 'react';
import { stableTimerOrder, type KitchenTimer, type KitchenTimerOrder } from '@shared/kitchenTimer';

/** The timers in an order that does not change while one of them is operated. */
export function useStableTimerOrder(timers: KitchenTimer[], nowMs: number): KitchenTimer[] {
  const order = useRef<KitchenTimerOrder | null>(null);
  order.current = stableTimerOrder(order.current, timers, nowMs);
  const byId = new Map(timers.map((t) => [t.id, t]));
  return order.current.ids.map((id) => byId.get(id)!);
}
