/** What a thermostat shows and which actions its mode buttons send; shared by the dial and the room cards. */
import type { SmartHomeActionRequest, SmartHomeEntity } from '@shared/types';

export const MIN_TEMP = 5;
export const MAX_TEMP = 30;

export type ClimateAction = (id: string, action: SmartHomeActionRequest) => void;

export function clampTemp(value: number): number {
  return Math.min(MAX_TEMP, Math.max(MIN_TEMP, Math.round(value * 2) / 2));
}

export function climateState(entity: SmartHomeEntity) {
  const targetTemp =
    typeof entity.numericValue === 'number'
      ? Math.min(MAX_TEMP, Math.max(MIN_TEMP, entity.numericValue))
      : 21;
  const currentTemp =
    typeof entity.attributes.currentTemperature === 'number'
      ? entity.attributes.currentTemperature
      : typeof entity.attributes.currentTemp === 'number'
        ? entity.attributes.currentTemp
        : undefined;
  const opMode = String(entity.attributes.operationMode ?? (entity.state === 'off' ? 'OFF' : 'AUTOMATIC')).toUpperCase();
  const isOff = entity.state === 'off' || targetTemp <= MIN_TEMP;
  const isAuto = !isOff && opMode === 'AUTOMATIC';
  const isManualHeat = !isOff && !isAuto;
  const isBoost = entity.attributes.boostMode === true;
  return { targetTemp, currentTemp, isOff, isAuto, isManualHeat, isBoost };
}

export function setClimateMode(entity: SmartHomeEntity, mode: 'auto' | 'heat' | 'off', onAction: ClimateAction) {
  const { isOff } = climateState(entity);
  if (mode === 'auto') {
    onAction(entity.id, { action: 'set_mode', mode: 'AUTOMATIC' });
    if (isOff) onAction(entity.id, { action: 'set_temperature', value: 21 });
  } else if (mode === 'heat') {
    onAction(entity.id, { action: 'set_mode', mode: 'MANUAL' });
    if (isOff) onAction(entity.id, { action: 'set_temperature', value: 21.5 });
  } else {
    onAction(entity.id, { action: 'set_mode', mode: 'MANUAL' });
    onAction(entity.id, { action: 'set_temperature', value: MIN_TEMP });
  }
}

export function toggleBoost(entity: SmartHomeEntity, onAction: ClimateAction) {
  onAction(entity.id, { action: 'set_schedule', schedule: climateState(entity).isBoost ? 'DEFAULT' : 'BOOST' });
}
