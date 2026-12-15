/**
 * Test instances only: `ONEHOME_SEED_SMARTHOME_FILE` names a JSON file `{ smartHome, hueScenes }` whose
 * entries are added to the Smart Home snapshot, so views can be checked without a Hue bridge or a
 * Bosch controller. Without the variable nothing changes. Never set it on a productive instance.
 */
import { readFileSync } from 'node:fs';
import type { HueScene, SmartHomeActionRequest, SmartHomeEntity } from '../../shared/types.js';

export interface SmartHomeSeed {
  smartHome: SmartHomeEntity[];
  hueScenes: HueScene[];
}

let cached: { file: string; seed: SmartHomeSeed } | null = null;

export function loadSmartHomeSeed(): SmartHomeSeed | null {
  const file = process.env.ONEHOME_SEED_SMARTHOME_FILE?.trim();
  if (!file) return null;
  if (cached?.file === file) return cached.seed;
  const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<SmartHomeSeed>;
  const seed: SmartHomeSeed = {
    smartHome: Array.isArray(raw.smartHome) ? raw.smartHome : [],
    hueScenes: Array.isArray(raw.hueScenes) ? raw.hueScenes : [],
  };
  cached = { file, seed };
  console.log(
    `[seed] Smart Home test data from ${file}: ${seed.smartHome.length} entities, ${seed.hueScenes.length} scenes`
  );
  return seed;
}

/** True for entities that come from the seed file; they have no device behind them. */
export function isSeedEntity(id: string): boolean {
  return loadSmartHomeSeed()?.smartHome.some((e) => e.id === id) ?? false;
}

export function isSeedScene(id: string): boolean {
  return loadSmartHomeSeed()?.hueScenes.some((s) => s.id === id) ?? false;
}

/** What a seeded device would answer: the command is accepted and the new state is derived from it. */
export function simulateSeedAction(
  entity: SmartHomeEntity,
  req: SmartHomeActionRequest
): { ok: boolean; newState?: string; newNumericValue?: number; error?: string } {
  const turnOn = req.action === 'turn_on' || (req.action === 'toggle' && entity.state !== 'on');
  switch (req.action) {
    case 'set_brightness':
      return { ok: true, newState: (req.value ?? 0) > 0 ? 'on' : 'off', newNumericValue: req.value };
    case 'set_position':
      return { ok: true, newState: (req.value ?? 0) > 0 ? 'open' : 'closed', newNumericValue: req.value };
    case 'set_temperature':
      return { ok: true, newState: 'heat', newNumericValue: req.value };
    case 'set_color':
    case 'set_color_temp':
    case 'set_effect':
      return { ok: true, newState: 'on' };
    case 'set_mode':
    case 'set_schedule':
    case 'set_calibration':
      return { ok: true, newState: entity.state };
    case 'activate_scene':
      return { ok: true, newState: 'on' };
    default:
      return entity.domain === 'climate'
        ? { ok: true, newState: turnOn ? 'heat' : 'off' }
        : { ok: true, newState: turnOn ? 'on' : 'off' };
  }
}