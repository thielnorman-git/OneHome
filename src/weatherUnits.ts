import { useEffect, useMemo, useState } from 'react';
import type { WeatherForecastData } from '@shared/types';

/**
 * Persönliche Wetter-Einheit je Gerät (`localStorage`). Die Wetter-Basis (Ort, Einheit des Servers)
 * bleibt im Admincenter; hier wird nur die Anzeige umgerechnet.
 */
export type WeatherUnitChoice = 'default' | 'C' | 'F';

export const WEATHER_UNIT_KEY = 'onehome_weather_unit';
const CHANGE_EVENT = 'oh:weather-unit-changed';

export function loadWeatherUnitChoice(): WeatherUnitChoice {
  try {
    const raw = localStorage.getItem(WEATHER_UNIT_KEY);
    return raw === 'C' || raw === 'F' ? raw : 'default';
  } catch {
    return 'default';
  }
}

export function saveWeatherUnitChoice(choice: WeatherUnitChoice): void {
  try {
    if (choice === 'default') localStorage.removeItem(WEATHER_UNIT_KEY);
    else localStorage.setItem(WEATHER_UNIT_KEY, choice);
  } catch {
    // Speicher nicht verfügbar: die Wahl gilt dann nur bis zum Neuladen nicht
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

const convert = (value: number, from: 'C' | 'F', to: 'C' | 'F'): number => {
  if (from === to) return value;
  const next = from === 'C' ? (value * 9) / 5 + 32 : ((value - 32) * 5) / 9;
  return Math.round(next);
};

/** Rechnet alle Temperaturen der Vorhersage in die gewünschte Einheit um (reine Funktion). */
export function convertWeatherUnits(weather: WeatherForecastData, to: 'C' | 'F'): WeatherForecastData {
  const from = weather.units;
  if (from === to) return weather;
  const c = (v: number) => convert(v, from, to);
  return {
    ...weather,
    units: to,
    current: {
      ...weather.current,
      temp: c(weather.current.temp),
      feelsLike: c(weather.current.feelsLike),
      ...(weather.current.dewPoint !== undefined ? { dewPoint: c(weather.current.dewPoint) } : {}),
    },
    hourly: weather.hourly?.map((h) => ({
      ...h,
      temp: c(h.temp),
      ...(h.feelsLike !== undefined ? { feelsLike: c(h.feelsLike) } : {}),
    })),
    daily: weather.daily.map((d) => ({ ...d, minTemp: c(d.minTemp), maxTemp: c(d.maxTemp) })),
  };
}

/** Die Wahl dieses Geräts, aktuell gehalten (auch wenn „Mein Profil“ sie ändert). */
export function useWeatherUnitChoice(): WeatherUnitChoice {
  const [choice, setChoice] = useState<WeatherUnitChoice>(loadWeatherUnitChoice);
  useEffect(() => {
    const sync = () => setChoice(loadWeatherUnitChoice());
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return choice;
}

/** Vorhersage in der Einheit dieses Geräts (ohne eigene Wahl bleibt die des Servers). */
export function useDeviceWeather(weather: WeatherForecastData | null): WeatherForecastData | null {
  const choice = useWeatherUnitChoice();
  return useMemo(
    () => (weather && choice !== 'default' ? convertWeatherUnits(weather, choice) : weather),
    [weather, choice]
  );
}
