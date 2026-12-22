import type {
  WeatherAdvisory,
  WeatherAirQuality,
  WeatherDailyPoint,
  WeatherForecastData,
  WeatherHourlyPoint,
  WeatherIconKind,
  WeatherSettings,
} from '../shared/types.js';
import { logEvent } from './logger.js';

interface OpenMeteoForecastResponse {
  current?: {
    time?: string;
    temperature_2m?: number;
    apparent_temperature?: number;
    relative_humidity_2m?: number;
    dew_point_2m?: number;
    is_day?: number;
    precipitation?: number;
    weather_code?: number;
    cloud_cover?: number;
    pressure_msl?: number;
    wind_speed_10m?: number;
    wind_direction_10m?: number;
    wind_gusts_10m?: number;
  };
  hourly?: {
    time?: string[];
    temperature_2m?: number[];
    apparent_temperature?: number[];
    precipitation_probability?: number[];
    precipitation?: number[];
    weather_code?: number[];
    wind_speed_10m?: number[];
    uv_index?: number[];
    visibility?: number[];
    is_day?: number[];
  };
  daily?: {
    time?: string[];
    weather_code?: number[];
    temperature_2m_max?: number[];
    temperature_2m_min?: number[];
    sunrise?: string[];
    sunset?: string[];
    daylight_duration?: number[];
    sunshine_duration?: number[];
    uv_index_max?: number[];
    precipitation_sum?: number[];
    precipitation_probability_max?: number[];
    wind_speed_10m_max?: number[];
    wind_gusts_10m_max?: number[];
    wind_direction_10m_dominant?: number[];
  };
}

interface OpenMeteoAirQualityResponse {
  current?: {
    european_aqi?: number | null;
    pm2_5?: number | null;
    pm10?: number | null;
    nitrogen_dioxide?: number | null;
    ozone?: number | null;
    alder_pollen?: number | null;
    birch_pollen?: number | null;
    grass_pollen?: number | null;
    mugwort_pollen?: number | null;
    olive_pollen?: number | null;
    ragweed_pollen?: number | null;
  };
}

const WMO_LABELS: Record<number, { label: string; labelDe: string; icon: WeatherIconKind }> = {
  0: { label: 'Clear Sky', labelDe: 'Klar', icon: 'sun' },
  1: { label: 'Mainly Clear', labelDe: 'Überwiegend klar', icon: 'sun' },
  2: { label: 'Partly Cloudy', labelDe: 'Teils bewölkt', icon: 'partly_cloudy' },
  3: { label: 'Overcast', labelDe: 'Bedeckt', icon: 'cloud' },
  45: { label: 'Fog', labelDe: 'Nebel', icon: 'fog' },
  48: { label: 'Rime Fog', labelDe: 'Reifnebel', icon: 'fog' },
  51: { label: 'Light Drizzle', labelDe: 'Leichter Nieselregen', icon: 'rain' },
  53: { label: 'Drizzle', labelDe: 'Nieselregen', icon: 'rain' },
  55: { label: 'Dense Drizzle', labelDe: 'Starker Nieselregen', icon: 'rain' },
  56: { label: 'Freezing Drizzle', labelDe: 'Gefrierender Niesel', icon: 'rain' },
  57: { label: 'Dense Freezing Drizzle', labelDe: 'Starker gefr. Niesel', icon: 'rain' },
  61: { label: 'Light Rain', labelDe: 'Leichter Regen', icon: 'rain' },
  63: { label: 'Rain', labelDe: 'Regen', icon: 'rain' },
  65: { label: 'Heavy Rain', labelDe: 'Starkregen', icon: 'rain' },
  66: { label: 'Freezing Rain', labelDe: 'Gefrierender Regen', icon: 'rain' },
  67: { label: 'Heavy Freezing Rain', labelDe: 'Starker Eisregen', icon: 'rain' },
  71: { label: 'Light Snow', labelDe: 'Leichter Schneefall', icon: 'snow' },
  73: { label: 'Snow', labelDe: 'Schneefall', icon: 'snow' },
  75: { label: 'Heavy Snow', labelDe: 'Starker Schneefall', icon: 'snow' },
  77: { label: 'Snow Grains', labelDe: 'Schneegriesel', icon: 'snow' },
  80: { label: 'Rain Showers', labelDe: 'Leichte Schauer', icon: 'rain' },
  81: { label: 'Showers', labelDe: 'Regenschauer', icon: 'rain' },
  82: { label: 'Heavy Showers', labelDe: 'Starke Schauer', icon: 'rain' },
  85: { label: 'Snow Showers', labelDe: 'Schneeschauer', icon: 'snow' },
  86: { label: 'Heavy Snow Showers', labelDe: 'Starke Schneeschauer', icon: 'snow' },
  95: { label: 'Thunderstorm', labelDe: 'Gewitter', icon: 'storm' },
  96: { label: 'Thunderstorm & Hail', labelDe: 'Gewitter mit Hagel', icon: 'storm' },
  99: { label: 'Severe Storm', labelDe: 'Schweres Unwetter', icon: 'storm' },
};

function decodeWmo(code = 0): { label: string; labelDe: string; icon: WeatherIconKind } {
  return WMO_LABELS[code] ?? { label: 'Cloudy', labelDe: 'Bewölkt', icon: 'cloud' };
}

const COMPASS_LABELS = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'] as const;

function degreesToCompass(deg?: number): string | undefined {
  if (typeof deg !== 'number' || !Number.isFinite(deg)) return undefined;
  const idx = Math.round((((deg % 360) + 360) % 360) / 45) % 8;
  return COMPASS_LABELS[idx];
}

function extractHhMm(iso?: string): string | undefined {
  if (!iso) return undefined;
  const match = iso.match(/T(\d{2}:\d{2})/);
  return match ? match[1] : undefined;
}

function hhmmToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function classifyEuropeanAqi(aqi?: number): WeatherAirQuality['aqiCategory'] {
  if (typeof aqi !== 'number' || !Number.isFinite(aqi)) return undefined;
  if (aqi <= 20) return 'good';
  if (aqi <= 40) return 'fair';
  if (aqi <= 60) return 'moderate';
  if (aqi <= 80) return 'poor';
  return 'very_poor';
}

function roundOrUndef(val: number | null | undefined, digits = 0): number | undefined {
  if (typeof val !== 'number' || !Number.isFinite(val)) return undefined;
  const factor = Math.pow(10, digits);
  return Math.round(val * factor) / factor;
}

function buildAdvisories(
  units: 'C' | 'F',
  current: WeatherForecastData['current'],
  today: WeatherDailyPoint | undefined,
  airQuality: WeatherAirQuality | undefined
): WeatherAdvisory[] {
  const list: WeatherAdvisory[] = [];
  const toC = (t: number) => (units === 'F' ? ((t - 32) * 5) / 9 : t);

  if (today && (today.precipProb >= 55 || (today.precipSumMm ?? 0) >= 2)) {
    const mm = today.precipSumMm !== undefined ? ` · ${today.precipSumMm.toFixed(1)} mm` : '';
    list.push({
      level: today.precipProb >= 75 || (today.precipSumMm ?? 0) >= 8 ? 'warn' : 'info',
      kind: 'rain',
      textDe: `Regenschirm empfohlen (${today.precipProb}%${mm})`,
      textEn: `Bring an umbrella (${today.precipProb}%${mm})`,
    });
  }

  const maxGust = Math.max(current.windGustsKmh ?? 0, today?.windGustsMaxKmh ?? 0);
  if (maxGust >= 45) {
    list.push({
      level: maxGust >= 60 ? 'warn' : 'info',
      kind: 'wind',
      textDe: `Böiger Wind bis ${Math.round(maxGust)} km/h`,
      textEn: `Wind gusts up to ${Math.round(maxGust)} km/h`,
    });
  }

  const minC = today ? toC(today.minTemp) : toC(current.temp);
  if (minC <= 1) {
    list.push({
      level: minC <= -2 ? 'warn' : 'info',
      kind: 'frost',
      textDe: `Frost-/Glättegefahr (Min ${today?.minTemp ?? current.temp}°${units})`,
      textEn: `Frost / ice risk (Low ${today?.minTemp ?? current.temp}°${units})`,
    });
  }

  const maxC = today ? toC(today.maxTemp) : toC(current.temp);
  if (maxC >= 30) {
    list.push({
      level: 'warn',
      kind: 'heat',
      textDe: `Hitzebelastung (Max ${today?.maxTemp ?? current.temp}°${units})`,
      textEn: `Heat advisory (High ${today?.maxTemp ?? current.temp}°${units})`,
    });
  }

  const maxUv = Math.max(current.uvIndex ?? 0, today?.uvIndexMax ?? 0);
  if (maxUv >= 6) {
    list.push({
      level: maxUv >= 8 ? 'warn' : 'info',
      kind: 'uv',
      textDe: `Hoher UV-Index (${maxUv.toFixed(1)}) – Sonnenschutz`,
      textEn: `High UV index (${maxUv.toFixed(1)}) – sun protection`,
    });
  }

  if (current.icon === 'fog' || (current.visibilityKm !== undefined && current.visibilityKm < 1.5)) {
    list.push({
      level: 'info',
      kind: 'fog',
      textDe: `Eingeschränkte Sicht (${current.visibilityKm !== undefined ? `${current.visibilityKm} km` : 'Nebel'})`,
      textEn: `Reduced visibility (${current.visibilityKm !== undefined ? `${current.visibilityKm} km` : 'Fog'})`,
    });
  }

  if (airQuality?.aqiCategory === 'poor' || airQuality?.aqiCategory === 'very_poor') {
    list.push({
      level: 'warn',
      kind: 'air',
      textDe: `Schlechte Luftqualität (AQI ${airQuality.europeanAqi})`,
      textEn: `Poor air quality (AQI ${airQuality.europeanAqi})`,
    });
  }

  if (airQuality?.pollen) {
    const pollenEntries: Array<[string, string, number]> = [
      ['Erle', 'Alder', airQuality.pollen.alder ?? 0],
      ['Birke', 'Birch', airQuality.pollen.birch ?? 0],
      ['Gräser', 'Grass', airQuality.pollen.grass ?? 0],
      ['Beifuß', 'Mugwort', airQuality.pollen.mugwort ?? 0],
      ['Ambrosia', 'Ragweed', airQuality.pollen.ragweed ?? 0],
    ];
    const high = pollenEntries.filter(([, , v]) => v >= 30).sort((a, b) => b[2] - a[2]);
    if (high.length > 0) {
      const top = high[0];
      list.push({
        level: top[2] >= 80 ? 'warn' : 'info',
        kind: 'pollen',
        textDe: `Pollenflug erhöht: ${top[0]} (${Math.round(top[2])} Körner/m³)`,
        textEn: `Elevated pollen: ${top[1]} (${Math.round(top[2])} grains/m³)`,
      });
    }
  }

  return list.slice(0, 4);
}

async function fetchAirQuality(lat: number, lon: number): Promise<WeatherAirQuality | undefined> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const url =
      `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}` +
      `&current=european_aqi,pm2_5,pm10,nitrogen_dioxide,ozone,alder_pollen,birch_pollen,grass_pollen,mugwort_pollen,olive_pollen,ragweed_pollen` +
      `&timezone=auto`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return undefined;
    const json = (await res.json()) as OpenMeteoAirQualityResponse;
    const c = json.current;
    if (!c) return undefined;

    const europeanAqi = roundOrUndef(c.european_aqi);
    const pollenRaw = {
      alder: roundOrUndef(c.alder_pollen),
      birch: roundOrUndef(c.birch_pollen),
      grass: roundOrUndef(c.grass_pollen),
      mugwort: roundOrUndef(c.mugwort_pollen),
      olive: roundOrUndef(c.olive_pollen),
      ragweed: roundOrUndef(c.ragweed_pollen),
    };
    const hasPollen = Object.values(pollenRaw).some((v) => v !== undefined);

    return {
      europeanAqi,
      aqiCategory: classifyEuropeanAqi(europeanAqi),
      pm25: roundOrUndef(c.pm2_5, 1),
      pm10: roundOrUndef(c.pm10, 1),
      no2: roundOrUndef(c.nitrogen_dioxide, 1),
      ozone: roundOrUndef(c.ozone, 1),
      ...(hasPollen ? { pollen: pollenRaw } : {}),
    };
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

const CACHE_VERSION = 2;
let cache: { key: string; fetchedAt: number; data: WeatherForecastData } | null = null;

export async function fetchWeatherForecast(cfg: WeatherSettings, force = false): Promise<WeatherForecastData | null> {
  if (!cfg.enabled) return null;

  const key = `v${CACHE_VERSION}:${cfg.latitude.toFixed(3)},${cfg.longitude.toFixed(3)},${cfg.units}`;
  if (!force && cache && cache.key === key && Date.now() - cache.fetchedAt < 10 * 60 * 1000) {
    return cache.data;
  }

  const controller = new AbortController();
  // Covers headers and body: fetch resolves before the body has arrived
  const timer = setTimeout(() => controller.abort(), 6500);
  try {
    const unitParam = cfg.units === 'F' ? '&temperature_unit=fahrenheit' : '';
    const forecastUrl =
      `https://api.open-meteo.com/v1/forecast?latitude=${cfg.latitude}&longitude=${cfg.longitude}` +
      `&current=temperature_2m,apparent_temperature,relative_humidity_2m,dew_point_2m,is_day,precipitation,weather_code,cloud_cover,pressure_msl,wind_speed_10m,wind_direction_10m,wind_gusts_10m` +
      `&hourly=temperature_2m,apparent_temperature,precipitation_probability,precipitation,weather_code,wind_speed_10m,uv_index,visibility,is_day` +
      `&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,daylight_duration,sunshine_duration,uv_index_max,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant` +
      `&timezone=auto&forecast_days=7${unitParam}`;

    const [forecastRes, airQuality] = await Promise.all([
      fetch(forecastUrl, { signal: controller.signal }),
      fetchAirQuality(cfg.latitude, cfg.longitude),
    ]);

    if (!forecastRes.ok) {
      logEvent('warn', 'weather', `Open-Meteo returned HTTP ${forecastRes.status}`);
      return cache?.data ?? null;
    }

    const json = (await forecastRes.json()) as OpenMeteoForecastResponse;
    const cur = json.current ?? {};
    const curWmo = decodeWmo(cur.weather_code);

    // Match current local hour in hourly array for UV index, visibility & next 24h timeline
    const hTimes = json.hourly?.time ?? [];
    const curHourPrefix = cur.time ? cur.time.slice(0, 13) : '';
    let startIdx = curHourPrefix ? hTimes.findIndex((t) => t.startsWith(curHourPrefix)) : 0;
    if (startIdx < 0) startIdx = 0;

    const currentUv = roundOrUndef(json.hourly?.uv_index?.[startIdx], 1);
    const currentVisibilityM = json.hourly?.visibility?.[startIdx];
    const currentVisibilityKm =
      typeof currentVisibilityM === 'number' && Number.isFinite(currentVisibilityM)
        ? Math.round((currentVisibilityM / 1000) * 10) / 10
        : undefined;

    const hourly: WeatherHourlyPoint[] = [];
    for (let i = startIdx; i < Math.min(hTimes.length, startIdx + 24); i++) {
      const wmo = decodeWmo(json.hourly?.weather_code?.[i]);
      hourly.push({
        time: hTimes[i],
        temp: Math.round(json.hourly?.temperature_2m?.[i] ?? 0),
        feelsLike: roundOrUndef(json.hourly?.apparent_temperature?.[i]),
        precipProb: Math.round(json.hourly?.precipitation_probability?.[i] ?? 0),
        precipMm: roundOrUndef(json.hourly?.precipitation?.[i], 1) ?? 0,
        windKmh: Math.round(json.hourly?.wind_speed_10m?.[i] ?? 0),
        uvIndex: roundOrUndef(json.hourly?.uv_index?.[i], 1),
        isDay: json.hourly?.is_day?.[i] !== undefined ? json.hourly.is_day[i] === 1 : undefined,
        condition: wmo.label,
        conditionDe: wmo.labelDe,
        icon: wmo.icon,
      });
    }

    const dTimes = json.daily?.time ?? [];
    const daily: WeatherDailyPoint[] = dTimes.map((date, idx) => {
      const wmo = decodeWmo(json.daily?.weather_code?.[idx]);
      const daylightSec = json.daily?.daylight_duration?.[idx];
      const sunshineSec = json.daily?.sunshine_duration?.[idx];
      return {
        date,
        minTemp: Math.round(json.daily?.temperature_2m_min?.[idx] ?? 0),
        maxTemp: Math.round(json.daily?.temperature_2m_max?.[idx] ?? 0),
        precipProb: Math.round(json.daily?.precipitation_probability_max?.[idx] ?? 0),
        precipSumMm: roundOrUndef(json.daily?.precipitation_sum?.[idx], 1),
        condition: wmo.label,
        conditionDe: wmo.labelDe,
        icon: wmo.icon,
        sunrise: extractHhMm(json.daily?.sunrise?.[idx]),
        sunset: extractHhMm(json.daily?.sunset?.[idx]),
        daylightHours:
          typeof daylightSec === 'number' && Number.isFinite(daylightSec)
            ? Math.round((daylightSec / 3600) * 10) / 10
            : undefined,
        sunshineHours:
          typeof sunshineSec === 'number' && Number.isFinite(sunshineSec)
            ? Math.round((sunshineSec / 3600) * 10) / 10
            : undefined,
        uvIndexMax: roundOrUndef(json.daily?.uv_index_max?.[idx], 1),
        windMaxKmh: roundOrUndef(json.daily?.wind_speed_10m_max?.[idx]),
        windGustsMaxKmh: roundOrUndef(json.daily?.wind_gusts_10m_max?.[idx]),
        windDirectionLabel: degreesToCompass(json.daily?.wind_direction_10m_dominant?.[idx]),
      };
    });

    const today = daily[0];
    let sun: WeatherForecastData['sun'];
    if (today?.sunrise && today?.sunset) {
      const srMin = hhmmToMinutes(today.sunrise);
      const ssMin = hhmmToMinutes(today.sunset);
      const daylightMinutes = Math.max(1, ssMin - srMin);
      const curHhMm = extractHhMm(cur.time) ?? new Date().toTimeString().slice(0, 5);
      const nowMin = hhmmToMinutes(curHhMm);
      const isDaylight = nowMin >= srMin && nowMin <= ssMin;
      const progressPct = Math.max(0, Math.min(100, Math.round(((nowMin - srMin) / daylightMinutes) * 100)));
      sun = {
        sunrise: today.sunrise,
        sunset: today.sunset,
        daylightMinutes,
        sunshineHours: today.sunshineHours,
        progressPct,
        isDaylight,
      };
    }

    const current: WeatherForecastData['current'] = {
      temp: Math.round(cur.temperature_2m ?? 0),
      feelsLike: Math.round(cur.apparent_temperature ?? cur.temperature_2m ?? 0),
      humidity: Math.round(cur.relative_humidity_2m ?? 0),
      windKmh: Math.round(cur.wind_speed_10m ?? 0),
      condition: curWmo.label,
      conditionDe: curWmo.labelDe,
      icon: curWmo.icon,
      weatherCode: cur.weather_code,
      isDay: cur.is_day !== undefined ? cur.is_day === 1 : undefined,
      dewPoint: roundOrUndef(cur.dew_point_2m),
      pressureHpa: roundOrUndef(cur.pressure_msl),
      cloudCoverPct: roundOrUndef(cur.cloud_cover),
      windDirectionDeg: roundOrUndef(cur.wind_direction_10m),
      windDirectionLabel: degreesToCompass(cur.wind_direction_10m),
      windGustsKmh: roundOrUndef(cur.wind_gusts_10m),
      precipitationMm: roundOrUndef(cur.precipitation, 1),
      visibilityKm: currentVisibilityKm,
      uvIndex: currentUv,
    };

    const advisories = buildAdvisories(cfg.units, current, today, airQuality);

    const data: WeatherForecastData = {
      locationName: cfg.locationName || 'Home',
      units: cfg.units,
      updatedAt: new Date().toISOString(),
      current,
      sun,
      hourly,
      daily,
      airQuality,
      advisories,
    };

    cache = { key, fetchedAt: Date.now(), data };
    return data;
  } catch (err) {
    logEvent('error', 'weather', 'Failed to fetch weather forecast', err instanceof Error ? err.message : String(err));
    return cache?.data ?? null;
  } finally {
    clearTimeout(timer);
  }
}

export async function searchWeatherLocations(query: string): Promise<
  Array<{ name: string; country?: string; admin1?: string; latitude: number; longitude: number }>
> {
  const q = query.trim();
  if (q.length < 2) return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=de&format=json`,
      { signal: controller.signal }
    );
    if (!res.ok) return [];
    const json = (await res.json()) as {
      results?: Array<{ name: string; country?: string; admin1?: string; latitude: number; longitude: number }>;
    };
    return json.results ?? [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
