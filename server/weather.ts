import type { WeatherForecastData, WeatherSettings } from '../shared/types.js';
import { logEvent } from './logger.js';

interface OpenMeteoResponse {
  current?: {
    temperature_2m?: number;
    apparent_temperature?: number;
    relative_humidity_2m?: number;
    wind_speed_10m?: number;
    weather_code?: number;
  };
  daily?: {
    time?: string[];
    weather_code?: number[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    precipitation_probability_max?: number[];
  };
}

const WMO_LABELS: Record<number, { label: string; icon: WeatherForecastData['current']['icon'] }> = {
  0: { label: 'Clear Sky', icon: 'sun' },
  1: { label: 'Mainly Clear', icon: 'sun' },
  2: { label: 'Partly Cloudy', icon: 'partly_cloudy' },
  3: { label: 'Overcast', icon: 'cloud' },
  45: { label: 'Fog', icon: 'fog' },
  48: { label: 'Rime Fog', icon: 'fog' },
  51: { label: 'Light Drizzle', icon: 'rain' },
  53: { label: 'Drizzle', icon: 'rain' },
  55: { label: 'Dense Drizzle', icon: 'rain' },
  61: { label: 'Light Rain', icon: 'rain' },
  63: { label: 'Rain', icon: 'rain' },
  65: { label: 'Heavy Rain', icon: 'rain' },
  71: { label: 'Light Snow', icon: 'snow' },
  73: { label: 'Snow', icon: 'snow' },
  75: { label: 'Heavy Snow', icon: 'snow' },
  80: { label: 'Rain Showers', icon: 'rain' },
  81: { label: 'Showers', icon: 'rain' },
  82: { label: 'Heavy Showers', icon: 'rain' },
  95: { label: 'Thunderstorm', icon: 'storm' },
  96: { label: 'Thunderstorm & Hail', icon: 'storm' },
  99: { label: 'Severe Storm', icon: 'storm' },
};

function decodeWmo(code = 0): { label: string; icon: WeatherForecastData['current']['icon'] } {
  return WMO_LABELS[code] ?? { label: 'Cloudy', icon: 'cloud' };
}

let cache: { key: string; fetchedAt: number; data: WeatherForecastData } | null = null;

export async function fetchWeatherForecast(cfg: WeatherSettings, force = false): Promise<WeatherForecastData | null> {
  if (!cfg.enabled) return null;

  const key = `${cfg.latitude.toFixed(3)},${cfg.longitude.toFixed(3)},${cfg.units}`;
  if (!force && cache && cache.key === key && Date.now() - cache.fetchedAt < 10 * 60 * 1000) {
    return cache.data;
  }

  try {
    const unitParam = cfg.units === 'F' ? '&temperature_unit=fahrenheit' : '';
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${cfg.latitude}&longitude=${cfg.longitude}` +
      `&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=6${unitParam}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);

    if (!res.ok) {
      logEvent('warn', 'weather', `Open-Meteo returned HTTP ${res.status}`);
      return cache?.data ?? null;
    }

    const json = (await res.json()) as OpenMeteoResponse;
    const cur = json.current ?? {};
    const curWmo = decodeWmo(cur.weather_code);
    const times = json.daily?.time ?? [];
    const daily = times.map((date, idx) => {
      const wmo = decodeWmo(json.daily?.weather_code?.[idx]);
      return {
        date,
        minTemp: Math.round(json.daily?.temperature_2m_min?.[idx] ?? 0),
        maxTemp: Math.round(json.daily?.temperature_2m_max?.[idx] ?? 0),
        precipProb: Math.round(json.daily?.precipitation_probability_max?.[idx] ?? 0),
        condition: wmo.label,
        icon: wmo.icon,
      };
    });

    const data: WeatherForecastData = {
      locationName: cfg.locationName || 'Home',
      units: cfg.units,
      updatedAt: new Date().toISOString(),
      current: {
        temp: Math.round(cur.temperature_2m ?? 0),
        feelsLike: Math.round(cur.apparent_temperature ?? cur.temperature_2m ?? 0),
        humidity: Math.round(cur.relative_humidity_2m ?? 0),
        windKmh: Math.round(cur.wind_speed_10m ?? 0),
        condition: curWmo.label,
        icon: curWmo.icon,
      },
      daily,
    };

    cache = { key, fetchedAt: Date.now(), data };
    return data;
  } catch (err) {
    logEvent('error', 'weather', 'Failed to fetch weather forecast', err instanceof Error ? err.message : String(err));
    return cache?.data ?? null;
  }
}

export async function searchWeatherLocations(query: string): Promise<
  Array<{ name: string; country?: string; admin1?: string; latitude: number; longitude: number }>
> {
  const q = query.trim();
  if (q.length < 2) return [];
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en&format=json`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (!res.ok) return [];
    const json = (await res.json()) as {
      results?: Array<{ name: string; country?: string; admin1?: string; latitude: number; longitude: number }>;
    };
    return json.results ?? [];
  } catch {
    return [];
  }
}
