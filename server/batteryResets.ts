/** Stored "battery replaced" marks, keyed by device (see `shared/battery.ts`). */
import { applyBatteryResets, type BatteryReset } from '../shared/battery.js';
import type { SmartHomeEntity } from '../shared/types.js';
import { openDatabase } from './db/connection.js';
import { getValue, setValue } from './db/repo.js';

const KEY = 'smartHome.batteryResets';

const read = (): Record<string, BatteryReset> => getValue(openDatabase(), KEY) ?? {};

export function setBatteryReset(device: string, reset: BatteryReset | null): void {
  const resets = read();
  if (reset) resets[device] = reset;
  else delete resets[device];
  setValue(openDatabase(), KEY, resets);
}

/** Applies the marks to freshly read or shown entities and drops those the device has overtaken. */
export function applyStoredBatteryResets(entities: SmartHomeEntity[]): SmartHomeEntity[] {
  const result = applyBatteryResets(entities, read());
  for (const device of result.expired) setBatteryReset(device, null);
  return result.entities;
}
