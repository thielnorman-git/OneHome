import { useState } from 'react';
import { ChevronDown, Palette } from 'lucide-react';
import { useI18n } from '../i18n';
import { AppearancePickers, type AppearanceValues } from './AppearancePickers';
import { KitchenTimerSoundSettings } from './KitchenTimerSoundSettings';

interface Props extends AppearanceValues {
  /** Dieses Gerät weicht vom Standard des Admins ab. */
  hasDeviceOverride: boolean;
  onChange: (patch: Partial<AppearanceValues>) => void;
  onReset: () => void;
}

/**
 * „Mein Profil“: Darstellung (Design, Navigation, Farbmodus) und Kochtimer-Töne.
 * Beides gilt für dieses Gerät (localStorage); der Standard für neue Geräte liegt in der Adminzentrale.
 */
export function ProfileDeviceCard({ hasDeviceOverride, onChange, onReset, ...values }: Props) {
  const { lang } = useI18n();
  const de = lang === 'de';
  const [open, setOpen] = useState(false);

  return (
    <section className="np-card rounded-2xl p-4" data-testid="profile-device-card">
      <button
        type="button"
        aria-expanded={open}
        data-testid="profile-device-toggle"
        onClick={() => setOpen((prev) => !prev)}
        className="flex min-h-[44px] w-full items-center justify-between gap-3 text-left"
      >
        <span className="flex min-w-0 items-center gap-2">
          <Palette className="h-4 w-4 shrink-0 text-cyan-400" />
          <span className="min-w-0">
            <span className="block text-xs font-semibold text-white">
              {de ? 'Darstellung & Kochtimer (dieses Gerät)' : 'Appearance & kitchen timer (this device)'}
            </span>
            <span className="block text-[11px] text-slate-400">
              {de
                ? 'Design, Navigation, Farbmodus und Signalton gelten nur für dieses Gerät.'
                : 'Design, navigation, color mode and alarm tone apply to this device only.'}
            </span>
          </span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="mt-4 space-y-5">
          <AppearancePickers lang={de ? 'de' : 'en'} {...values} onChange={onChange} />
          {hasDeviceOverride && (
            <button
              type="button"
              data-testid="profile-device-reset"
              onClick={onReset}
              className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/40 hover:text-cyan-300"
            >
              {de ? 'Auf Standard der Familie zurücksetzen' : 'Reset to family default'}
            </button>
          )}
          <div className="space-y-2">
            <div className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              {de ? '4. Kochtimer-Ton' : '4. Kitchen timer tone'}
            </div>
            <KitchenTimerSoundSettings />
          </div>
        </div>
      )}
    </section>
  );
}
