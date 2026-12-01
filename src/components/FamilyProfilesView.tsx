import { useState } from 'react';
import {
  Calendar,
  Check,
  CheckSquare,
  Edit3,
  GraduationCap,
  Heart,
  Plus,
  Shield,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type { CalendarSource, FamilyProfile, FamilyRole, TodoList } from '@shared/types';
import { useI18n } from '../i18n';

interface FamilyProfilesViewProps {
  profiles: FamilyProfile[];
  activeProfileId?: string;
  calendarSources: CalendarSource[];
  todoLists: TodoList[];
  onSaveProfiles: (next: FamilyProfile[]) => Promise<void>;
  onSelectActiveProfile: (profileId: string | '') => Promise<void>;
}

const AVATARS = ['👨', '👩', '👧', '👦', '🧒', '👶', '👴', '👵', '👨‍👩‍👧‍👦', '🦊', '🐱', '⭐'];
const COLORS = ['#06b6d4', '#10b981', '#f59e0b', '#a855f7', '#ec4899', '#3b82f6', '#ef4444'];

function createBlankProfile(): FamilyProfile {
  return {
    id: `profile-${Date.now()}`,
    name: '',
    avatar: '👩',
    color: '#06b6d4',
    role: 'parent',
    permissions: {
      canManageSmartHome: true,
      canEditMeals: true,
      canEditShopping: true,
      canEditTodos: true,
    },
    assignedCalendarIds: [],
    assignedTimetableIds: [],
    assignedTodoListIds: [],
    mealWishes: [],
  };
}

export function FamilyProfilesView({
  profiles,
  activeProfileId,
  calendarSources,
  todoLists,
  onSaveProfiles,
  onSelectActiveProfile,
}: FamilyProfilesViewProps) {
  const { lang, t } = useI18n();
  const [editing, setEditing] = useState<FamilyProfile | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [wishInput, setWishInput] = useState('');

  const regularCalendars = calendarSources.filter((c) => c.type !== 'webuntis');
  const timetableSources = calendarSources.filter((c) => c.type === 'webuntis');

  const roleLabel = (role: FamilyRole) =>
    role === 'parent'
      ? lang === 'de'
        ? 'Elternteil'
        : 'Parent'
      : role === 'child'
        ? lang === 'de'
          ? 'Kind'
          : 'Child'
        : lang === 'de'
          ? 'Gast'
          : 'Guest';

  const startCreate = () => {
    setEditing(createBlankProfile());
    setIsNew(true);
    setWishInput('');
  };

  const startEdit = (profile: FamilyProfile) => {
    setEditing({
      ...profile,
      permissions: { ...profile.permissions },
      assignedCalendarIds: [...profile.assignedCalendarIds],
      assignedTimetableIds: [...profile.assignedTimetableIds],
      assignedTodoListIds: [...profile.assignedTodoListIds],
      mealWishes: [...profile.mealWishes],
    });
    setIsNew(false);
    setWishInput('');
  };

  const handleSave = async () => {
    if (!editing || !editing.name.trim()) return;
    const cleaned = { ...editing, name: editing.name.trim() };
    const next = isNew
      ? [...profiles, cleaned]
      : profiles.map((p) => (p.id === cleaned.id ? cleaned : p));
    await onSaveProfiles(next);
    setEditing(null);
  };

  const handleDelete = async (id: string) => {
    const next = profiles.filter((p) => p.id !== id);
    await onSaveProfiles(next);
    if (activeProfileId === id) {
      await onSelectActiveProfile('');
    }
  };

  const toggleInArray = (arr: string[], id: string): string[] =>
    arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id];

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="np-card flex flex-wrap items-center justify-between gap-3 rounded-3xl p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-cyan-500/15 text-cyan-400">
            <Users className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white">{t('nav.family')}</h2>
            <p className="text-xs text-slate-400">
              {lang === 'de'
                ? 'Lege Familienprofile an und verknüpfe Kalender, Stundenpläne, To-Do-Listen, Rechte und Essenswünsche.'
                : 'Create family profiles and assign calendars, timetables, to-do lists, permissions, and meal wishes.'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {activeProfileId && (
            <button
              type="button"
              onClick={() => void onSelectActiveProfile('')}
              className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-200 hover:bg-slate-700"
            >
              {lang === 'de' ? 'Familienansicht (Alle)' : 'All Family View'}
            </button>
          )}
          <button
            type="button"
            onClick={startCreate}
            className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
          >
            <Plus className="h-3.5 w-3.5" /> {lang === 'de' ? 'Neues Profil' : 'New Profile'}
          </button>
        </div>
      </div>

      {/* Profile Cards Grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {profiles.map((profile) => {
          const isActive = activeProfileId === profile.id;
          return (
            <div
              key={profile.id}
              className={`np-card flex flex-col justify-between rounded-3xl p-5 transition ${
                isActive ? 'ring-2 ring-cyan-400/70' : ''
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div
                      className="flex h-12 w-12 items-center justify-center rounded-2xl text-2xl shadow-inner"
                      style={{ backgroundColor: `${profile.color}25`, border: `1px solid ${profile.color}66` }}
                    >
                      {profile.avatar}
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-bold text-white">{profile.name}</h3>
                        {isActive && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-cyan-500/20 px-2 py-0.5 text-[10px] font-semibold text-cyan-200">
                            <UserCheck className="h-3 w-3" /> {lang === 'de' ? 'Aktiv' : 'Active'}
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-slate-400">{roleLabel(profile.role)}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => startEdit(profile)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-cyan-300"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(profile.id)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Assignments Summary */}
                <div className="mt-4 space-y-2 text-xs text-slate-300">
                  <div className="flex items-center justify-between rounded-xl bg-slate-950/60 px-3 py-1.5">
                    <span className="inline-flex items-center gap-1.5 text-slate-400">
                      <Calendar className="h-3.5 w-3.5 text-amber-400" /> {t('nav.calendars')}
                    </span>
                    <span className="font-mono text-white">{profile.assignedCalendarIds.length}</span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-slate-950/60 px-3 py-1.5">
                    <span className="inline-flex items-center gap-1.5 text-slate-400">
                      <GraduationCap className="h-3.5 w-3.5 text-amber-300" /> {t('nav.timetables')}
                    </span>
                    <span className="font-mono text-white">{profile.assignedTimetableIds.length}</span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl bg-slate-950/60 px-3 py-1.5">
                    <span className="inline-flex items-center gap-1.5 text-slate-400">
                      <CheckSquare className="h-3.5 w-3.5 text-cyan-400" /> {t('nav.todos')}
                    </span>
                    <span className="font-mono text-white">{profile.assignedTodoListIds.length}</span>
                  </div>
                </div>

                {profile.mealWishes.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1">
                    {profile.mealWishes.map((w) => (
                      <span
                        key={w}
                        className="inline-flex items-center gap-1 rounded-lg bg-rose-500/10 px-2 py-0.5 text-[10px] text-rose-200"
                      >
                        <Heart className="h-2.5 w-2.5" /> {w}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => void onSelectActiveProfile(isActive ? '' : profile.id)}
                className={`mt-4 w-full rounded-xl py-2 text-xs font-semibold transition ${
                  isActive
                    ? 'border border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700'
                    : 'bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25'
                }`}
              >
                {isActive
                  ? lang === 'de'
                    ? 'Profil abwählen (Alle zeigen)'
                    : 'Deselect Profile (Show All)'
                  : lang === 'de'
                    ? 'Als aktives Profil aktivieren'
                    : 'Switch to this Profile'}
              </button>
            </div>
          );
        })}
      </div>

      {/* Create / Edit Profile Modal */}
      {editing && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setEditing(null)}
        >
          <div
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-white">
                {isNew
                  ? lang === 'de'
                    ? 'Neues Familienprofil anlegen'
                    : 'Create Family Profile'
                  : lang === 'de'
                    ? 'Familienprofil bearbeiten'
                    : 'Edit Family Profile'}
              </h3>
              <button type="button" onClick={() => setEditing(null)} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4">
              {/* Name & Role */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-400 uppercase">Name</label>
                  <input
                    type="text"
                    value={editing.name}
                    onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                    placeholder={lang === 'de' ? 'z. B. Mama, Papa, Mia…' : 'e.g. Mom, Dad, Mia…'}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-400 uppercase">
                    {lang === 'de' ? 'Rolle' : 'Role'}
                  </label>
                  <select
                    value={editing.role}
                    onChange={(e) => setEditing({ ...editing, role: e.target.value as FamilyRole })}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                  >
                    <option value="parent">{roleLabel('parent')}</option>
                    <option value="child">{roleLabel('child')}</option>
                    <option value="guest">{roleLabel('guest')}</option>
                  </select>
                </div>
              </div>

              {/* Avatar & Color */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-400 uppercase">Avatar</label>
                  <div className="flex flex-wrap gap-1.5">
                    {AVATARS.map((av) => (
                      <button
                        key={av}
                        type="button"
                        onClick={() => setEditing({ ...editing, avatar: av })}
                        className={`flex h-9 w-9 items-center justify-center rounded-xl border text-lg ${
                          editing.avatar === av
                            ? 'border-cyan-400 bg-cyan-500/20'
                            : 'border-slate-800 bg-slate-950 hover:border-slate-700'
                        }`}
                      >
                        {av}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-400 uppercase">
                    {lang === 'de' ? 'Farbe' : 'Color'}
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setEditing({ ...editing, color: c })}
                        className={`flex h-8 w-8 items-center justify-center rounded-full border-2 ${
                          editing.color === c ? 'border-white' : 'border-transparent'
                        }`}
                        style={{ backgroundColor: c }}
                      >
                        {editing.color === c && <Check className="h-4 w-4 text-slate-950" />}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Permissions */}
              <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-3.5">
                <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-amber-300 uppercase">
                  <Shield className="h-3.5 w-3.5" />
                  <span>{lang === 'de' ? 'Berechtigungen' : 'Permissions'}</span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {(
                    [
                      { key: 'canManageSmartHome', label: lang === 'de' ? 'Smart Home steuern' : 'Control Smart Home' },
                      { key: 'canEditMeals', label: lang === 'de' ? 'Essen & Rezepte bearbeiten' : 'Edit Meals & Recipes' },
                      { key: 'canEditShopping', label: lang === 'de' ? 'Einkaufsliste bearbeiten' : 'Edit Shopping List' },
                      { key: 'canEditTodos', label: lang === 'de' ? 'To-Do-Listen bearbeiten' : 'Edit To-Do Lists' },
                    ] as const
                  ).map(({ key, label }) => (
                    <label key={key} className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                      <input
                        type="checkbox"
                        checked={editing.permissions[key]}
                        onChange={(e) =>
                          setEditing({
                            ...editing,
                            permissions: { ...editing.permissions, [key]: e.target.checked },
                          })
                        }
                        className="accent-cyan-400"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Assign Calendars, Timetables & To-Do Lists */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-3">
                  <div className="mb-2 text-[11px] font-semibold text-cyan-300 uppercase">{t('nav.calendars')}</div>
                  {regularCalendars.length === 0 ? (
                    <p className="text-[11px] text-slate-500">—</p>
                  ) : (
                    <div className="space-y-1.5">
                      {regularCalendars.map((c) => (
                        <label key={c.id} className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                          <input
                            type="checkbox"
                            checked={editing.assignedCalendarIds.includes(c.id)}
                            onChange={() =>
                              setEditing({
                                ...editing,
                                assignedCalendarIds: toggleInArray(editing.assignedCalendarIds, c.id),
                              })
                            }
                            className="accent-cyan-400"
                          />
                          <span className="truncate">{c.name}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-3">
                  <div className="mb-2 text-[11px] font-semibold text-amber-300 uppercase">{t('nav.timetables')}</div>
                  {timetableSources.length === 0 ? (
                    <p className="text-[11px] text-slate-500">—</p>
                  ) : (
                    <div className="space-y-1.5">
                      {timetableSources.map((c) => (
                        <label key={c.id} className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                          <input
                            type="checkbox"
                            checked={editing.assignedTimetableIds.includes(c.id)}
                            onChange={() =>
                              setEditing({
                                ...editing,
                                assignedTimetableIds: toggleInArray(editing.assignedTimetableIds, c.id),
                              })
                            }
                            className="accent-amber-400"
                          />
                          <span className="truncate">{c.name}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-3">
                  <div className="mb-2 text-[11px] font-semibold text-emerald-300 uppercase">{t('nav.todos')}</div>
                  {todoLists.length === 0 ? (
                    <p className="text-[11px] text-slate-500">—</p>
                  ) : (
                    <div className="space-y-1.5">
                      {todoLists.map((l) => (
                        <label key={l.id} className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                          <input
                            type="checkbox"
                            checked={editing.assignedTodoListIds.includes(l.id)}
                            onChange={() =>
                              setEditing({
                                ...editing,
                                assignedTodoListIds: toggleInArray(editing.assignedTodoListIds, l.id),
                              })
                            }
                            className="accent-emerald-400"
                          />
                          <span className="truncate">{l.name}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Meal Wishes */}
              <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-3.5">
                <div className="mb-2 text-[11px] font-semibold text-rose-300 uppercase">
                  {lang === 'de' ? 'Essenswünsche' : 'Meal Wishes'}
                </div>
                <div className="mb-2 flex gap-2">
                  <input
                    type="text"
                    value={wishInput}
                    onChange={(e) => setWishInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && wishInput.trim()) {
                        setEditing({
                          ...editing,
                          mealWishes: Array.from(new Set([...editing.mealWishes, wishInput.trim()])),
                        });
                        setWishInput('');
                      }
                    }}
                    placeholder={lang === 'de' ? 'Wunschgericht hinzufügen…' : 'Add favorite dish…'}
                    className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!wishInput.trim()) return;
                      setEditing({
                        ...editing,
                        mealWishes: Array.from(new Set([...editing.mealWishes, wishInput.trim()])),
                      });
                      setWishInput('');
                    }}
                    className="rounded-xl bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/30"
                  >
                    + {t('action.add')}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {editing.mealWishes.map((w) => (
                    <span key={w} className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-0.5 text-xs text-slate-200">
                      {w}
                      <button
                        type="button"
                        onClick={() =>
                          setEditing({ ...editing, mealWishes: editing.mealWishes.filter((x) => x !== w) })
                        }
                        className="text-slate-400 hover:text-rose-400"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs text-slate-300"
              >
                {t('action.cancel')}
              </button>
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={!editing.name.trim()}
                className="rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-40"
              >
                {t('action.save')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
