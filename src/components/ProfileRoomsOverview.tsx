import { Home } from 'lucide-react';
import type { FamilyProfile } from '@shared/types';
import { useI18n } from '../i18n';

/**
 * Admincenter › Benutzer: welche Smart-Home-Räume die Kinder sehen und schalten dürfen.
 * Nur eine Übersicht: Zugewiesen wird unter „Mein Profil“ (Eltern und Admin), nicht hier.
 */
export function ProfileRoomsOverview({ profiles }: { profiles: FamilyProfile[] }) {
  const { lang } = useI18n();
  const de = lang === 'de';
  const children = profiles.filter((p) => p.role === 'member');
  if (children.length === 0) return null;

  return (
    <section className="np-card space-y-3 rounded-2xl p-4 sm:p-5" data-testid="profile-rooms-overview">
      <div className="flex items-start gap-2">
        <Home className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" aria-hidden="true" />
        <div>
          <h2 className="text-sm font-semibold text-white">{de ? 'Smart-Home-Räume der Kinder' : 'Children’s smart home rooms'}</h2>
          <p className="text-xs text-slate-400">
            {de
              ? 'Nur Übersicht. Zugewiesen wird unter „Mein Profil“ mit einem Admin- oder Eltern-Profil mit PIN.'
              : 'Overview only. Rooms are assigned in “My profile” with an admin or parent profile with a PIN.'}
          </p>
        </div>
      </div>
      <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
        {children.map((p) => {
          const rooms = p.permissions.allowedSmartHomeRooms ?? [];
          return (
            <li key={p.id} className="rounded-xl border border-slate-800 bg-slate-950/60 p-3" data-testid={`rooms-overview-${p.id}`}>
              <div className="text-sm font-semibold text-slate-100">{p.displayName || p.name}</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {rooms.length === 0 ? (
                  <span className="text-[11px] text-slate-400">{de ? 'Keine Räume freigegeben' : 'No rooms shared'}</span>
                ) : (
                  rooms.map((room) => (
                    <span key={room} className="rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2 py-0.5 text-[11px] text-cyan-200">
                      {room}
                    </span>
                  ))
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
