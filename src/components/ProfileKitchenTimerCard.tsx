import { useState } from 'react';
import { ChevronDown, Timer } from 'lucide-react';
import { useI18n } from '../i18n';
import { KitchenTimerSoundSettings } from './KitchenTimerSoundSettings';

/** „Mein Profil“ › Kochtimer: Signalton, Lautstärke und Klingeldauer dieses Geräts (localStorage). */
export function ProfileKitchenTimerCard() {
  const { lang } = useI18n();
  const de = lang === 'de';
  const [open, setOpen] = useState(false);

  return (
    <section className="np-card rounded-2xl p-4" data-testid="profile-timer-card">
      <button
        type="button"
        aria-expanded={open}
        data-testid="profile-timer-toggle"
        onClick={() => setOpen((prev) => !prev)}
        className="flex min-h-[44px] w-full items-center justify-between gap-3 text-left"
      >
        <span className="flex min-w-0 items-center gap-2">
          <Timer className="h-4 w-4 shrink-0 text-cyan-400" />
          <span className="min-w-0">
            <span className="block text-xs font-semibold text-white">{de ? 'Kochtimer (dieses Gerät)' : 'Kitchen timer (this device)'}</span>
            <span className="block text-[11px] text-slate-400">
              {de ? 'Signalton, Lautstärke und Klingeldauer.' : 'Alarm tone, volume and ring duration.'}
            </span>
          </span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="mt-4">
          <KitchenTimerSoundSettings />
        </div>
      )}
    </section>
  );
}
