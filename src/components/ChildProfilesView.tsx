import type { SmartHomeRoomOption } from '@shared/smartHomeRooms';
import type { CalendarSource, FamilyProfile, TodoList } from '@shared/types';
import { FamilyProfilesView } from './FamilyProfilesView';
import { ProfileRoomsCard } from './ProfileRoomsCard';

interface Props {
  profiles: FamilyProfile[];
  activeProfile: FamilyProfile;
  calendarSources: CalendarSource[];
  todoLists: TodoList[];
  smartHomeRooms: SmartHomeRoomOption[];
  onProfilesChanged: (profiles: FamilyProfile[]) => void;
  onTodoListsChanged?: (next: TodoList[]) => void;
  onRequestSelectProfile: (profileId: string | '') => void;
}

/**
 * „Kinderprofile verwalten“ (Profilmenü, nur Admin und Eltern): ein Ort für alles, was ein Kind
 * betrifft: Basisdaten, Module, Kameras, Zuweisungen (Profilkarten) und Smart-Home-Räume.
 * Rollen, PINs und Admin-/Elternprofile bleiben im Admincenter unter „Benutzer“.
 * Rechte-Änderungen verlangen serverseitig eine erneute Bestätigung (Step-up).
 */
export function ChildProfilesView({
  profiles,
  activeProfile,
  calendarSources,
  todoLists,
  smartHomeRooms,
  onProfilesChanged,
  onTodoListsChanged,
  onRequestSelectProfile,
}: Props) {
  return (
    <div className="space-y-5" data-testid="child-profiles-view">
      <FamilyProfilesView
        scope="children"
        profiles={profiles}
        activeProfile={activeProfile}
        calendarSources={calendarSources}
        todoLists={todoLists}
        onProfilesChanged={onProfilesChanged}
        onTodoListsChanged={onTodoListsChanged}
        onRequestSelectProfile={onRequestSelectProfile}
      />
      <ProfileRoomsCard
        manage
        profiles={profiles}
        activeProfile={activeProfile}
        options={smartHomeRooms}
        onProfilesChanged={onProfilesChanged}
      />
    </div>
  );
}
