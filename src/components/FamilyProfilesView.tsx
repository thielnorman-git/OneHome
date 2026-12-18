import { useEffect, useMemo, useState } from 'react';
import type { SmartHomeRoomOption } from '@shared/smartHomeRooms';
import { SmartHomeRoomChips } from './SmartHomeRoomChips';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  CheckSquare,
  Edit3,
  GraduationCap,
  GripVertical,
  Heart,
  ImagePlus,
  KeyRound,
  Lock,
  Plus,
  Shield,
  ShieldAlert,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type {
  CalendarSource,
  FamilyPermissions,
  FamilyProfile,
  FamilyProfilePayload,
  FamilyRole,
  ProfileCalendarView,
  ProfileModuleKey,
  ProfileTodoView,
  ProfileWebUntisView,
  TodoCategory,
  TodoItem,
  TodoList,
} from '@shared/types';
import {
  ALL_PROFILE_CALENDAR_VIEWS,
  ALL_PROFILE_MODULES,
  ALL_PROFILE_TODO_VIEWS,
  ALL_PROFILE_WEBUNTIS_VIEWS,
  ADMIN_EXCLUSIVE_MODULES,
  normalizeProfileCalendarView,
  normalizeProfileTodoView,
  normalizeProfileWebUntisView,
} from '@shared/profilePermissions';
import { CALENDAR_VIEW_LABELS, TODO_VIEW_LABELS, WEBUNTIS_VIEW_LABELS } from './MyProfileView';
import {
  createGoogleCalendarSourceApi,
  deleteGoogleCalendarSourceApi,
} from '../api';
import { Dialog } from './ui/Dialog';
import {
  createFamilyProfileApi,
  deleteFamilyProfileApi,
  deleteProfileAvatarApi,
  deleteProfileBackgroundApi,
  fetchAdminTodoListsApi,
  fetchHubDataApi,
  reorderFamilyProfilesApi,
  updateFamilyProfileApi,
  uploadProfileAvatarApi,
  uploadProfileBackgroundApi,
} from '../api';
import { usePointerReorder } from '../hooks/usePointerReorder';
import { getProfileInitials, getRoleLabel, ProfileAvatar } from './ProfileSwitcher';
import { useI18n } from '../i18n';

interface FamilyProfilesViewProps {
  profiles: FamilyProfile[];
  activeProfile: FamilyProfile | null;
  calendarSources: CalendarSource[];
  todoLists: TodoList[];
  onProfilesChanged: (next: FamilyProfile[]) => void;
  onTodoListsChanged?: (next: TodoList[]) => void;
  onRequestSelectProfile: (profileId: string | '') => void;
  smartHomeRooms: SmartHomeRoomOption[];
}

const TODO_CATEGORY_LABELS: Record<TodoCategory, { de: string; en: string }> = {
  household: { de: 'Haushalt', en: 'Household' },
  kitchen: { de: 'Küche & Müll', en: 'Kitchen & Trash' },
  school: { de: 'Schule & Lernen', en: 'School & Study' },
  personal: { de: 'Eigener Bereich', en: 'Own Space' },
  special: { de: 'Besonderes', en: 'Special' },
};

function getTodoItemAssigneeIds(item: TodoItem): string[] {
  if (Array.isArray(item.assignedUserIds) && item.assignedUserIds.length > 0) {
    return Array.from(new Set(item.assignedUserIds.filter(Boolean)));
  }
  return item.assignedToProfileId ? [item.assignedToProfileId] : [];
}

const AVATAR_EMOJIS = ['', '👨', '👩', '👧', '👦', '🧒', '👶', '👴', '👵', '👨‍👩‍👧‍👦', '🦊', '🐱', '⭐'];
const PROFILE_COLORS = ['#06b6d4', '#10b981', '#f59e0b', '#a855f7', '#ec4899', '#3b82f6', '#ef4444', '#14b8a6'];

function rolePresetPermissions(role: FamilyRole): FamilyPermissions {
  if (role === 'admin') {
    return {
      canAccessAdmin: true,
      canExitKiosk: true,
      canManageProfiles: true,
      canManageMembers: true,
      canChangeOwnPin: true,
      canManageSmartHome: true,
      canEditMeals: true,
      canEditShopping: true,
      canEditTodos: true,
      canEditInventory: true,
      canViewCameras: true,
      canUseMedia: true,
      canViewServices: true,
      canViewCalendars: true,
      canViewTimetables: true,
      canViewTodos: true,
      canViewShopping: true,
      canViewMeals: true,
      canViewTransit: true,
    };
  }
  if (role === 'parent') {
    return {
      canAccessAdmin: false,
      canExitKiosk: true,
      canManageProfiles: false,
      canManageMembers: true,
      canChangeOwnPin: true,
      canManageSmartHome: true,
      canEditMeals: true,
      canEditShopping: true,
      canEditTodos: true,
      canEditInventory: true,
      canViewCameras: false,
      canUseMedia: true,
      canViewServices: false,
      canViewCalendars: true,
      canViewTimetables: true,
      canViewTodos: true,
      canViewShopping: true,
      canViewMeals: true,
      canViewTransit: true,
    };
  }
  return {
    canAccessAdmin: false,
    canExitKiosk: false,
    canManageProfiles: false,
    canManageMembers: false,
    canChangeOwnPin: false,
    canManageSmartHome: false,
    canEditMeals: false,
    canEditShopping: true,
    canEditTodos: true,
    canEditInventory: true,
    canViewCameras: false,
    canUseMedia: true,
    canViewServices: false,
    canViewCalendars: true,
    canViewTimetables: true,
    canViewTodos: true,
    canViewShopping: true,
    canViewMeals: true,
    canViewTransit: true,
  };
}

interface ProfileFormState extends FamilyProfilePayload {
  id?: string;
  hasPin?: boolean;
  pinAction: 'keep' | 'set' | 'clear';
}

function createBlankForm(): ProfileFormState {
  return {
    name: '',
    displayName: '',
    avatar: '',
    initials: '',
    color: '#06b6d4',
    role: 'member',
    pin: '',
    pinAction: 'keep',
    permissions: rolePresetPermissions('member'),
    assignedCalendarIds: [],
    assignedTimetableIds: [],
    assignedTodoListIds: [],
    assignedTaskIds: [],
    mealWishes: [],
    userPreferences: { hiddenModules: [] },
    adminOverrides: {
      lockedModules: [],
      enforcedModules: [],
      enforcedCalendarIds: [],
      enforcedTodoListIds: [],
    },
  };
}

export function FamilyProfilesView({
  profiles,
  activeProfile,
  calendarSources,
  todoLists,
  onProfilesChanged,
  onTodoListsChanged,
  onRequestSelectProfile,
  smartHomeRooms,
}: FamilyProfilesViewProps) {
  const { lang } = useI18n();
  const [form, setForm] = useState<ProfileFormState | null>(null);
  const [initialForm, setInitialForm] = useState<ProfileFormState | null>(null);
  const [editorTab, setEditorTab] = useState<'identity' | 'permissions' | 'assignments'>('identity');
  const [liveTodoLists, setLiveTodoLists] = useState<TodoList[]>(todoLists);
  const [taskCategoryFilter, setTaskCategoryFilter] = useState<TodoCategory | 'all'>('all');
  const [wishInput, setWishInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [bannerError, setBannerError] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);

  const commitProfileOrder = async (nextOrdered: FamilyProfile[]) => {
    if (!canManage || reordering) return;
    // Optimistically update UI immediately
    onProfilesChanged(nextOrdered);
    setReordering(true);
    setBannerError('');
    try {
      const res = await reorderFamilyProfilesApi(nextOrdered.map((p) => p.id));
      if (!res.ok) {
        setBannerError(res.error || (lang === 'de' ? 'Reihenfolge konnte nicht gespeichert werden.' : 'Failed to save profile order.'));
        onProfilesChanged(profiles);
      } else if (res.profiles) {
        onProfilesChanged(res.profiles);
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'Reorder failed');
      onProfilesChanged(profiles);
    } finally {
      setReordering(false);
    }
  };

  const moveProfileByDelta = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= profiles.length) return;
    const next = [...profiles];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    void commitProfileOrder(next);
  };

  const [gcalOpen, setGcalOpen] = useState(false);
  const [gcalName, setGcalName] = useState('');
  const [gcalIdOrUrl, setGcalIdOrUrl] = useState('');
  const [gcalColor, setGcalColor] = useState('#06b6d4');
  const [gcalSaving, setGcalSaving] = useState(false);
  const [gcalError, setGcalError] = useState('');

  const regularCalendars = useMemo(
    () => calendarSources.filter((c) => c.type !== 'webuntis'),
    [calendarSources]
  );
  const timetableSources = useMemo(
    () => calendarSources.filter((c) => c.type === 'webuntis'),
    [calendarSources]
  );
  const isStrictAdmin = !activeProfile || activeProfile.role === 'admin';
  const isGodAdmin = !activeProfile || activeProfile.role === 'admin' || Boolean(activeProfile.permissions.canAccessAdmin);
  const canManage = isGodAdmin || Boolean(activeProfile?.permissions.canManageProfiles || (activeProfile?.role === 'parent' && activeProfile.permissions.canManageMembers !== false));

  const {
    draggingId: draggingProfileId,
    overId: overProfileId,
    getHandleProps: getProfileHandleProps,
    getItemProps: getProfileItemProps,
  } = usePointerReorder<string>({
    enabled: canManage,
    dataAttr: 'data-profile-reorder-id',
    onReorder: (sourceId, targetId) => {
      if (!canManage || sourceId === targetId) return;
      const from = profiles.findIndex((p) => p.id === sourceId);
      const to = profiles.findIndex((p) => p.id === targetId);
      if (from < 0 || to < 0) return;
      const next = [...profiles];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      void commitProfileOrder(next);
    },
  });

  const hydrateAllTodoLists = async (targetProfileId?: string) => {
    const adminRes = isStrictAdmin ? await fetchAdminTodoListsApi().catch(() => null) : null;
    const lists =
      adminRes?.ok && Array.isArray(adminRes.todoLists)
        ? adminRes.todoLists
        : await fetchHubDataApi()
            .then((h) => (Array.isArray(h.todoLists) ? h.todoLists : null))
            .catch(() => null);
    if (!lists) return;
    setLiveTodoLists(lists);
    onTodoListsChanged?.(lists);
    if (targetProfileId) {
      const freshTaskIds = lists
        .flatMap((l) => l.items ?? [])
        .filter((it) => getTodoItemAssigneeIds(it).includes(targetProfileId))
        .map((it) => it.id);
      setForm((prev) =>
        prev && prev.id === targetProfileId ? { ...prev, assignedTaskIds: freshTaskIds } : prev
      );
      setInitialForm((prev) =>
        prev && prev.id === targetProfileId ? { ...prev, assignedTaskIds: freshTaskIds } : prev
      );
    }
  };

  useEffect(() => {
    setLiveTodoLists(todoLists);
  }, [todoLists]);

  useEffect(() => {
    if (isStrictAdmin) {
      void hydrateAllTodoLists();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isStrictAdmin]);

  const adminCount = useMemo(() => profiles.filter((p) => p.role === 'admin').length, [profiles]);

  const profileNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of profiles) m.set(p.id, p.displayName || p.name);
    return m;
  }, [profiles]);

  const allLiveTasks = useMemo(
    () =>
      liveTodoLists.flatMap((list) =>
        (list.items ?? []).map((item) => ({
          listId: list.id,
          listName: list.name,
          listColor: list.color,
          item,
        }))
      ),
    [liveTodoLists]
  );

  const filteredLiveTasks = useMemo(() => {
    if (taskCategoryFilter === 'all') return allLiveTasks;
    return allLiveTasks.filter(({ item }) => (item.category ?? 'household') === taskCategoryFilter);
  }, [allLiveTasks, taskCategoryFilter]);

  const permissionDefs: Array<{
    key: keyof FamilyPermissions;
    label: string;
    desc: string;
    sensitive?: boolean;
  }> = [
    {
      key: 'canAccessAdmin',
      label: lang === 'de' ? 'Admin-Bereich öffnen' : 'Access Admin Area',
      desc: lang === 'de' ? 'Einstellungen, Netzwerk, Automationen & Logs' : 'Settings, network, automations & logs',
      sensitive: true,
    },
    {
      key: 'canExitKiosk',
      label: lang === 'de' ? 'Kiosk-Modus verlassen' : 'Exit Kiosk Mode',
      desc: lang === 'de' ? 'Darf den Wandtablet-Kioskmodus ohne PIN beenden' : 'Can exit wall-tablet Kiosk mode without PIN',
      sensitive: true,
    },
    {
      key: 'canManageProfiles',
      label: lang === 'de' ? 'Familienprofile bearbeiten' : 'Manage Family Profiles',
      desc: lang === 'de' ? 'Profile anlegen, Rechte ändern oder löschen' : 'Create, edit permissions, or delete profiles',
      sensitive: true,
    },
    {
      key: 'canManageSmartHome',
      label: lang === 'de' ? 'Smart Home steuern' : 'Control Smart Home',
      desc: lang === 'de' ? 'Lichter, Szenen & Thermostate schalten' : 'Control lights, scenes & thermostats',
    },
    {
      key: 'canViewCameras',
      label: lang === 'de' ? 'Kameras anzeigen' : 'View Cameras',
      desc: lang === 'de' ? 'Live-Kameras & Aufnahmen im Smart Home' : 'Live cameras & recordings in Smart Home',
      sensitive: true,
    },
    {
      key: 'canUseMedia',
      label: lang === 'de' ? 'Mediaplayer nutzen' : 'Use Media Player',
      desc: lang === 'de' ? 'Radio, Spotify & YouTube im Hub' : 'Radio, Spotify & YouTube in Hub',
    },
    {
      key: 'canViewServices',
      label: lang === 'de' ? 'Web-Dienste anzeigen' : 'View Web Services',
      desc: lang === 'de' ? 'Lokale Homelab- & Router-Links' : 'Local homelab & router web links',
    },
    {
      key: 'canViewCalendars',
      label: lang === 'de' ? 'Kalender anzeigen' : 'View Calendars',
      desc: lang === 'de' ? 'Familien- & persönliche Kalender' : 'Family & personal calendars',
    },
    {
      key: 'canEditMeals',
      label: lang === 'de' ? 'Essensplan & Rezepte bearbeiten' : 'Edit Meals & Recipes',
      desc: lang === 'de' ? 'Kalender-Mahlzeiten & Rezeptbuch ändern' : 'Modify meal calendar & recipe book',
    },
    {
      key: 'canEditShopping',
      label: lang === 'de' ? 'Einkaufsliste bearbeiten' : 'Edit Shopping List',
      desc:
        lang === 'de'
          ? 'Artikel hinzufügen, abhaken & an Bring! senden (Benutzer/Kinder: nur Vorschläge)'
          : 'Add, check items & sync to Bring! (members/children: suggestions only)',
    },
    {
      key: 'canEditInventory',
      label: lang === 'de' ? 'Vorräte bearbeiten' : 'Edit Pantry',
      desc:
        lang === 'de'
          ? 'Vorräte anlegen, ändern & löschen sowie Produktkatalog pflegen'
          : 'Add, edit & delete pantry stock and maintain the product catalog',
    },
    {
      key: 'canEditTodos',
      label: lang === 'de' ? 'Aufgaben bearbeiten' : 'Edit Tasks',
      desc: lang === 'de' ? 'Aufgaben erstellen, abhaken & löschen' : 'Create, complete & delete tasks',
    },
    {
      key: 'canChangeOwnPin',
      label: lang === 'de' ? 'Eigene PIN ändern (delegierbar)' : 'Change Own PIN (delegatable)',
      desc:
        lang === 'de'
          ? 'Profilinhaber darf seine eigene 4-stellige PIN im Profilbereich ändern'
          : 'Profile owner may change their own 4-digit PIN in My Profile',
      sensitive: true,
    },
    {
      key: 'canManageMembers',
      label: lang === 'de' ? 'Mitglieder-/Kinder-Profile verwalten' : 'Manage Member / Child Profiles',
      desc:
        lang === 'de'
          ? 'Für Eltern: darf Benutzer-/Kinder-Profile innerhalb der Admin-Vorgaben anpassen'
          : 'For parents: may configure member/child profiles within Admin rules',
      sensitive: true,
    },
  ];

  const openCreate = () => {
    setBannerError('');
    setFormError('');
    setWishInput('');
    setTaskCategoryFilter('all');
    setEditorTab('identity');
    setInitialForm(null);
    setForm(createBlankForm());
    void hydrateAllTodoLists();
  };

  const openEdit = (profile: FamilyProfile) => {
    setBannerError('');
    const assignedTaskIds = liveTodoLists
      .flatMap((l) => l.items ?? [])
      .filter((it) => getTodoItemAssigneeIds(it).includes(profile.id))
      .map((it) => it.id);
    setTaskCategoryFilter('all');
    setFormError('');
    setWishInput('');
    setEditorTab('identity');
    const nextState: ProfileFormState = {
      id: profile.id,
      name: profile.name,
      displayName: profile.displayName || profile.name,
      avatar: profile.avatar ?? '',
      avatarImageUrl: profile.avatarImageUrl,
      initials: profile.initials ?? getProfileInitials(profile),
      color: profile.color,
      backgroundImageUrl: profile.backgroundImageUrl,
      role: profile.role,
      hasPin: Boolean(profile.hasPin),
      pin: '',
      pinAction: 'keep',
      permissions: { ...profile.permissions },
      assignedCalendarIds: [...profile.assignedCalendarIds],
      assignedTimetableIds: [...profile.assignedTimetableIds],
      assignedTodoListIds: [...profile.assignedTodoListIds],
      assignedTaskIds,
      mealWishes: [...profile.mealWishes],
      adminOverrides: {
        lockedModules: [...(profile.adminOverrides?.lockedModules ?? [])],
        enforcedModules: [...(profile.adminOverrides?.enforcedModules ?? [])],
        enforcedCalendarIds: [...(profile.adminOverrides?.enforcedCalendarIds ?? [])],
        enforcedTodoListIds: [...(profile.adminOverrides?.enforcedTodoListIds ?? [])],
        lockCameraAccess: Boolean(profile.adminOverrides?.lockCameraAccess),
      },
      parentOverrides: {
        lockedModules: [...(profile.parentOverrides?.lockedModules ?? [])],
        enforcedModules: [...(profile.parentOverrides?.enforcedModules ?? [])],
        enforcedCalendarIds: [...(profile.parentOverrides?.enforcedCalendarIds ?? [])],
        enforcedTodoListIds: [...(profile.parentOverrides?.enforcedTodoListIds ?? [])],
      },
      userPreferences: {
        hiddenModules: [...(profile.userPreferences?.hiddenModules ?? [])],
        ...(normalizeProfileCalendarView(profile.userPreferences?.defaultCalendarView)
          ? { defaultCalendarView: normalizeProfileCalendarView(profile.userPreferences?.defaultCalendarView) }
          : {}),
        ...(normalizeProfileWebUntisView(profile.userPreferences?.defaultWebUntisView)
          ? { defaultWebUntisView: normalizeProfileWebUntisView(profile.userPreferences?.defaultWebUntisView) }
          : {}),
        ...(normalizeProfileTodoView(profile.userPreferences?.defaultTodoView)
          ? { defaultTodoView: normalizeProfileTodoView(profile.userPreferences?.defaultTodoView) }
          : {}),
      },
    };
    setInitialForm(JSON.parse(JSON.stringify(nextState)) as ProfileFormState);
    setForm(nextState);
    // Hydrate ALL current lists & tasks unfiltered from backend so newly created lists/tasks always appear
    void hydrateAllTodoLists(profile.id);
  };

  const handleRoleChange = (nextRole: FamilyRole) => {
    if (!form) return;
    // Never overwrite custom per-profile permissions when clicking the already active role
    if (nextRole === form.role) return;
    // Prevent downgrading the last admin
    if (form.id && form.role === 'admin' && nextRole !== 'admin' && adminCount <= 1) {
      setFormError(
        lang === 'de'
          ? 'Das letzte Admin-/Eltern-Profil kann nicht herabgestuft werden.'
          : 'Cannot downgrade the last Admin/Parent profile.'
      );
      return;
    }
    setFormError('');
    setForm({
      ...form,
      role: nextRole,
      permissions: rolePresetPermissions(nextRole),
    });
  };

  const toggleId = (
    field: 'assignedCalendarIds' | 'assignedTimetableIds' | 'assignedTodoListIds',
    id: string
  ) => {
    if (!form) return;
    if (field === 'assignedTodoListIds' && !isStrictAdmin) return;
    const set = new Set(form[field]);
    if (set.has(id)) set.delete(id);
    else set.add(id);
    setForm({ ...form, [field]: Array.from(set) });
  };

  const toggleTaskId = (taskId: string) => {
    if (!form || !isStrictAdmin) return;
    const set = new Set(form.assignedTaskIds ?? []);
    if (set.has(taskId)) set.delete(taskId);
    else set.add(taskId);
    setForm({ ...form, assignedTaskIds: Array.from(set) });
  };

  const toggleBulkTaskIds = (taskIds: string[], select: boolean) => {
    if (!form || !isStrictAdmin) return;
    const set = new Set(form.assignedTaskIds ?? []);
    for (const tid of taskIds) {
      if (select) set.add(tid);
      else set.delete(tid);
    }
    setForm({ ...form, assignedTaskIds: Array.from(set) });
  };

  const addWish = () => {
    const trimmed = wishInput.trim();
    if (!form || !trimmed) return;
    if (!form.mealWishes.includes(trimmed)) {
      setForm({ ...form, mealWishes: [...form.mealWishes, trimmed] });
    }
    setWishInput('');
  };

  const handleSave = async () => {
    if (!form) return;
    const trimmedName = form.name.trim();
    const trimmedDisplay = (form.displayName || '').trim() || trimmedName;
    if (!trimmedName) {
      setFormError(lang === 'de' ? 'Bitte gib einen Profilnamen ein.' : 'Please enter a profile name.');
      setEditorTab('identity');
      return;
    }

    const dup = profiles.some(
      (p) => p.id !== form.id && p.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (dup) {
      setFormError(
        lang === 'de'
          ? `Ein Profil mit dem Namen „${trimmedName}“ existiert bereits.`
          : `A profile named "${trimmedName}" already exists.`
      );
      setEditorTab('identity');
      return;
    }

    if (form.pinAction === 'set' && !/^\d{4}$/.test((form.pin ?? '').trim())) {
      setFormError(
        lang === 'de'
          ? 'Der PIN muss genau aus 4 Ziffern (0–9) bestehen.'
          : 'PIN must be exactly 4 digits (0–9).'
      );
      setEditorTab('identity');
      return;
    }

    const isEdit = Boolean(form.id && initialForm);
    const sameList = (a?: string[], b?: string[]) => {
      const sa = [...(a ?? [])].sort();
      const sb = [...(b ?? [])].sort();
      return sa.length === sb.length && sa.every((v, i) => v === sb[i]);
    };

    // For edits, send ONLY fields actually changed in the modal so role/permissions/other fields are never unintentionally overwritten
    const editPayload: Partial<FamilyProfilePayload> = {};
    if (isEdit && initialForm) {
      if (trimmedName !== initialForm.name.trim()) editPayload.name = trimmedName;
      if (trimmedDisplay !== ((initialForm.displayName || '').trim() || initialForm.name.trim())) {
        editPayload.displayName = trimmedDisplay;
      }
      if ((form.avatar ?? '') !== (initialForm.avatar ?? '')) editPayload.avatar = form.avatar ?? '';
      const nextInitials = (form.initials || '').trim().slice(0, 3).toUpperCase() || undefined;
      const prevInitials = (initialForm.initials || '').trim().slice(0, 3).toUpperCase() || undefined;
      if (nextInitials !== prevInitials) editPayload.initials = nextInitials;
      if (form.color !== initialForm.color) editPayload.color = form.color;
      if (form.role !== initialForm.role) editPayload.role = form.role;
      if (JSON.stringify(form.permissions) !== JSON.stringify(initialForm.permissions)) {
        editPayload.permissions = form.permissions;
      }
      if (!sameList(form.assignedCalendarIds, initialForm.assignedCalendarIds)) {
        editPayload.assignedCalendarIds = form.assignedCalendarIds;
      }
      if (!sameList(form.assignedTimetableIds, initialForm.assignedTimetableIds)) {
        editPayload.assignedTimetableIds = form.assignedTimetableIds;
      }
      if (!sameList(form.mealWishes, initialForm.mealWishes)) {
        editPayload.mealWishes = form.mealWishes;
      }
      if (JSON.stringify(form.adminOverrides ?? {}) !== JSON.stringify(initialForm.adminOverrides ?? {})) {
        editPayload.adminOverrides = form.adminOverrides;
      }
      if (JSON.stringify(form.parentOverrides ?? {}) !== JSON.stringify(initialForm.parentOverrides ?? {})) {
        editPayload.parentOverrides = form.parentOverrides;
      }
      if (
        (form.userPreferences?.defaultCalendarView ?? '') !== (initialForm.userPreferences?.defaultCalendarView ?? '') ||
        (form.userPreferences?.defaultWebUntisView ?? '') !== (initialForm.userPreferences?.defaultWebUntisView ?? '') ||
        (form.userPreferences?.defaultTodoView ?? '') !== (initialForm.userPreferences?.defaultTodoView ?? '')
      ) {
        const calView = normalizeProfileCalendarView(form.userPreferences?.defaultCalendarView);
        const untisView = normalizeProfileWebUntisView(form.userPreferences?.defaultWebUntisView);
        const todoView = normalizeProfileTodoView(form.userPreferences?.defaultTodoView);
        editPayload.userPreferences = {
          hiddenModules: form.userPreferences?.hiddenModules ?? [],
          ...(calView ? { defaultCalendarView: calView } : {}),
          ...(untisView ? { defaultWebUntisView: untisView } : {}),
          ...(todoView ? { defaultTodoView: todoView } : {}),
        };
      }
      if (isStrictAdmin) {
        if (!sameList(form.assignedTodoListIds, initialForm.assignedTodoListIds)) {
          editPayload.assignedTodoListIds = form.assignedTodoListIds;
        }
        if (!sameList(form.assignedTaskIds, initialForm.assignedTaskIds)) {
          editPayload.assignedTaskIds = form.assignedTaskIds ?? [];
          editPayload.syncTodoAssignments = true;
        }
      }
      if (form.pinAction === 'set') editPayload.pin = (form.pin ?? '').trim();
      else if (form.pinAction === 'clear') editPayload.pin = '';
    }

    const createPayload: FamilyProfilePayload = {
      name: trimmedName,
      displayName: trimmedDisplay,
      avatar: form.avatar ?? '',
      initials: (form.initials || '').trim().slice(0, 3).toUpperCase() || undefined,
      color: form.color,
      role: form.role,
      permissions: form.permissions,
      assignedCalendarIds: form.assignedCalendarIds,
      assignedTimetableIds: form.assignedTimetableIds,
      assignedTodoListIds: isStrictAdmin ? form.assignedTodoListIds : [],
      ...(isStrictAdmin
        ? {
            assignedTaskIds: form.assignedTaskIds ?? [],
            syncTodoAssignments: true,
          }
        : {}),
      mealWishes: form.mealWishes,
      adminOverrides: form.adminOverrides,
      parentOverrides: form.parentOverrides,
      ...(form.userPreferences?.defaultCalendarView ||
      form.userPreferences?.defaultWebUntisView ||
      form.userPreferences?.defaultTodoView
        ? {
            userPreferences: {
              hiddenModules: [],
              ...(normalizeProfileCalendarView(form.userPreferences?.defaultCalendarView)
                ? { defaultCalendarView: normalizeProfileCalendarView(form.userPreferences?.defaultCalendarView) }
                : {}),
              ...(normalizeProfileWebUntisView(form.userPreferences?.defaultWebUntisView)
                ? { defaultWebUntisView: normalizeProfileWebUntisView(form.userPreferences?.defaultWebUntisView) }
                : {}),
              ...(normalizeProfileTodoView(form.userPreferences?.defaultTodoView)
                ? { defaultTodoView: normalizeProfileTodoView(form.userPreferences?.defaultTodoView) }
                : {}),
            },
          }
        : {}),
      ...(form.pinAction === 'set'
        ? { pin: (form.pin ?? '').trim() }
        : form.pinAction === 'clear'
          ? { pin: '' }
          : {}),
    };

    setSaving(true);
    setFormError('');
    try {
      const res = form.id
        ? await updateFamilyProfileApi(form.id, editPayload)
        : await createFamilyProfileApi(createPayload);
      if (!res.ok || !res.profiles) {
        setFormError(res.error || (lang === 'de' ? 'Speichern fehlgeschlagen.' : 'Failed to save profile.'));
        return;
      }
      onProfilesChanged(res.profiles);
      if (res.todoLists) {
        setLiveTodoLists(res.todoLists);
        onTodoListsChanged?.(res.todoLists);
      }
      setInitialForm(null);
      setForm(null);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (profile: FamilyProfile) => {
    if (profile.role === 'admin' && adminCount <= 1) {
      setBannerError(
        lang === 'de'
          ? 'Das letzte Admin-/Eltern-Profil ist geschützt und kann nicht gelöscht werden.'
          : 'The last Admin/Parent profile is protected and cannot be deleted.'
      );
      return;
    }
    setDeletingId(profile.id);
    setBannerError('');
    try {
      const res = await deleteFamilyProfileApi(profile.id);
      if (!res.ok || !res.profiles) {
        setBannerError(res.error || (lang === 'de' ? 'Löschen fehlgeschlagen.' : 'Delete failed.'));
        return;
      }
      onProfilesChanged(res.profiles);
    } finally {
      setDeletingId(null);
    }
  };

  const roleBadgeClass = (role: FamilyRole) =>
    role === 'admin'
      ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
      : role === 'member'
        ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
        : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200';

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="np-card flex flex-wrap items-center justify-between gap-4 rounded-3xl p-5">
        <div className="flex items-center gap-3.5">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-500/20 to-indigo-500/20 text-cyan-300 ring-1 ring-cyan-500/30">
            <Users className="h-6 w-6" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white">
              {lang === 'de' ? 'Familienverwaltung & Rollen' : 'Family Management & Roles'}
            </h2>
            <p className="text-xs text-slate-400">
              {lang === 'de'
                ? 'Profile, Rollen, 4-stelliger PIN-Schutz, Berechtigungsmatrix sowie Kalender-, Stundenplan-, Aufgaben- & Essens-Zuweisungen.'
                : 'Profiles, roles, 4-digit PIN protection, permission matrix, and calendar, timetable, task & meal assignments.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManage && (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400"
            >
              <Plus className="h-4 w-4" />
              <span>{lang === 'de' ? 'Neues Profil' : 'New Profile'}</span>
            </button>
          )}
        </div>
      </div>

      {!canManage && activeProfile && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          <span className="flex items-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>
              {lang === 'de'
                ? `Das aktive Profil „${activeProfile.displayName}“ hat keine Berechtigung zum Bearbeiten von Profilen. Wechsle zu einem Admin-/Eltern-Profil.`
                : `Active profile "${activeProfile.displayName}" does not have permission to edit profiles. Switch to an Admin/Parent profile.`}
            </span>
          </span>
          <button
            type="button"
            onClick={() => {
              const admin = profiles.find((p) => p.role === 'admin');
              if (admin) onRequestSelectProfile(admin.id);
            }}
            className="rounded-xl border border-amber-400/40 bg-amber-500/20 px-3 py-1 font-semibold text-amber-200 hover:bg-amber-500/30"
          >
            {lang === 'de' ? 'Zu Admin wechseln' : 'Switch to Admin'}
          </button>
        </div>
      )}

      {bannerError && (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{bannerError}</span>
          </span>
          <button type="button" onClick={() => setBannerError('')} className="text-rose-300 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Profile Cards Grid */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
        {profiles.map((profile, idx) => {
          const isActive = activeProfile?.id === profile.id;
          const isLastAdmin = profile.role === 'admin' && adminCount <= 1;
          const calCount = profile.assignedCalendarIds.length;
          const ttCount = profile.assignedTimetableIds.length;
          const todoCount = profile.assignedTodoListIds.length;
          const isDraggingThis = draggingProfileId === profile.id;
          const isOverThis = overProfileId === profile.id;

          return (
            <div
              key={profile.id}
              data-profile-card-id={profile.id}
              {...(canManage ? getProfileItemProps(profile.id) : {})}
              className={`np-card oh-profile-bg-wrap flex flex-col justify-between rounded-3xl p-5 transition ${
                isDraggingThis
                  ? 'scale-[0.99] opacity-65 ring-2 ring-amber-400/70'
                  : isOverThis
                    ? 'ring-2 ring-cyan-400/80'
                    : isActive
                      ? 'ring-2 ring-cyan-400/70'
                      : 'hover:border-slate-700'
              }`}
              style={{ borderTop: `3px solid ${profile.color}` }}
            >
              {profile.backgroundImageUrl && (
                <>
                  <img
                    src={profile.backgroundImageUrl}
                    alt=""
                    aria-hidden="true"
                    className="oh-profile-bg-img"
                  />
                  <div className="oh-profile-bg-scrim" aria-hidden="true" />
                </>
              )}
              <div className="space-y-4">
                {/* Identity Row */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <ProfileAvatar profile={profile} size="lg" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="truncate text-base font-bold text-white">
                          {profile.displayName || profile.name}
                        </h3>
                        {isActive && (
                          <span className="shrink-0 rounded-md bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-bold text-cyan-300 uppercase">
                            {lang === 'de' ? 'Aktiv' : 'Active'}
                          </span>
                        )}
                      </div>
                      {profile.displayName && profile.displayName !== profile.name && (
                        <div className="truncate text-[11px] text-slate-400">{profile.name}</div>
                      )}
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10px] font-semibold ${roleBadgeClass(
                            profile.role
                          )}`}
                        >
                          {profile.role === 'admin' && <Shield className="h-2.5 w-2.5" />}
                          {getRoleLabel(profile.role, lang)}
                        </span>
                        {profile.hasPin && (
                          <span className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                            <Lock className="h-2.5 w-2.5" /> PIN
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  {canManage && profiles.length > 1 && (
                    <div className="flex shrink-0 items-center gap-1">
                      <span
                        {...getProfileHandleProps(profile.id)}
                        role="button"
                        tabIndex={0}
                        aria-label={lang === 'de' ? `${profile.displayName || profile.name} ziehen zum Sortieren` : `Drag ${profile.displayName || profile.name} to reorder`}
                        title={lang === 'de' ? 'Ziehen zum Sortieren' : 'Drag to reorder'}
                        className="inline-flex h-[44px] w-[44px] cursor-grab items-center justify-center rounded-lg border border-slate-800 bg-slate-900/90 text-slate-400 hover:border-amber-400/50 hover:text-amber-300 active:cursor-grabbing"
                      >
                        <GripVertical className="h-3.5 w-3.5" />
                      </span>
                      <button
                        type="button"
                        disabled={idx === 0 || reordering}
                        onClick={() => moveProfileByDelta(idx, -1)}
                        aria-label={lang === 'de' ? `${profile.displayName || profile.name} nach links verschieben` : `Move ${profile.displayName || profile.name} left`}
                        title={lang === 'de' ? 'Nach links (weiter vorne in der Leiste)' : 'Move left (earlier in bar)'}
                        className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-lg border border-slate-800 bg-slate-900/90 text-slate-300 hover:border-cyan-500/40 hover:text-cyan-300 disabled:cursor-not-allowed disabled:opacity-30"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === profiles.length - 1 || reordering}
                        onClick={() => moveProfileByDelta(idx, 1)}
                        aria-label={lang === 'de' ? `${profile.displayName || profile.name} nach rechts verschieben` : `Move ${profile.displayName || profile.name} right`}
                        title={lang === 'de' ? 'Nach rechts (weiter hinten in der Leiste)' : 'Move right (later in bar)'}
                        className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-lg border border-slate-800 bg-slate-900/90 text-slate-300 hover:border-cyan-500/40 hover:text-cyan-300 disabled:cursor-not-allowed disabled:opacity-30"
                      >
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Permission Matrix Pills */}
                <div>
                  <div className="mb-1.5 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
                    {lang === 'de' ? 'Berechtigungen' : 'Permissions'}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        ['canAccessAdmin', lang === 'de' ? 'Admin' : 'Admin'],
                        ['canExitKiosk', lang === 'de' ? 'Kiosk verlassen' : 'Exit Kiosk'],
                        ['canManageProfiles', lang === 'de' ? 'Profile' : 'Profiles'],
                        ['canManageSmartHome', 'Smart Home'],
                        ['canViewCameras', lang === 'de' ? 'Kameras' : 'Cameras'],
                        ['canUseMedia', lang === 'de' ? 'Medien' : 'Media'],
                        ['canEditMeals', lang === 'de' ? 'Essen' : 'Meals'],
                        ['canEditShopping', lang === 'de' ? 'Einkauf' : 'Shopping'],
                        ['canEditInventory', lang === 'de' ? 'Vorräte' : 'Pantry'],
                        ['canEditTodos', lang === 'de' ? 'Aufgaben' : 'Tasks'],
                      ] as Array<[keyof FamilyPermissions, string]>
                    ).map(([key, label]) => {
                      const allowed = profile.permissions[key];
                      return (
                        <span
                          key={key}
                          className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10px] font-medium ${
                            allowed
                              ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                              : 'border border-slate-800 bg-slate-950/70 text-slate-500 line-through'
                          }`}
                        >
                          {allowed && <Check className="h-2.5 w-2.5" />}
                          {label}
                        </span>
                      );
                    })}
                  </div>
                </div>

                {/* Assignments Summary */}
                <div className="grid grid-cols-3 gap-2 rounded-2xl border border-slate-800/80 bg-slate-950/60 p-2.5 text-center text-[11px]">
                  <div>
                    <div className="flex items-center justify-center gap-1 text-slate-400">
                      <Calendar className="h-3 w-3 text-cyan-400" />
                      <span className="font-mono font-bold text-white">
                        {calCount || (lang === 'de' ? 'Alle' : 'All')}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-500">{lang === 'de' ? 'Kalender' : 'Calendars'}</div>
                  </div>
                  <div>
                    <div className="flex items-center justify-center gap-1 text-slate-400">
                      <GraduationCap className="h-3 w-3 text-amber-400" />
                      <span className="font-mono font-bold text-white">
                        {ttCount || (lang === 'de' ? 'Alle' : 'All')}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-500">{lang === 'de' ? 'Stundenplan' : 'Timetable'}</div>
                  </div>
                  <div>
                    <div className="flex items-center justify-center gap-1 text-slate-400">
                      <CheckSquare className="h-3 w-3 text-emerald-400" />
                      <span className="font-mono font-bold text-white">
                        {todoCount || (lang === 'de' ? 'Alle' : 'All')}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-500">{lang === 'de' ? 'Aufgaben' : 'Tasks'}</div>
                  </div>
                </div>

                {/* Meal Wishes */}
                {profile.mealWishes.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Heart className="h-3 w-3 shrink-0 text-rose-400" />
                    {profile.mealWishes.slice(0, 4).map((w) => (
                      <span
                        key={w}
                        className="rounded-lg border border-rose-500/20 bg-rose-500/10 px-2 py-0.5 text-[10px] text-rose-200"
                      >
                        {w}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Card Footer Actions */}
              <div className="mt-5 flex items-center justify-between gap-2 border-t border-slate-800/80 pt-3.5">
                <button
                  type="button"
                  onClick={() => onRequestSelectProfile(isActive ? '' : profile.id)}
                  className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                    isActive
                      ? 'border border-cyan-500/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25'
                      : 'bg-slate-800 text-white hover:bg-slate-700'
                  }`}
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  <span>
                    {isActive
                      ? lang === 'de'
                        ? 'Deaktivieren'
                        : 'Deactivate'
                      : lang === 'de'
                        ? 'Aktivieren'
                        : 'Activate'}
                  </span>
                </button>

                {canManage && (
                  <>
                    <button
                      type="button"
                      onClick={() => openEdit(profile)}
                      title={lang === 'de' ? 'Profil bearbeiten' : 'Edit profile'}
                      className="rounded-xl border border-slate-700 bg-slate-900 p-2 text-slate-300 hover:border-cyan-500/40 hover:text-cyan-300"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={isLastAdmin || deletingId === profile.id}
                      onClick={() => void handleDelete(profile)}
                      title={
                        isLastAdmin
                          ? lang === 'de'
                            ? 'Letztes Admin-Profil kann nicht gelöscht werden'
                            : 'Cannot delete the last Admin profile'
                          : lang === 'de'
                            ? 'Profil löschen'
                            : 'Delete profile'
                      }
                      className="rounded-xl border border-slate-700 bg-slate-900 p-2 text-slate-400 hover:border-rose-500/40 hover:text-rose-400 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Create / Edit Profile Modal */}
      {form && (
        <Dialog
          open={true}
          onClose={() => setForm(null)}
          ariaLabel={
            form.id
              ? lang === 'de'
                ? 'Familienprofil bearbeiten'
                : 'Edit Family Profile'
              : lang === 'de'
                ? 'Neues Familienprofil anlegen'
                : 'Create Family Profile'
          }
          panelClassName="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
        >
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
              <div className="flex items-center gap-3">
                <ProfileAvatar
                  profile={{
                    name: form.name || 'Profil',
                    displayName: form.displayName || form.name || 'Profil',
                    avatar: form.avatar,
                    initials: form.initials,
                    color: form.color,
                    hasPin: form.pinAction === 'set' || (form.pinAction === 'keep' && form.hasPin),
                  }}
                  size="md"
                />
                <div>
                  <h3 className="text-base font-bold text-white">
                    {form.id
                      ? lang === 'de'
                        ? 'Familienprofil bearbeiten'
                        : 'Edit Family Profile'
                      : lang === 'de'
                        ? 'Neues Familienprofil anlegen'
                        : 'Create Family Profile'}
                  </h3>
                  <p className="text-[11px] text-slate-400">{getRoleLabel(form.role, lang)}</p>
                </div>
              </div>
              <button type="button" onClick={() => setForm(null)} className="rounded-xl p-1.5 text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Modal Sub-Tabs */}
            <div className="flex gap-1 border-b border-slate-800 bg-slate-950/60 px-6 py-2.5 text-xs">
              {(
                [
                  ['identity', lang === 'de' ? '1. Profil, Rolle & PIN' : '1. Identity, Role & PIN'],
                  ['permissions', lang === 'de' ? '2. Berechtigungsmatrix' : '2. Permissions'],
                  ['assignments', lang === 'de' ? '3. Zuweisungen & Wünsche' : '3. Assignments & Wishes'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setEditorTab(id)}
                  className={`rounded-xl px-3 py-1.5 font-semibold transition ${
                    editorTab === id
                      ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Modal Body */}
            <div className="flex-1 space-y-5 overflow-y-auto p-6">
              {formError && (
                <div className="flex items-center gap-2 rounded-2xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {editorTab === 'identity' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-400 uppercase">
                        {lang === 'de' ? 'Vollname *' : 'Full Name *'}
                      </label>
                      <input
                        type="text"
                        autoFocus
                        value={form.name}
                        onChange={(e) => setForm({ ...form, name: e.target.value })}
                        placeholder={lang === 'de' ? 'z. B. Norman Thiel' : 'e.g. Alex Miller'}
                        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-cyan-500/60 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-400 uppercase">
                        {lang === 'de' ? 'Anzeigename (Header/Kiosk)' : 'Display Name (Header/Kiosk)'}
                      </label>
                      <input
                        type="text"
                        value={form.displayName ?? ''}
                        onChange={(e) => setForm({ ...form, displayName: e.target.value })}
                        placeholder={lang === 'de' ? 'z. B. Papa' : 'e.g. Dad'}
                        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-cyan-500/60 focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Default Calendar, WebUntis & Tasks Sub-Views */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1.5 block text-[11px] font-semibold text-slate-400 uppercase">
                        {lang === 'de' ? 'Standard-Kalenderansicht' : 'Default Calendar View'}
                      </label>
                      <select
                        data-testid="admin-profile-default-calendar-view-select"
                        value={form.userPreferences?.defaultCalendarView ?? ''}
                        onChange={(e) => {
                          const next = normalizeProfileCalendarView(e.target.value);
                          setForm({
                            ...form,
                            userPreferences: {
                              hiddenModules: form.userPreferences?.hiddenModules ?? [],
                              ...(next ? { defaultCalendarView: next as ProfileCalendarView } : {}),
                              ...(form.userPreferences?.defaultWebUntisView
                                ? { defaultWebUntisView: form.userPreferences.defaultWebUntisView }
                                : {}),
                              ...(form.userPreferences?.defaultTodoView
                                ? { defaultTodoView: form.userPreferences.defaultTodoView }
                                : {}),
                            },
                          });
                        }}
                        className="min-h-[44px] w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-cyan-500/60 focus:outline-none"
                      >
                        <option value="">{lang === 'de' ? 'Standard (Woche)' : 'Default (Week)'}</option>
                        {ALL_PROFILE_CALENDAR_VIEWS.map((view) => (
                          <option key={view} value={view}>
                            {CALENDAR_VIEW_LABELS[view][lang]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[11px] font-semibold text-slate-400 uppercase">
                        {lang === 'de' ? 'Standard-WebUntis-Ansicht' : 'Default WebUntis View'}
                      </label>
                      <select
                        data-testid="admin-profile-default-webuntis-view-select"
                        value={form.userPreferences?.defaultWebUntisView ?? ''}
                        onChange={(e) => {
                          const next = normalizeProfileWebUntisView(e.target.value);
                          setForm({
                            ...form,
                            userPreferences: {
                              hiddenModules: form.userPreferences?.hiddenModules ?? [],
                              ...(form.userPreferences?.defaultCalendarView
                                ? { defaultCalendarView: form.userPreferences.defaultCalendarView }
                                : {}),
                              ...(next ? { defaultWebUntisView: next as ProfileWebUntisView } : {}),
                              ...(form.userPreferences?.defaultTodoView
                                ? { defaultTodoView: form.userPreferences.defaultTodoView }
                                : {}),
                            },
                          });
                        }}
                        className="min-h-[44px] w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-cyan-500/60 focus:outline-none"
                      >
                        <option value="">{lang === 'de' ? 'Standard (Wochenplan)' : 'Default (Week)'}</option>
                        {ALL_PROFILE_WEBUNTIS_VIEWS.map((view) => (
                          <option key={view} value={view}>
                            {WEBUNTIS_VIEW_LABELS[view][lang]}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[11px] font-semibold text-slate-400 uppercase">
                        {lang === 'de' ? 'Standard-Aufgabenansicht' : 'Default Tasks View'}
                      </label>
                      <select
                        data-testid="admin-profile-default-todo-view-select"
                        value={form.userPreferences?.defaultTodoView ?? ''}
                        onChange={(e) => {
                          const next = normalizeProfileTodoView(e.target.value);
                          setForm({
                            ...form,
                            userPreferences: {
                              hiddenModules: form.userPreferences?.hiddenModules ?? [],
                              ...(form.userPreferences?.defaultCalendarView
                                ? { defaultCalendarView: form.userPreferences.defaultCalendarView }
                                : {}),
                              ...(form.userPreferences?.defaultWebUntisView
                                ? { defaultWebUntisView: form.userPreferences.defaultWebUntisView }
                                : {}),
                              ...(next ? { defaultTodoView: next as ProfileTodoView } : {}),
                            },
                          });
                        }}
                        className="min-h-[44px] w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-cyan-500/60 focus:outline-none"
                      >
                        <option value="">{lang === 'de' ? 'Standard (Woche)' : 'Default (Week)'}</option>
                        {ALL_PROFILE_TODO_VIEWS.map((view) => (
                          <option key={view} value={view}>
                            {TODO_VIEW_LABELS[view][lang]}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Role Selector */}
                  <div>
                    <label className="mb-1.5 block text-[11px] font-semibold text-slate-400 uppercase">
                      {lang === 'de' ? 'Rolle (setzt Standard-Berechtigungen)' : 'Role (applies default permissions)'}
                    </label>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {(
                        [
                          {
                            id: 'admin' as FamilyRole,
                            title: lang === 'de' ? 'Admin (Verwaltung)' : 'Admin (God Mode)',
                            sub: lang === 'de' ? 'Vollzugriff, Kameras & Delegation' : 'Full access, cameras & delegation',
                          },
                          {
                            id: 'parent' as FamilyRole,
                            title: lang === 'de' ? 'Eltern' : 'Parent',
                            sub: lang === 'de' ? 'Alltag + Benutzer/Kinder verwalten' : 'Daily use + manage members',
                          },
                          {
                            id: 'member' as FamilyRole,
                            title: lang === 'de' ? 'Benutzer / Kind' : 'Member / Child',
                            sub: lang === 'de' ? 'Einheitliches Familienmitglied' : 'Unified family member',
                          },
                        ] as const
                      ).map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          disabled={!isGodAdmin}
                          onClick={() => handleRoleChange(r.id)}
                          className={`rounded-2xl border p-3 text-left transition ${
                            !isGodAdmin ? 'cursor-not-allowed opacity-60' : ''
                          } ${
                            form.role === r.id
                              ? 'border-cyan-500/60 bg-cyan-500/10 text-white'
                              : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                          }`}
                        >
                          <div className="text-xs font-bold">{r.title}</div>
                          <div className="mt-0.5 text-[10px] text-slate-400">{r.sub}</div>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Avatar / Initials & Color */}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-[11px] font-semibold text-slate-400 uppercase">
                        {lang === 'de' ? 'Profilfoto (rund) & Fallback-Avatar' : 'Profile Photo (Circle) & Fallback Avatar'}
                      </label>
                      {form.id && (
                        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-2xl border border-slate-800 bg-slate-950/60 p-3">
                          <ProfileAvatar
                            profile={{
                              name: form.name || 'OH',
                              displayName: form.displayName || form.name || 'OH',
                              avatar: form.avatar,
                              avatarImageUrl: form.avatarImageUrl,
                              initials: form.initials,
                              color: form.color,
                            }}
                            size="lg"
                          />
                          <div className="flex flex-wrap items-center gap-2">
                            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25">
                              <ImagePlus className="h-3.5 w-3.5" />
                              <span>{lang === 'de' ? 'Profilfoto hochladen' : 'Upload Photo'}</span>
                              <input
                                type="file"
                                accept="image/jpeg,image/png,image/webp"
                                className="hidden"
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  e.target.value = '';
                                  if (!file || !form.id) return;
                                  if (file.size > 3 * 1024 * 1024) {
                                    setFormError(
                                      lang === 'de'
                                        ? 'Das Profilfoto darf maximal 3 MB groß sein.'
                                        : 'Profile photo must be 3 MB or smaller.'
                                    );
                                    return;
                                  }
                                  setFormError('');
                                  const reader = new FileReader();
                                  reader.onload = async () => {
                                    const dataUrl = typeof reader.result === 'string' ? reader.result : '';
                                    if (!dataUrl || !form.id) return;
                                    const res = await uploadProfileAvatarApi(form.id, dataUrl);
                                    if (!res.ok) {
                                      setFormError(
                                        res.error ||
                                          (lang === 'de' ? 'Upload fehlgeschlagen.' : 'Upload failed.')
                                      );
                                      return;
                                    }
                                    if (res.profile) {
                                      setForm((prev) =>
                                        prev
                                          ? { ...prev, avatarImageUrl: res.profile?.avatarImageUrl }
                                          : prev
                                      );
                                    }
                                    if (res.profiles) onProfilesChanged(res.profiles);
                                  };
                                  reader.readAsDataURL(file);
                                }}
                              />
                            </label>
                            {form.avatarImageUrl && (
                              <button
                                type="button"
                                onClick={async () => {
                                  if (!form.id) return;
                                  setFormError('');
                                  const res = await deleteProfileAvatarApi(form.id);
                                  if (!res.ok) {
                                    setFormError(
                                      res.error ||
                                        (lang === 'de'
                                          ? 'Profilfoto konnte nicht entfernt werden.'
                                          : 'Could not remove profile photo.')
                                    );
                                    return;
                                  }
                                  setForm((prev) =>
                                    prev ? { ...prev, avatarImageUrl: undefined } : prev
                                  );
                                  if (res.profiles) onProfilesChanged(res.profiles);
                                }}
                                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/20"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                <span>{lang === 'de' ? 'Foto entfernen' : 'Remove Photo'}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                      <div className="flex flex-wrap gap-1.5">
                        {AVATAR_EMOJIS.map((em) => (
                          <button
                            key={em || 'initials'}
                            type="button"
                            onClick={() => setForm({ ...form, avatar: em })}
                            className={`flex h-9 w-9 items-center justify-center rounded-xl border text-sm transition ${
                              (form.avatar ?? '') === em
                                ? 'border-cyan-400 bg-cyan-500/20 text-white'
                                : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700'
                            }`}
                            title={em ? em : lang === 'de' ? 'Initialen verwenden' : 'Use initials'}
                          >
                            {em || <span className="text-[10px] font-bold">AB</span>}
                          </button>
                        ))}
                      </div>
                      {!form.avatar && (
                        <input
                          type="text"
                          maxLength={3}
                          value={form.initials ?? ''}
                          onChange={(e) => setForm({ ...form, initials: e.target.value.toUpperCase() })}
                          placeholder={lang === 'de' ? 'Initialen (auto)' : 'Initials (auto)'}
                          className="mt-2 w-32 rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-white uppercase"
                        />
                      )}
                    </div>

                    <div>
                      <label className="mb-1.5 block text-[11px] font-semibold text-slate-400 uppercase">
                        {lang === 'de' ? 'Eigene Profilfarbe' : 'Profile Accent Color'}
                      </label>
                      <div className="flex flex-wrap items-center gap-2">
                        {PROFILE_COLORS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => setForm({ ...form, color: c })}
                            className={`h-8 w-8 rounded-full border-2 transition ${
                              form.color === c ? 'scale-110 border-white' : 'border-transparent'
                            }`}
                            style={{ backgroundColor: c }}
                          />
                        ))}
                        <input
                          type="color"
                          value={form.color}
                          onChange={(e) => setForm({ ...form, color: e.target.value })}
                          className="h-8 w-8 cursor-pointer rounded-lg border border-slate-700 bg-transparent"
                          title={lang === 'de' ? 'Eigene Farbe wählen' : 'Custom color'}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Profile Background Photo */}
                  <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <ImagePlus className="h-4 w-4 text-cyan-400" />
                        <div>
                          <div className="text-xs font-semibold text-white">
                            {lang === 'de' ? 'Profil-Hintergrundfoto' : 'Profile Background Photo'}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {lang === 'de'
                              ? 'Optionales Hintergrundbild (JPG, PNG oder WebP, max. 3 MB) hinter Profil-Kopfzeile, Aufgaben & Schätzen.'
                              : 'Optional background photo (JPG, PNG, or WebP, max 3 MB) behind profile headers, tasks & rewards.'}
                          </div>
                        </div>
                      </div>
                    </div>

                    {form.id ? (
                      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
                        <div className="oh-profile-bg-wrap relative flex h-16 w-full items-center justify-center rounded-xl border border-slate-800 bg-slate-900/70 sm:w-44">
                          {form.backgroundImageUrl ? (
                            <>
                              <img
                                src={form.backgroundImageUrl}
                                alt=""
                                className="oh-profile-bg-img"
                              />
                              <div className="oh-profile-bg-scrim" />
                              <span className="text-[11px] font-semibold text-white">
                                {form.displayName || form.name}
                              </span>
                            </>
                          ) : (
                            <span className="text-[11px] text-slate-500">
                              {lang === 'de' ? 'Kein Foto hinterlegt' : 'No photo set'}
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25">
                            <ImagePlus className="h-3.5 w-3.5" />
                            <span>{lang === 'de' ? 'Foto hochladen' : 'Upload Photo'}</span>
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              className="hidden"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                e.target.value = '';
                                if (!file || !form.id) return;
                                if (file.size > 3 * 1024 * 1024) {
                                  setFormError(
                                    lang === 'de'
                                      ? 'Das Bild darf maximal 3 MB groß sein.'
                                      : 'Image must be 3 MB or smaller.'
                                  );
                                  return;
                                }
                                setFormError('');
                                const reader = new FileReader();
                                reader.onload = async () => {
                                  const dataUrl = typeof reader.result === 'string' ? reader.result : '';
                                  if (!dataUrl || !form.id) return;
                                  const res = await uploadProfileBackgroundApi(form.id, dataUrl);
                                  if (!res.ok) {
                                    setFormError(
                                      res.error ||
                                        (lang === 'de' ? 'Upload fehlgeschlagen.' : 'Upload failed.')
                                    );
                                    return;
                                  }
                                  if (res.profile) {
                                    setForm((prev) =>
                                      prev
                                        ? { ...prev, backgroundImageUrl: res.profile?.backgroundImageUrl }
                                        : prev
                                    );
                                  }
                                  if (res.profiles) onProfilesChanged(res.profiles);
                                };
                                reader.readAsDataURL(file);
                              }}
                            />
                          </label>

                          {form.backgroundImageUrl && (
                            <button
                              type="button"
                              onClick={async () => {
                                if (!form.id) return;
                                setFormError('');
                                const res = await deleteProfileBackgroundApi(form.id);
                                if (!res.ok) {
                                  setFormError(
                                    res.error ||
                                      (lang === 'de'
                                        ? 'Foto konnte nicht entfernt werden.'
                                        : 'Could not remove photo.')
                                  );
                                  return;
                                }
                                setForm((prev) =>
                                  prev ? { ...prev, backgroundImageUrl: undefined } : prev
                                );
                                if (res.profiles) onProfilesChanged(res.profiles);
                              }}
                              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/20"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>{lang === 'de' ? 'Foto entfernen' : 'Remove Photo'}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <p className="mt-2 text-[11px] text-slate-500">
                        {lang === 'de'
                          ? 'Speichere das neue Profil zuerst, um ein Hintergrundfoto hochzuladen.'
                          : 'Save the new profile first to upload a background photo.'}
                      </p>
                    )}
                  </div>

                  {/* Optional 4-Digit PIN Protection */}
                  <div className="rounded-2xl border border-slate-800 bg-slate-950/60 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <KeyRound className="h-4 w-4 text-amber-400" />
                        <div>
                          <div className="text-xs font-semibold text-white">
                            {lang === 'de' ? 'Optionaler 4-stelliger PIN-Schutz' : 'Optional 4-Digit PIN Protection'}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {lang === 'de'
                              ? 'Empfohlen für Admin-/Eltern-Profile beim Profilwechsel oder Kiosk-Exit.'
                              : 'Recommended for Admin/Parent profiles when switching profiles or exiting Kiosk.'}
                          </div>
                        </div>
                      </div>
                      {form.hasPin && form.pinAction === 'keep' && (
                        <span className="rounded-lg bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                          {lang === 'de' ? 'PIN aktiv' : 'PIN active'}
                        </span>
                      )}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {form.hasPin && (
                        <>
                          <button
                            type="button"
                            onClick={() => setForm({ ...form, pinAction: 'keep', pin: '' })}
                            className={`rounded-xl border px-3 py-1.5 text-xs ${
                              form.pinAction === 'keep'
                                ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                                : 'border-slate-800 text-slate-400'
                            }`}
                          >
                            {lang === 'de' ? 'Aktuellen PIN behalten' : 'Keep current PIN'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setForm({ ...form, pinAction: 'clear', pin: '' })}
                            className={`rounded-xl border px-3 py-1.5 text-xs ${
                              form.pinAction === 'clear'
                                ? 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                                : 'border-slate-800 text-slate-400'
                            }`}
                          >
                            {lang === 'de' ? 'PIN entfernen' : 'Remove PIN'}
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => setForm({ ...form, pinAction: 'set', pin: '' })}
                        className={`rounded-xl border px-3 py-1.5 text-xs ${
                          form.pinAction === 'set'
                            ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                            : 'border-slate-800 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        {form.hasPin
                          ? lang === 'de'
                            ? 'Neuen PIN setzen'
                            : 'Change PIN'
                          : lang === 'de'
                            ? '4-stelligen PIN festlegen'
                            : 'Set 4-digit PIN'}
                      </button>

                      {form.pinAction === 'set' && (
                        <input
                          type="password"
                          inputMode="numeric"
                          maxLength={4}
                          value={form.pin ?? ''}
                          onChange={(e) =>
                            setForm({ ...form, pin: e.target.value.replace(/\D/g, '').slice(0, 4) })
                          }
                          placeholder="••••"
                          className="w-28 rounded-xl border border-amber-500/40 bg-slate-900 px-3 py-1.5 text-center font-mono text-sm tracking-[0.35em] text-white focus:outline-none"
                        />
                      )}
                    </div>
                  </div>
                </div>
              )}

              {editorTab === 'permissions' && (
                <div className="space-y-4">
                  {/* Hierarchical Module Visibility (Admin Precedence) */}
                  <div className="rounded-2xl border border-amber-500/30 bg-amber-500/5 p-4">
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-amber-200">
                          {lang === 'de'
                            ? 'Modul-Sichtbarkeit & Admin-Vorrang'
                            : 'Module Visibility & Admin Precedence'}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          {lang === 'de'
                            ? 'Gesperrte Module sind komplett unsichtbar. Verpflichtende Module können vom Profilinhaber nicht ausgeblendet werden.'
                            : 'Locked modules are completely invisible. Enforced modules cannot be hidden by the profile owner.'}
                        </div>
                      </div>
                    </div>
                    <div className="mt-3 space-y-2">
                      {ALL_PROFILE_MODULES.filter(
                        (mod) => isGodAdmin || !ADMIN_EXCLUSIVE_MODULES.includes(mod)
                      ).map((mod) => {
                        const labels: Record<ProfileModuleKey, { de: string; en: string }> = {
                          calendars: { de: 'Kalender & Termine', en: 'Calendars & Events' },
                          timetables: { de: 'Stundenplan', en: 'Timetable' },
                          todos: { de: 'Aufgaben', en: 'Tasks' },
                          shopping: { de: 'Einkaufsliste', en: 'Shopping List' },
                          inventory: { de: 'Warenbestand', en: 'Pantry Stock' },
                          meals: { de: 'Essensplan', en: 'Meal Plan' },
                          media: { de: 'Mediaplayer', en: 'Media Player' },
                          smarthome: { de: 'Smart Home', en: 'Smart Home' },
                          cameras: { de: 'Kameras', en: 'Cameras' },
                          transit: { de: 'ÖPNV & Feeds', en: 'Transit & Feeds' },
                          services: { de: 'Dienste & LAN', en: 'Services & LAN' },
                        };
                        const adminLocked = new Set(form.adminOverrides?.lockedModules ?? []);
                        const adminEnforced = new Set(form.adminOverrides?.enforcedModules ?? []);
                        const parentLocked = new Set(form.parentOverrides?.lockedModules ?? []);
                        const parentEnforced = new Set(form.parentOverrides?.enforcedModules ?? []);
                        const lockedByAdmin =
                          adminLocked.has(mod) || (mod === 'cameras' && Boolean(form.adminOverrides?.lockCameraAccess));
                        const enforcedByAdmin = adminEnforced.has(mod);
                        const disabledForParent = !isGodAdmin && (lockedByAdmin || enforcedByAdmin);

                        const permAllowed =
                          mod === 'cameras'
                            ? Boolean(form.permissions.canAccessAdmin || form.permissions.canViewCameras === true) &&
                              !form.adminOverrides?.lockCameraAccess
                            : mod === 'smarthome'
                              ? Boolean(form.permissions.canManageSmartHome)
                              : mod === 'media'
                                ? form.permissions.canUseMedia !== false
                                : mod === 'services'
                                  ? form.permissions.canViewServices !== false &&
                                    (form.role !== 'member' || form.permissions.canViewServices === true)
                                  : mod === 'calendars'
                                    ? form.permissions.canViewCalendars !== false
                                    : mod === 'timetables'
                                      ? form.permissions.canViewTimetables !== false
                                      : mod === 'todos'
                                        ? form.permissions.canViewTodos !== false
                                        : mod === 'shopping'
                                          ? form.permissions.canViewShopping !== false
                                          : mod === 'inventory'
                                            ? form.permissions.canViewInventory !== false
                                            : mod === 'meals'
                                            ? form.permissions.canViewMeals !== false
                                            : form.permissions.canViewTransit !== false;

                        const state: 'locked' | 'allowed' | 'enforced' =
                          lockedByAdmin || (!isGodAdmin && parentLocked.has(mod)) || !permAllowed
                            ? 'locked'
                            : enforcedByAdmin || (!isGodAdmin && parentEnforced.has(mod))
                              ? 'enforced'
                              : 'allowed';

                        const applyModuleState = (next: 'locked' | 'allowed' | 'enforced') => {
                          if (disabledForParent) return;
                          if (isGodAdmin) {
                            const nextLocked = new Set(form.adminOverrides?.lockedModules ?? []);
                            const nextEnforced = new Set(form.adminOverrides?.enforcedModules ?? []);
                            const nextPerms = { ...form.permissions };
                            if (next === 'locked') {
                              nextLocked.add(mod);
                              nextEnforced.delete(mod);
                            } else if (next === 'enforced') {
                              nextLocked.delete(mod);
                              nextEnforced.add(mod);
                            } else {
                              nextLocked.delete(mod);
                              nextEnforced.delete(mod);
                            }
                            const isOn = next !== 'locked';
                            if (mod === 'calendars') nextPerms.canViewCalendars = isOn;
                            if (mod === 'timetables') nextPerms.canViewTimetables = isOn;
                            if (mod === 'todos') nextPerms.canViewTodos = isOn;
                            if (mod === 'shopping') nextPerms.canViewShopping = isOn;
                            if (mod === 'inventory') nextPerms.canViewInventory = isOn;
                            if (mod === 'meals') nextPerms.canViewMeals = isOn;
                            if (mod === 'media') nextPerms.canUseMedia = isOn;
                            if (mod === 'smarthome') nextPerms.canManageSmartHome = isOn;
                            if (mod === 'cameras') nextPerms.canViewCameras = isOn;
                            if (mod === 'transit') nextPerms.canViewTransit = isOn;
                            if (mod === 'services') nextPerms.canViewServices = isOn;

                            setForm({
                              ...form,
                              permissions: nextPerms,
                              adminOverrides: {
                                ...(form.adminOverrides ?? {}),
                                lockedModules: Array.from(nextLocked),
                                enforcedModules: Array.from(nextEnforced),
                                ...(mod === 'cameras' ? { lockCameraAccess: !isOn } : {}),
                              },
                            });
                          } else {
                            // Parent editing member: update parentOverrides only
                            const nextLocked = new Set(form.parentOverrides?.lockedModules ?? []);
                            const nextEnforced = new Set(form.parentOverrides?.enforcedModules ?? []);
                            if (next === 'locked') {
                              nextLocked.add(mod);
                              nextEnforced.delete(mod);
                            } else if (next === 'enforced') {
                              nextLocked.delete(mod);
                              nextEnforced.add(mod);
                            } else {
                              nextLocked.delete(mod);
                              nextEnforced.delete(mod);
                            }
                            setForm({
                              ...form,
                              parentOverrides: {
                                ...(form.parentOverrides ?? {}),
                                lockedModules: Array.from(nextLocked),
                                enforcedModules: Array.from(nextEnforced),
                              },
                            });
                          }
                        };

                        return (
                          <div
                            key={mod}
                            className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 ${
                              disabledForParent ? 'opacity-60' : ''
                            }`}
                          >
                            <span className="flex items-center gap-2 text-xs font-medium text-slate-200">
                              <span>{labels[mod][lang]}</span>
                              {disabledForParent && (
                                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-bold uppercase text-slate-400">
                                  Admin
                                </span>
                              )}
                            </span>
                            <div className="inline-flex overflow-hidden rounded-lg border border-slate-800 bg-slate-900 text-[11px]">
                              <button
                                type="button"
                                disabled={disabledForParent}
                                onClick={() => applyModuleState('locked')}
                                className={`px-2.5 py-1 font-medium transition ${
                                  disabledForParent ? 'cursor-not-allowed' : ''
                                } ${
                                  state === 'locked'
                                    ? 'bg-rose-500/25 text-rose-200'
                                    : 'text-slate-400 hover:text-slate-200'
                                }`}
                              >
                                {lang === 'de' ? 'Gesperrt' : 'Locked'}
                              </button>
                              <button
                                type="button"
                                disabled={disabledForParent}
                                onClick={() => applyModuleState('allowed')}
                                className={`border-x border-slate-800 px-2.5 py-1 font-medium transition ${
                                  disabledForParent ? 'cursor-not-allowed' : ''
                                } ${
                                  state === 'allowed'
                                    ? 'bg-emerald-500/25 text-emerald-200'
                                    : 'text-slate-400 hover:text-slate-200'
                                }`}
                              >
                                {lang === 'de' ? 'Freigegeben' : 'Allowed'}
                              </button>
                              <button
                                type="button"
                                disabled={disabledForParent}
                                onClick={() => applyModuleState('enforced')}
                                className={`px-2.5 py-1 font-medium transition ${
                                  disabledForParent ? 'cursor-not-allowed' : ''
                                } ${
                                  state === 'enforced'
                                    ? 'bg-amber-500/25 text-amber-200'
                                    : 'text-slate-400 hover:text-slate-200'
                                }`}
                              >
                                {lang === 'de' ? 'Verpflichtend' : 'Enforced'}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {form.role === 'member' && (
                    <div className="space-y-2" data-testid="profile-editor-rooms">
                      <div className="text-xs font-semibold text-white">
                        {lang === 'de' ? 'Smart-Home-Räume' : 'Smart Home rooms'}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {lang === 'de'
                          ? 'Nur diese Räume sieht und schaltet das Kind. Ohne Auswahl keinen. Das Modul Smart Home muss zusätzlich erlaubt sein.'
                          : 'The child only sees and switches these rooms, none without a selection. The Smart Home module must be allowed as well.'}
                      </div>
                      <SmartHomeRoomChips
                        options={smartHomeRooms}
                        value={form.permissions.allowedSmartHomeRooms ?? []}
                        onChange={(rooms) =>
                          setForm({ ...form, permissions: { ...form.permissions, allowedSmartHomeRooms: rooms } })
                        }
                      />
                    </div>
                  )}

                  <div className="space-y-2.5">
                    {permissionDefs.map((perm) => {
                    const enabled = form.permissions[perm.key];
                    return (
                      <button
                        key={perm.key}
                        type="button"
                        onClick={() =>
                          setForm({
                            ...form,
                            permissions: { ...form.permissions, [perm.key]: !enabled },
                          })
                        }
                        className={`flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left transition ${
                          enabled
                            ? 'border-emerald-500/40 bg-emerald-500/10'
                            : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                        }`}
                      >
                        <div>
                          <div className="flex items-center gap-2 text-xs font-semibold text-white">
                            <span>{perm.label}</span>
                            {perm.sensitive && (
                              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-bold text-amber-300 uppercase">
                                {lang === 'de' ? 'Sicherheitsrelevant' : 'Sensitive'}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-400">{perm.desc}</div>
                        </div>
                        <span
                          className={`flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition ${
                            enabled ? 'bg-emerald-500 justify-end' : 'bg-slate-700 justify-start'
                          }`}
                        >
                          <span className="h-5 w-5 rounded-full bg-white shadow" />
                        </span>
                      </button>
                    );
                  })}
                  </div>
                </div>
              )}

              {editorTab === 'assignments' && (
                <div className="space-y-5">
                  {/* Calendars */}
                  <div>
                    <label className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-slate-400 uppercase">
                      <Calendar className="h-3.5 w-3.5 text-cyan-400" />
                      <span>
                        {lang === 'de'
                          ? 'Zugeordnete Kalender (leer = alle anzeigen)'
                          : 'Assigned Calendars (empty = show all)'}
                      </span>
                    </label>
                    {regularCalendars.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        {lang === 'de' ? 'Noch keine Kalender eingerichtet.' : 'No calendars configured yet.'}
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {regularCalendars.map((c) => {
                          const on = form.assignedCalendarIds.includes(c.id);
                          return (
                            <span key={c.id} className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => toggleId('assignedCalendarIds', c.id)}
                                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                                  on
                                    ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                                }`}
                              >
                                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: c.color }} />
                                <span>{c.name}</span>
                                {c.createdByName && (
                                  <span className="text-[10px] text-slate-400">· {c.createdByName}</span>
                                )}
                              </button>
                              {isGodAdmin && (
                                <button
                                  type="button"
                                  title={lang === 'de' ? 'Kalender entfernen' : 'Delete calendar'}
                                  onClick={async () => {
                                    const res = await deleteGoogleCalendarSourceApi(c.id);
                                    if (res.ok && res.profiles) onProfilesChanged(res.profiles);
                                  }}
                                  className="rounded-lg p-1 text-slate-500 hover:bg-rose-500/10 hover:text-rose-300"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )}
                            </span>
                          );
                        })}
                      </div>
                    )}

                    {/* Direct Google Calendar Entry Form */}
                    <div className="mt-3">
                      <button
                        type="button"
                        onClick={() => {
                          setGcalOpen((v) => !v);
                          setGcalError('');
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/35 bg-cyan-500/10 px-3 py-1.5 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/20"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>
                          {lang === 'de'
                            ? 'Google-Kalender direkt eintragen'
                            : 'Add Google Calendar directly'}
                        </span>
                      </button>

                      {gcalOpen && (
                        <div className="mt-2.5 space-y-2.5 rounded-2xl border border-slate-800 bg-slate-950/80 p-3.5">
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <input
                              type="text"
                              value={gcalName}
                              onChange={(e) => setGcalName(e.target.value)}
                              placeholder={lang === 'de' ? 'Kalendername (z. B. Familie)' : 'Calendar name (e.g. Family)'}
                              className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                            />
                            <input
                              type="text"
                              value={gcalIdOrUrl}
                              onChange={(e) => setGcalIdOrUrl(e.target.value)}
                              placeholder={
                                lang === 'de'
                                  ? 'Google-Kalender-ID (…@gmail.com) oder .ics-URL'
                                  : 'Google Calendar ID (…@gmail.com) or .ics URL'
                              }
                              className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                            />
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] text-slate-400">{lang === 'de' ? 'Farbe:' : 'Color:'}</span>
                              <input
                                type="color"
                                value={gcalColor}
                                onChange={(e) => setGcalColor(e.target.value)}
                                className="h-7 w-7 cursor-pointer rounded border border-slate-700 bg-transparent"
                              />
                            </div>
                            <button
                              type="button"
                              disabled={gcalSaving}
                              onClick={async () => {
                                const trimmedName = gcalName.trim();
                                const trimmedTarget = gcalIdOrUrl.trim();
                                if (!trimmedName || !trimmedTarget) {
                                  setGcalError(
                                    lang === 'de'
                                      ? 'Bitte Name und Google-Kalender-ID oder .ics-URL angeben.'
                                      : 'Please enter name and Google Calendar ID or .ics URL.'
                                  );
                                  return;
                                }
                                setGcalSaving(true);
                                setGcalError('');
                                try {
                                  const isUrl = /^https?:\/\//i.test(trimmedTarget);
                                  const res = await createGoogleCalendarSourceApi({
                                    name: trimmedName,
                                    ...(isUrl ? { url: trimmedTarget } : { googleCalendarId: trimmedTarget }),
                                    color: gcalColor,
                                    enabled: true,
                                    visible: true,
                                    ...(form.id ? { assignProfileIds: [form.id] } : {}),
                                  });
                                  if (!res.ok) {
                                    setGcalError(res.error || (lang === 'de' ? 'Fehler beim Speichern' : 'Save failed'));
                                  } else {
                                    if (res.profiles) onProfilesChanged(res.profiles);
                                    setGcalName('');
                                    setGcalIdOrUrl('');
                                    setGcalOpen(false);
                                  }
                                } finally {
                                  setGcalSaving(false);
                                }
                              }}
                              className="rounded-xl bg-cyan-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
                            >
                              {lang === 'de' ? 'Kalender anlegen & zuweisen' : 'Create & Assign Calendar'}
                            </button>
                          </div>
                          {gcalError && <p className="text-[11px] text-rose-400">{gcalError}</p>}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* WebUntis Timetables */}
                  <div>
                    <label className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-slate-400 uppercase">
                      <GraduationCap className="h-3.5 w-3.5 text-amber-400" />
                      <span>
                        {lang === 'de'
                          ? 'Zugeordnete WebUntis-Stundenpläne'
                          : 'Assigned WebUntis Timetables'}
                      </span>
                    </label>
                    {timetableSources.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        {lang === 'de' ? 'Noch keine WebUntis-Stundenpläne eingerichtet.' : 'No WebUntis timetables configured.'}
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {timetableSources.map((s) => {
                          const on = form.assignedTimetableIds.includes(s.id);
                          return (
                            <button
                              key={s.id}
                              type="button"
                              onClick={() => toggleId('assignedTimetableIds', s.id)}
                              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                                on
                                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                                  : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: s.color }} />
                              <span>{s.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Task Lists & Individual Tasks (Admin-only bidirectional sync with Aufgaben/ToDos) */}
                  <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-950/60 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-300 uppercase">
                        <CheckSquare className="h-3.5 w-3.5 text-emerald-400" />
                        <span>
                          {lang === 'de'
                            ? 'Aufgabenlisten & Einzelaufgaben verknüpfen'
                            : 'Link Task Lists & Individual Tasks'}
                        </span>
                      </label>
                      {!isStrictAdmin && (
                        <span className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-200">
                          <Lock className="h-3 w-3" />
                          {lang === 'de' ? 'Nur Admin' : 'Admin only'}
                        </span>
                      )}
                    </div>

                    {/* 1) Whole Task Lists (incl. future tasks added to these lists) */}
                    <div className="space-y-1.5">
                      <div className="text-[11px] text-slate-400">
                        {lang === 'de'
                          ? 'Ganze Aufgabenlisten (inkl. künftig neuer Aufgaben dieser Liste):'
                          : 'Whole task lists (including future tasks added to these lists):'}
                      </div>
                      {liveTodoLists.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          {lang === 'de' ? 'Noch keine Aufgabenlisten vorhanden.' : 'No task lists available yet.'}
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {liveTodoLists.map((l) => {
                            const on = form.assignedTodoListIds.includes(l.id);
                            const listTaskIds = (l.items ?? []).map((it) => it.id);
                            const assignedInList = listTaskIds.filter((tid) =>
                              (form.assignedTaskIds ?? []).includes(tid)
                            ).length;
                            const allListTasksAssigned =
                              listTaskIds.length > 0 && assignedInList === listTaskIds.length;
                            return (
                              <div
                                key={l.id}
                                className={`inline-flex items-center gap-1 rounded-xl border p-1 transition ${
                                  on
                                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                                    : 'border-slate-800 bg-slate-900/70 text-slate-400'
                                }`}
                              >
                                <button
                                  type="button"
                                  disabled={!isStrictAdmin}
                                  onClick={() => {
                                    if (!isStrictAdmin) return;
                                    const nextListIds = on
                                      ? form.assignedTodoListIds.filter((x) => x !== l.id)
                                      : [...form.assignedTodoListIds, l.id];
                                    const nextTasks = new Set(form.assignedTaskIds ?? []);
                                    if (!on) {
                                      for (const tid of listTaskIds) nextTasks.add(tid);
                                    } else {
                                      for (const tid of listTaskIds) nextTasks.delete(tid);
                                    }
                                    setForm({
                                      ...form,
                                      assignedTodoListIds: nextListIds,
                                      assignedTaskIds: Array.from(nextTasks),
                                    });
                                  }}
                                  className="inline-flex items-center gap-1.5 px-2 py-1 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                  <span
                                    className="h-2 w-2 shrink-0 rounded-full"
                                    style={{ backgroundColor: l.color }}
                                  />
                                  <span>{l.name}</span>
                                  <span className="font-mono text-[10px] opacity-75">
                                    ({listTaskIds.length})
                                  </span>
                                  {on && <Check className="h-3 w-3 text-emerald-300" />}
                                </button>
                                {isStrictAdmin && listTaskIds.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => toggleBulkTaskIds(listTaskIds, !allListTasksAssigned)}
                                    title={
                                      allListTasksAssigned
                                        ? lang === 'de'
                                          ? 'Alle Aufgaben dieser Liste abwählen'
                                          : 'Unassign all tasks in this list'
                                        : lang === 'de'
                                          ? 'Alle Aufgaben dieser Liste zuweisen'
                                          : 'Assign all tasks in this list'
                                    }
                                    className="rounded-lg border border-slate-700/80 bg-slate-950/80 px-1.5 py-0.5 text-[10px] text-slate-300 hover:border-cyan-500/40 hover:text-white"
                                  >
                                    {allListTasksAssigned
                                      ? lang === 'de'
                                        ? 'Keine'
                                        : 'None'
                                      : lang === 'de'
                                        ? 'Alle'
                                        : 'All'}
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* 2) Individual Tasks & Category Multi-Select (Bidirectional with assignedUserIds) */}
                    {allLiveTasks.length > 0 && (
                      <div className="space-y-2 border-t border-slate-800/80 pt-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] text-slate-400">
                            {lang === 'de'
                              ? `Einzelne Aufgaben & Kategorien (${(form.assignedTaskIds ?? []).length} zugewiesen):`
                              : `Individual tasks & categories (${(form.assignedTaskIds ?? []).length} assigned):`}
                          </span>
                          {isStrictAdmin && filteredLiveTasks.length > 0 && (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  toggleBulkTaskIds(
                                    filteredLiveTasks.map((t) => t.item.id),
                                    true
                                  )
                                }
                                className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-cyan-200 hover:border-cyan-500/50"
                              >
                                {lang === 'de' ? 'Alle in Ansicht' : 'Select shown'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  toggleBulkTaskIds(
                                    filteredLiveTasks.map((t) => t.item.id),
                                    false
                                  )
                                }
                                className="rounded-lg border border-slate-800 bg-slate-900 px-2 py-0.5 text-[10px] text-slate-400 hover:text-white"
                              >
                                {lang === 'de' ? 'Abwählen' : 'Clear'}
                              </button>
                            </div>
                          )}
                        </div>

                        {/* Category filter pills */}
                        <div className="flex flex-wrap gap-1">
                          <button
                            type="button"
                            onClick={() => setTaskCategoryFilter('all')}
                            className={`rounded-lg border px-2 py-0.5 text-[10px] font-medium transition ${
                              taskCategoryFilter === 'all'
                                ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                                : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                            }`}
                          >
                            {lang === 'de' ? 'Alle Kategorien' : 'All categories'}
                          </button>
                          {(Object.keys(TODO_CATEGORY_LABELS) as TodoCategory[]).map((cat) => (
                            <button
                              key={cat}
                              type="button"
                              onClick={() => setTaskCategoryFilter(cat)}
                              className={`rounded-lg border px-2 py-0.5 text-[10px] font-medium transition ${
                                taskCategoryFilter === cat
                                  ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                                  : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-slate-200'
                              }`}
                            >
                              {lang === 'de' ? TODO_CATEGORY_LABELS[cat].de : TODO_CATEGORY_LABELS[cat].en}
                            </button>
                          ))}
                        </div>

                        {/* Scrollable task checkboxes */}
                        <div className="space-y-1.5">
                          {filteredLiveTasks.length === 0 ? (
                            <p className="py-2 text-center text-[11px] text-slate-500">
                              {lang === 'de'
                                ? 'Keine Aufgaben in dieser Kategorie.'
                                : 'No tasks in this category.'}
                            </p>
                          ) : (
                            filteredLiveTasks.map(({ listId, listName, listColor, item }) => {
                              const checked = (form.assignedTaskIds ?? []).includes(item.id);
                              const otherAssignees = getTodoItemAssigneeIds(item)
                                .filter((uid) => uid !== form.id)
                                .map((uid) => profileNameMap.get(uid) || uid);
                              return (
                                <label
                                  key={`${listId}-${item.id}`}
                                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs transition ${
                                    isStrictAdmin ? 'cursor-pointer' : 'cursor-not-allowed opacity-75'
                                  } ${
                                    checked
                                      ? 'border-emerald-500/40 bg-emerald-500/10 text-white'
                                      : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
                                  }`}
                                >
                                  <span className="flex min-w-0 items-center gap-2">
                                    <input
                                      type="checkbox"
                                      disabled={!isStrictAdmin}
                                      checked={checked}
                                      onChange={() => toggleTaskId(item.id)}
                                      className="h-3.5 w-3.5 shrink-0 accent-emerald-500 disabled:opacity-50"
                                    />
                                    <span className="truncate font-medium">{item.title}</span>
                                    {(item.points ?? 0) > 0 && (
                                      <span className="shrink-0 rounded-full border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
                                        +{item.points} Pkt.
                                      </span>
                                    )}
                                  </span>
                                  <span className="flex shrink-0 items-center gap-1.5 text-[10px] text-slate-400">
                                    {otherAssignees.length > 0 && (
                                      <span className="hidden rounded bg-slate-950 px-1.5 py-0.5 text-slate-400 sm:inline">
                                        + {otherAssignees.join(', ')}
                                      </span>
                                    )}
                                    <span className="inline-flex items-center gap-1 rounded bg-slate-950 px-1.5 py-0.5">
                                      <span
                                        className="h-1.5 w-1.5 rounded-full"
                                        style={{ backgroundColor: listColor }}
                                      />
                                      <span className="max-w-[90px] truncate">{listName}</span>
                                    </span>
                                  </span>
                                </label>
                              );
                            })
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Meal Wishes */}
                  <div>
                    <label className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-slate-400 uppercase">
                      <Heart className="h-3.5 w-3.5 text-rose-400" />
                      <span>{lang === 'de' ? 'Essenswünsche / Lieblingsgerichte' : 'Meal Wishes / Favorites'}</span>
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={wishInput}
                        onChange={(e) => setWishInput(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addWish())}
                        placeholder={lang === 'de' ? 'z. B. Lasagne, Pfannkuchen…' : 'e.g. Lasagna, Pancakes…'}
                        className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                      />
                      <button
                        type="button"
                        onClick={addWish}
                        className="rounded-xl bg-rose-500/20 px-3 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/30"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                    {form.mealWishes.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {form.mealWishes.map((w) => (
                          <span
                            key={w}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/25 bg-rose-500/10 px-2.5 py-1 text-xs text-rose-200"
                          >
                            <span>{w}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setForm({ ...form, mealWishes: form.mealWishes.filter((x) => x !== w) })
                              }
                              className="text-rose-300 hover:text-white"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-end gap-2 border-t border-slate-800 px-6 py-4">
              <button
                type="button"
                onClick={() => setForm(null)}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                {lang === 'de' ? 'Abbrechen' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="rounded-xl bg-cyan-500 px-5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
              >
                {saving
                  ? lang === 'de'
                    ? 'Speichern…'
                    : 'Saving…'
                  : lang === 'de'
                    ? 'Profil speichern'
                    : 'Save Profile'}
              </button>
            </div>
        </Dialog>
      )}
    </div>
  );
}
