import { useState } from 'react';
import { House } from 'lucide-react';
import { canManageTargetProfile, isProfileFunctionAllowed } from '@shared/profilePermissions';
import type { SmartHomeRoomOption } from '@shared/smartHomeRooms';
import type { FamilyProfile } from '@shared/types';
import { updateFamilyProfileApi } from '../api';
import { useI18n } from '../i18n';
import { SmartHomeRoomChips } from './SmartHomeRoomChips';

interface Props {
  profiles: FamilyProfile[];
  activeProfile: FamilyProfile;
  options: SmartHomeRoomOption[];
  onProfilesChanged: (profiles: FamilyProfile[]) => void;
  /** Räume der Kinder zuweisen (nur „Kinderprofile verwalten“); sonst sieht ein Kind nur die eigenen. */
  manage?: boolean;
}

/** Children see their own rooms in "Mein Profil"; admin and parents assign them in "Kinderprofile verwalten". */
export function ProfileRoomsCard({ profiles, activeProfile, options, onProfilesChanged, manage = false }: Props) {
  const { lang } = useI18n();
  const de = lang === 'de';
  const [savingId, setSavingId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const children = profiles.filter(
    (p) =>
      p.role === 'member' &&
      (activeProfile.role === 'admin' || canManageTargetProfile(activeProfile, false, p))
  );
  const isChild = activeProfile.role === 'member';
  // Zuweisen nur in "Kinderprofile verwalten"; in "Mein Profil" sehen nur Kinder ihre eigenen Räume.
  // Teilmenge der eigenen Rechte: Räume vergibt nur, wer Smart Home selbst hat (sonst gar nicht sichtbar).
  const ownsSmartHome = activeProfile.role === 'admin' || isProfileFunctionAllowed(activeProfile, 'smartHome');
  if (!isChild && (!manage || children.length === 0 || !ownsSmartHome)) return null;

  const save = async (child: FamilyProfile, rooms: string[]) => {
    setSavingId(child.id);
    setError('');
    try {
      const res = await updateFamilyProfileApi(child.id, {
        permissions: { ...child.permissions, allowedSmartHomeRooms: rooms },
      });
      if (res.ok && res.profiles) onProfilesChanged(res.profiles);
      else setError(res.error ?? (de ? 'Speichern fehlgeschlagen.' : 'Saving failed.'));
    } catch {
      setError(de ? 'Speichern fehlgeschlagen.' : 'Saving failed.');
    } finally {
      setSavingId(null);
    }
  };

  const own = activeProfile.permissions.allowedSmartHomeRooms ?? [];

  return (
    <section className="np-card space-y-3 rounded-2xl p-4" data-testid="profile-rooms-card">
      <div className="flex items-center gap-2 text-xs font-semibold text-white">
        <House className="h-4 w-4 text-cyan-400" />
        <span>
          {isChild
            ? de ? 'Meine Smart-Home-Räume' : 'My Smart Home rooms'
            : de ? 'Smart-Home-Räume der Kinder' : 'Children’s Smart Home rooms'}
        </span>
      </div>
      {isChild ? (
        <p className="text-xs text-slate-300">
          {own.length > 0 ? own.join(', ') : de ? 'Dir sind noch keine Räume zugewiesen.' : 'No rooms assigned yet.'}
        </p>
      ) : (
        children.map((child) => (
          <div key={child.id} className="space-y-1.5" data-testid={`rooms-of-${child.id}`}>
            <div className="text-xs font-semibold text-slate-200">
              {child.displayName}
              {!child.permissions.canManageSmartHome && (
                <span className="ml-2 text-[11px] font-normal text-amber-300">
                  {de ? 'Modul Smart Home ist für dieses Profil aus' : 'Smart Home module is off for this profile'}
                </span>
              )}
            </div>
            <SmartHomeRoomChips
              options={options}
              value={child.permissions.allowedSmartHomeRooms ?? []}
              disabled={savingId !== null}
              onChange={(rooms) => void save(child, rooms)}
            />
          </div>
        ))
      )}
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    </section>
  );
}
