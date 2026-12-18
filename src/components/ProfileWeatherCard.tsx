import { useState } from 'react';
import { ChevronDown, CloudSun } from 'lucide-react';
import { useI18n } from '../i18n';
import { saveWeatherUnitChoice, useWeatherUnitChoice, type WeatherUnitChoice } from '../weatherUnits';

const CHOICES: Array<{ id: WeatherUnitChoice; label: { de: string; en: string } }> = [
  { id: 'default', label: { de: 'Standard der Familie', en: 'Family default' } },
  { id: 'C', label: { de: 'Celsius (°C)', en: 'Celsius (°C)' } },
  { id: 'F', label: { de: 'Fahrenheit (°F)', en: 'Fahrenheit (°F)' } },
];

/**
 * „Mein Profil“ › Wetter: die Temperatur-Einheit dieses Geräts (localStorage). Ort und Wetter-API
 * bleiben in der Adminzentrale unter Integrationen.
 */
export function ProfileWeatherCard() {
  const { lang } = useI18n();
  const de = lang === 'de';
  const [open, setOpen] = useState(false);
  const choice = useWeatherUnitChoice();

  return (
    <section className="np-card rounded-2xl p-4" data-testid="profile-weather-card">
      <button
        type="button"
        aria-expanded={open}
        data-testid="profile-weather-toggle"
        onClick={() => setOpen((prev) => !prev)}
        className="flex min-h-[44px] w-full items-center justify-between gap-3 text-left"
      >
        <span className="flex min-w-0 items-center gap-2">
          <CloudSun className="h-4 w-4 shrink-0 text-cyan-400" />
          <span className="min-w-0">
            <span className="block text-xs font-semibold text-white">{de ? 'Wetter (dieses Gerät)' : 'Weather (this device)'}</span>
            <span className="block text-[11px] text-slate-400">
              {de ? 'Temperatur-Einheit der Wetter-Anzeige.' : 'Temperature unit of the weather display.'}
            </span>
          </span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div role="radiogroup" aria-label={de ? 'Temperatur-Einheit' : 'Temperature unit'} className="mt-4 flex flex-wrap gap-2" data-testid="weather-unit-picker">
          {CHOICES.map((c) => (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={choice === c.id}
              data-testid={`weather-unit-${c.id}`}
              onClick={() => saveWeatherUnitChoice(c.id)}
              className={`min-h-[44px] rounded-xl border px-4 text-xs font-medium transition ${
                choice === c.id
                  ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-200'
                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500'
              }`}
            >
              {de ? c.label.de : c.label.en}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
