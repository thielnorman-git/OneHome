import { describe, expect, it } from 'vitest';
import { readableDeviceName } from '../../shared/deviceName.js';

describe('device names', () => {
  it('shows the room instead of a technical placeholder', () => {
    expect(readableDeviceName('-RoomClimateControl-', 'Kinderzimmer Florian')).toBe('Kinderzimmer Florian');
  });

  it('keeps real names, also with dashes', () => {
    expect(readableDeviceName('Heizkörper links', 'Wohnzimmer')).toBe('Heizkörper links');
    expect(readableDeviceName('Thermostat - Fenster', 'Bad')).toBe('Thermostat - Fenster');
  });
});
