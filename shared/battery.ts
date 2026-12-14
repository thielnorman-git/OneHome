/**
 * Battery levels and "battery replaced". Bridges keep reporting the old level until the device sends a
 * new one, so a replacement is shown as 100 % on top of the reported value. It ends as soon as the
 * device reports anything else.
 */
import type { SmartHomeEntity } from './types.js';

export interface BatteryReset {
  /** When the user marked the battery as replaced. */
  at: string;
  /** What the device reported at that moment. */
  reportedPct: number | null;
}

const LEVEL_KEYS = ['battery', 'batteryLevel', 'battery_level', 'batteryPct'];

/** Battery level of an entity in percent, or null if it has none. */
export function batteryPercent(entity: SmartHomeEntity): number | null {
  for (const key of LEVEL_KEYS) {
    const value = entity.attributes[key];
    if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
    if (typeof value === 'string' && /^\d+(\.\d+)?%?$/.test(value.trim())) return Math.round(parseFloat(value));
  }
  if (entity.unit === '%' && /batt/i.test(entity.name) && typeof entity.numericValue === 'number') {
    return Math.round(entity.numericValue);
  }
  return entity.attributes.lowBattery === true ? 10 : null;
}

/** One key per physical device: several entities can share one battery. */
export function batteryKeyOf(entity: SmartHomeEntity): string {
  const key = entity.attributes.batteryKey;
  return typeof key === 'string' && key ? key : entity.id;
}

/** A Hue switch or sensor whose own state is its battery level. */
const isBatteryReading = (entity: SmartHomeEntity) =>
  entity.source === 'hue' && entity.domain === 'sensor' && entity.unit === '%';

const withLevel = (entity: SmartHomeEntity, level: number): SmartHomeEntity => ({
  ...entity,
  attributes: {
    ...entity.attributes,
    ...Object.fromEntries(LEVEL_KEYS.filter((key) => key in entity.attributes).map((key) => [key, level])),
    batteryLevel: level,
  },
  ...(isBatteryReading(entity)
    ? { numericValue: level, state: entity.state === 'unavailable' ? entity.state : `${level}%` }
    : {}),
});

/** The entity as the device reported it. */
export function reportedEntity(entity: SmartHomeEntity): SmartHomeEntity {
  if (!entity.attributes.batteryReplacedAt) return entity;
  const { batteryReplacedAt, batteryReported, batteryReportedLow, ...attributes } = entity.attributes;
  const restored = { ...entity, attributes: { ...attributes, lowBattery: batteryReportedLow === true } };
  return typeof batteryReported === 'number' ? withLevel(restored, batteryReported) : restored;
}

function replacedEntity(entity: SmartHomeEntity, reset: BatteryReset): SmartHomeEntity {
  const full = withLevel(entity, 100);
  return {
    ...full,
    attributes: {
      ...full.attributes,
      lowBattery: false,
      batteryReplacedAt: reset.at,
      batteryReported: batteryPercent(entity),
      batteryReportedLow: entity.attributes.lowBattery === true,
    },
  };
}

/**
 * Lays the stored replacements over the entities. `expired` lists the devices that have reported a new
 * value since; an unreachable device without a level says nothing new.
 */
export function applyBatteryResets(
  entities: SmartHomeEntity[],
  resets: Record<string, BatteryReset>
): { entities: SmartHomeEntity[]; expired: string[] } {
  const raw = entities.map(reportedEntity);
  const expired = new Set<string>();
  for (const entity of raw) {
    const reset = resets[batteryKeyOf(entity)];
    if (!reset) continue;
    const level = batteryPercent(entity);
    const isNew = level === null ? entity.attributes.reachable !== false : level !== reset.reportedPct;
    if (isNew) expired.add(batteryKeyOf(entity));
  }
  return {
    entities: raw.map((entity) => {
      const key = batteryKeyOf(entity);
      const reset = resets[key];
      return reset && !expired.has(key) && batteryPercent(entity) !== null ? replacedEntity(entity, reset) : entity;
    }),
    expired: [...expired],
  };
}
