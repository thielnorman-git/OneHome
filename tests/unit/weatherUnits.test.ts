import { describe, expect, it } from 'vitest';
import type { WeatherForecastData } from '../../shared/types';
import { convertWeatherUnits } from '../../src/weatherUnits';

const base = {
  locationName: 'Berlin',
  units: 'C',
  updatedAt: '2026-01-01T00:00:00.000Z',
  current: { temp: 20, feelsLike: 18, humidity: 50, windKmh: 5, condition: 'Clear', icon: 'sunny', dewPoint: 10 },
  hourly: [{ time: '2026-01-01T10:00', temp: 0, feelsLike: -5, precipProb: 0, precipMm: 0, windKmh: 3, condition: 'Clear', icon: 'sunny' }],
  daily: [{ date: '2026-01-01', minTemp: -10, maxTemp: 100, precipProb: 0, condition: 'Clear', icon: 'sunny' }],
} as unknown as WeatherForecastData;

describe('convertWeatherUnits', () => {
  it('converts every temperature to Fahrenheit and flips the unit', () => {
    const f = convertWeatherUnits(base, 'F');
    expect(f.units).toBe('F');
    expect(f.current.temp).toBe(68);
    expect(f.current.feelsLike).toBe(64);
    expect(f.current.dewPoint).toBe(50);
    expect(f.hourly![0].temp).toBe(32);
    expect(f.hourly![0].feelsLike).toBe(23);
    expect(f.daily[0].minTemp).toBe(14);
    expect(f.daily[0].maxTemp).toBe(212);
  });

  it('leaves the data alone when the unit already matches and never mutates the input', () => {
    expect(convertWeatherUnits(base, 'C')).toBe(base);
    convertWeatherUnits(base, 'F');
    expect(base.current.temp).toBe(20);
  });

  it('round-trips within rounding', () => {
    const back = convertWeatherUnits(convertWeatherUnits(base, 'F'), 'C');
    expect(Math.abs(back.current.temp - 20)).toBeLessThanOrEqual(1);
  });
});