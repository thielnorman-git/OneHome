import { useEffect, useState } from 'react';
import type { SmartHomeRoomOption } from '@shared/smartHomeRooms';
import { ProfileRoomsCard } from './ProfileRoomsCard';
import { ProfileAppearanceCard } from './ProfileAppearanceCard';
import { ProfileKitchenTimerCard } from './ProfileKitchenTimerCard';
import { ProfileWeatherCard } from './ProfileWeatherCard';
import type { AppearanceValues } from './AppearancePickers';
import {
  Check,
  CheckCircle2,
  CheckSquare,
  Disc3,
  Heart,
  LogIn,
  LogOut,
  MapPin,
  Music,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  TrainFront,
  Tv,
  User,
  UserCheck,
  UtensilsCrossed,
  X,
  Youtube,
} from 'lucide-react';
import type {
  CalendarSource,
  FamilyProfile,
  ProfileCalendarView,
  ProfileModuleKey,
  ProfileTodoView,
  ProfileWebUntisView,
  TodoList,
  TransitDeparture,
  TransitStopConfig,
} from '@shared/types';
import {
  ALL_PROFILE_CALENDAR_VIEWS,
  ALL_PROFILE_MODULES,
  ALL_PROFILE_TODO_VIEWS,
  ALL_PROFILE_WEBUNTIS_VIEWS,
  normalizeProfileCalendarView,
  normalizeProfileTodoView,
  normalizeProfileWebUntisView,
  resolveEffectiveProfileModules,
} from '@shared/profilePermissions';
import {
  disconnectSpotifyApi,
  fetchStopDeparturesApi,
  getSpotifyAuthUrlApi,
  searchBvgStopsApi,
  updateProfilePersonalSettingsApi,
} from '../api';
import { useI18n } from '../i18n';
import { getRoleLabel, ProfileAvatar } from './ProfileSwitcher';
import { lineBadgeStyle } from './TransitAlertsView';
import { ProfileMediaCard } from './ProfileMediaCard';
import { TaskFeedback } from './TaskFeedback';
import { Dialog } from './ui/Dialog';

interface MyProfileViewProps {
  profiles: FamilyProfile[];
  activeProfile: FamilyProfile | null;
  todoLists: TodoList[];
  calendarSources: CalendarSource[];
  onProfilesChanged: (profiles: FamilyProfile[]) => void;
  onSaveTodoLists: (todoLists: TodoList[]) => Promise<void>;
  onRequestSelectProfile: (profileId: string) => void;
  onPlayPersonalMedia: (item: { kind: 'spotify' | 'youtube'; title: string; url: string }) => void;
  onOpenTransit: () => void;
  onOpenTodos: () => void;
  onOpenMeals: () => void;
  smartHomeRooms: SmartHomeRoomOption[];
  /** Darstellung dieses Geräts (Design, Navigation, Farbmodus) samt Rücksetzen auf den Standard. */
  deviceAppearance: AppearanceValues & {
    hasDeviceOverride: boolean;
    onChange: (patch: Partial<AppearanceValues>) => void;
    onReset: () => void;
  };
}

const PROVIDER_LABELS: Record<string, string> = {
  google: 'Google',
  apple: 'Apple-ID',
  facebook: 'Facebook',
  spotify: 'Spotify',
};

export const CALENDAR_VIEW_LABELS: Record<ProfileCalendarView, { de: string; en: string }> = {
  day: { de: 'Tag', en: 'Day' },
  five_day: { de: '5 Tage', en: '5 Days' },
  week: { de: 'Woche', en: 'Week' },
  month: { de: 'Monat', en: 'Month' },
  profiles: { de: 'Profile', en: 'Profiles' },
  agenda: { de: 'Agenda', en: 'Agenda' },
};

export const WEBUNTIS_VIEW_LABELS: Record<ProfileWebUntisView, { de: string; en: string }> = {
  day: { de: 'Tag', en: 'Day' },
  week_matrix: { de: 'Wochenplan', en: 'Week' },
  profiles: { de: 'Profile', en: 'Profiles' },
};

export const TODO_VIEW_LABELS: Record<ProfileTodoView, { de: string; en: string }> = {
  board: { de: 'Familien-Board', en: 'Family Board' },
  list: { de: 'Liste', en: 'List' },
  week: { de: 'Woche', en: 'Week' },
  month: { de: 'Monat', en: 'Month' },
};

const MEAL_SUGGESTIONS_DE = ['Spaghetti Bolognese', 'Pfannkuchen', 'Selbstgemachte Pizza', 'Lasagne', 'Ramen', 'Kartoffelbrei', 'Tacos', 'Currywurst'];
const MEAL_SUGGESTIONS_EN = ['Spaghetti Bolognese', 'Pancakes', 'Homemade Pizza', 'Lasagna', 'Ramen', 'Tacos', 'Mac & Cheese', 'Burgers'];

export function MyProfileView({
  profiles,
  activeProfile,
  todoLists,
  calendarSources,
  onProfilesChanged,
  onSaveTodoLists,
  onRequestSelectProfile,
  onPlayPersonalMedia,
  onOpenTransit,
  onOpenTodos,
  onOpenMeals,
  deviceAppearance,
  smartHomeRooms,
}: MyProfileViewProps) {
  const { lang, locale } = useI18n();

  const [spotifyLabel, setSpotifyLabel] = useState('');
  const [spotifyUrl, setSpotifyUrl] = useState('');
  const [youtubeLabel, setYoutubeLabel] = useState('');
  const [youtubeUrl, setYoutubeUrl] = useState('');
  const [spotifyConnected, setSpotifyConnected] = useState(false);
  const [spotifyProvider, setSpotifyProvider] = useState<'spotify' | 'google' | 'apple' | 'facebook' | undefined>(
    undefined
  );
  const [youtubeConnected, setYoutubeConnected] = useState(false);
  const [loginModal, setLoginModal] = useState<'spotify' | 'youtube' | null>(null);
  const [loginFeedback, setLoginFeedback] = useState<string | null>(null);
  const [homeStop, setHomeStop] = useState<TransitStopConfig | null>(null);
  const [mealWishes, setMealWishes] = useState<string[]>([]);
  const [mealInput, setMealInput] = useState('');
  const [assignedTodoIds, setAssignedTodoIds] = useState<string[]>([]);
  const [hiddenModules, setHiddenModules] = useState<ProfileModuleKey[]>([]);
  const [defaultCalendarView, setDefaultCalendarView] = useState<ProfileCalendarView | ''>('');
  const [defaultWebUntisView, setDefaultWebUntisView] = useState<ProfileWebUntisView | ''>('');
  const [defaultTodoView, setDefaultTodoView] = useState<ProfileTodoView | ''>('');
  const [newPin, setNewPin] = useState('');
  const [pinMsg, setPinMsg] = useState<string | null>(null);
  const [newTodoListName, setNewTodoListName] = useState('');

  const [stopQuery, setStopQuery] = useState('');
  const [stopResults, setStopResults] = useState<TransitStopConfig[]>([]);
  const [searchingStops, setSearchingStops] = useState(false);
  const [stopDepartures, setStopDepartures] = useState<TransitDeparture[]>([]);
  const [loadingDeps, setLoadingDeps] = useState(false);

  const [saving, setSaving] = useState(false);
  const [savedBanner, setSavedBanner] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Hydrate form whenever activeProfile changes
  useEffect(() => {
    if (!activeProfile) return;
    setSpotifyLabel(activeProfile.personalSettings?.spotifyLabel ?? '');
    setSpotifyUrl(activeProfile.personalSettings?.spotifyUrl ?? '');
    setYoutubeLabel(activeProfile.personalSettings?.youtubeLabel ?? '');
    setYoutubeUrl(activeProfile.personalSettings?.youtubeUrl ?? '');
    setSpotifyConnected(Boolean(activeProfile.personalSettings?.spotifyConnected));
    setSpotifyProvider(activeProfile.personalSettings?.spotifyProvider);
    setYoutubeConnected(Boolean(activeProfile.personalSettings?.youtubeConnected));
    setHomeStop(activeProfile.personalSettings?.homeTransitStop ?? null);
    setMealWishes(activeProfile.mealWishes ?? []);
    setAssignedTodoIds(activeProfile.assignedTodoListIds ?? []);
    setHiddenModules(activeProfile.userPreferences?.hiddenModules ?? []);
    setDefaultCalendarView(normalizeProfileCalendarView(activeProfile.userPreferences?.defaultCalendarView) ?? '');
    setDefaultWebUntisView(normalizeProfileWebUntisView(activeProfile.userPreferences?.defaultWebUntisView) ?? '');
    setDefaultTodoView(normalizeProfileTodoView(activeProfile.userPreferences?.defaultTodoView) ?? '');
    setSavedBanner(false);
    setErrorMsg(null);
    setLoginFeedback(null);
    setLoginModal(null);
  }, [activeProfile?.id, activeProfile?.updatedAt]);

  // Load live departures for personal start stop
  const loadHomeStopDepartures = async (stop: TransitStopConfig | null) => {
    if (!stop) {
      setStopDepartures([]);
      return;
    }
    setLoadingDeps(true);
    try {
      const deps = await fetchStopDeparturesApi(stop.id, stop.name);
      setStopDepartures(deps ?? []);
    } finally {
      setLoadingDeps(false);
    }
  };

  useEffect(() => {
    void loadHomeStopDepartures(homeStop);
  }, [homeStop?.id]);

  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      if (ev.data && typeof ev.data === 'object' && (ev.data as { type?: string }).type === 'np-spotify-oauth') {
        const payload = ev.data as { ok?: boolean; error?: string; profileId?: string };
        // Strictly ignore OAuth callbacks meant for a different profile
        if (payload.profileId && activeProfile?.id && payload.profileId !== activeProfile.id) {
          return;
        }
        if (payload.ok) {
          setSpotifyConnected(true);
          setLoginFeedback(
            lang === 'de'
              ? 'Spotify-Bibliothek erfolgreich freigegeben. Deine Playlists & Alben sind jetzt im Mediaplayer verfügbar.'
              : 'Spotify library authorized successfully. Your playlists & albums are now available in the Media Player.'
          );
          void fetch(`/api/profiles?t=${Date.now()}`, { cache: 'no-store' })
            .then((r) => (r.ok ? r.json() : null))
            .then((data: { profiles?: FamilyProfile[] } | null) => {
              if (Array.isArray(data?.profiles) && data.profiles.length > 0) {
                onProfilesChanged(data.profiles);
              }
            })
            .catch(() => {});
        } else if (payload.error) {
          setErrorMsg(payload.error);
        }
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [lang, activeProfile?.id, onProfilesChanged]);

  // If no single profile is selected ("Alle / Familie"), show clean profile picker
  if (!activeProfile) {
    return (
      <div className="mx-auto max-w-3xl space-y-5 py-4">
        <div className="np-card rounded-3xl p-6 sm:p-8">
          <div className="flex items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-cyan-500/15 text-cyan-400">
              <User className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">
                {lang === 'de' ? 'Meine Profilseite' : 'My Profile Page'}
              </h2>
              <p className="text-xs text-slate-400">
                {lang === 'de'
                  ? 'Wähle dein Familienprofil aus, um persönliche Spotify-/YouTube-Favoriten, deine Start-Haltestelle, Lieblingsessen und Aufgaben einzustellen.'
                  : 'Select your family profile to customize personal Spotify/YouTube favorites, your start transit stop, favorite meals, and tasks.'}
              </p>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {profiles.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onRequestSelectProfile(p.id)}
                className="flex items-center gap-3 rounded-2xl border border-slate-800 bg-slate-950/70 p-4 text-left transition hover:border-cyan-500/50 hover:bg-slate-900"
              >
                <ProfileAvatar profile={p} size="md" />
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-white">{p.displayName || p.name}</div>
                  <div className="text-[11px] text-slate-400">{getRoleLabel(p.role, lang)}</div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const persistPersonal = async (overrides?: {
    spotifyLabel?: string;
    spotifyUrl?: string;
    youtubeLabel?: string;
    youtubeUrl?: string;
    spotifyConnected?: boolean;
    spotifyProvider?: 'spotify' | 'google' | 'apple' | 'facebook';
    youtubeConnected?: boolean;
    homeStop?: TransitStopConfig | null;
    mealWishes?: string[];
    assignedTodoIds?: string[];
    hiddenModules?: ProfileModuleKey[];
    defaultCalendarView?: ProfileCalendarView | '';
    defaultWebUntisView?: ProfileWebUntisView | '';
    defaultTodoView?: ProfileTodoView | '';
  }) => {
    setSaving(true);
    setErrorMsg(null);
    try {
      const res = await updateProfilePersonalSettingsApi(activeProfile.id, {
        personalSettings: {
          spotifyLabel: (overrides?.spotifyLabel ?? spotifyLabel).trim(),
          spotifyUrl: (overrides?.spotifyUrl ?? spotifyUrl).trim(),
          youtubeLabel: (overrides?.youtubeLabel ?? youtubeLabel).trim(),
          youtubeUrl: (overrides?.youtubeUrl ?? youtubeUrl).trim(),
          spotifyConnected:
            overrides && 'spotifyConnected' in overrides ? overrides.spotifyConnected : spotifyConnected,
          spotifyProvider:
            overrides && 'spotifyProvider' in overrides ? overrides.spotifyProvider : spotifyProvider,
          youtubeConnected:
            overrides && 'youtubeConnected' in overrides ? overrides.youtubeConnected : youtubeConnected,
          homeTransitStop: overrides && 'homeStop' in overrides ? overrides.homeStop : homeStop,
        },
        mealWishes: overrides?.mealWishes ?? mealWishes,
        assignedTodoListIds: overrides?.assignedTodoIds ?? assignedTodoIds,
        userPreferences: {
          hiddenModules: overrides?.hiddenModules ?? hiddenModules,
          defaultCalendarView:
            overrides && 'defaultCalendarView' in overrides
              ? normalizeProfileCalendarView(overrides.defaultCalendarView)
              : normalizeProfileCalendarView(defaultCalendarView),
          defaultWebUntisView:
            overrides && 'defaultWebUntisView' in overrides
              ? normalizeProfileWebUntisView(overrides.defaultWebUntisView)
              : normalizeProfileWebUntisView(defaultWebUntisView),
          defaultTodoView:
            overrides && 'defaultTodoView' in overrides
              ? normalizeProfileTodoView(overrides.defaultTodoView)
              : normalizeProfileTodoView(defaultTodoView),
        },
      });
      if (!res.ok) {
        setErrorMsg(res.error || (lang === 'de' ? 'Speichern fehlgeschlagen' : 'Failed to save'));
        return;
      }
      if (res.profiles) onProfilesChanged(res.profiles);
      setSavedBanner(true);
      setTimeout(() => setSavedBanner(false), 2600);
    } finally {
      setSaving(false);
    }
  };

  const handleConsumerSignIn = async (
    service: 'spotify' | 'youtube',
    provider: 'google' | 'apple' | 'facebook' | 'spotify'
  ) => {
    setLoginModal(null);

    if (service === 'spotify') {
      // Prefer official Spotify OAuth with show_dialog=true so shared devices always prompt for account selection
      const redirectUri = `${window.location.origin}/api/spotify/callback`;
      const oauthRes: { ok: boolean; authUrl?: string } = await getSpotifyAuthUrlApi({
        redirectUri,
        profileId: activeProfile.id,
      }).catch(() => ({ ok: false }));

      if (oauthRes.ok && oauthRes.authUrl) {
        const popup = window.open(oauthRes.authUrl, 'onehome-spotify-oauth', 'width=520,height=720');
        setSpotifyProvider(provider);
        void persistPersonal({ spotifyProvider: provider });
        if (popup) {
          setLoginFeedback(
            lang === 'de'
              ? `Spotify-Anmeldedialog mit Kontoauswahl geöffnet (${PROVIDER_LABELS[provider]}). Bitte wähle dein eigenes Konto aus.`
              : `Opened Spotify sign-in dialog with account picker (${PROVIDER_LABELS[provider]}). Please choose your own account.`
          );
        } else {
          window.location.href = oauthRes.authUrl;
        }
        return;
      }

      // Fallback when no central Spotify App is configured yet
      window.open(
        'https://accounts.spotify.com/login?continue=https%3A%2F%2Fopen.spotify.com%2F',
        'onehome-spotify-signin',
        'width=520,height=680'
      );
      setSpotifyConnected(true);
      setSpotifyProvider(provider);
      void persistPersonal({ spotifyConnected: true, spotifyProvider: provider });
      setLoginFeedback(
        lang === 'de'
          ? `Anmeldefenster für Spotify (${PROVIDER_LABELS[provider]}) geöffnet.`
          : `Opened Spotify sign-in (${PROVIDER_LABELS[provider]}).`
      );
      return;
    }

    // YouTube: open Google AccountChooser so shared devices prompt for account selection
    window.open(
      'https://accounts.google.com/AccountChooser?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F',
      'onehome-youtube-signin',
      'width=520,height=680'
    );
    setYoutubeConnected(true);
    void persistPersonal({ youtubeConnected: true });
    setLoginFeedback(
      lang === 'de'
        ? 'Google-Kontoauswahl für YouTube geöffnet. Nach dem Login läuft die Wiedergabe direkt mit deinem Konto.'
        : 'Opened Google account chooser for YouTube. Once signed in, playback uses your account.'
    );
  };

  const handleSpotifyOAuthConnect = async () => {
    setErrorMsg(null);
    const redirectUri = `${window.location.origin}/api/spotify/callback`;
    const res: { ok: boolean; authUrl?: string; error?: string } = await getSpotifyAuthUrlApi({
      redirectUri,
      profileId: activeProfile.id,
    }).catch(() => ({ ok: false, error: 'Spotify OAuth konnte nicht gestartet werden.' }));
    if (!res.ok || !res.authUrl) {
      setErrorMsg(
        res.error ||
          (lang === 'de'
            ? 'Spotify Client ID und Client Secret müssen zuerst vom Admin in den System-Einstellungen hinterlegt werden.'
            : 'Spotify Client ID and Client Secret must be configured by an Admin in System Settings first.')
      );
      return;
    }
    const popup = window.open(res.authUrl, 'onehome-spotify-oauth', 'width=520,height=720');
    if (popup) {
      setLoginFeedback(
        lang === 'de'
          ? 'Spotify-Freigabefenster geöffnet. Nach Bestätigung ist deine persönliche Bibliothek im Mediaplayer aktiv.'
          : 'Spotify authorization opened. Once approved, your personal library is active in the Media Player.'
      );
    } else {
      window.location.href = res.authUrl;
    }
  };

  const handleSearchStops = async () => {
    setSearchingStops(true);
    try {
      const results = await searchBvgStopsApi(stopQuery);
      setStopResults(results);
    } finally {
      setSearchingStops(false);
    }
  };

  const addMealWish = (raw: string) => {
    const val = raw.trim();
    if (!val) return;
    if (mealWishes.some((m) => m.toLowerCase() === val.toLowerCase())) {
      setMealInput('');
      return;
    }
    const next = [...mealWishes, val];
    setMealWishes(next);
    setMealInput('');
    void persistPersonal({ mealWishes: next });
  };

  const removeMealWish = (wish: string) => {
    const next = mealWishes.filter((m) => m !== wish);
    setMealWishes(next);
    void persistPersonal({ mealWishes: next });
  };

  const effectiveModules = resolveEffectiveProfileModules(activeProfile, false);
  const adminAllowedModules = ALL_PROFILE_MODULES.filter((m) => effectiveModules.allowed[m]);

  const togglePersonalModuleVisibility = (mod: ProfileModuleKey) => {
    // Admin- or Parent-enforced / locked modules cannot be toggled by the profile owner
    if (
      !effectiveModules.allowed[mod] ||
      effectiveModules.enforcedByAdmin[mod] ||
      effectiveModules.enforcedByParent[mod]
    ) {
      return;
    }
    const next = hiddenModules.includes(mod)
      ? hiddenModules.filter((m) => m !== mod)
      : [...hiddenModules, mod];
    setHiddenModules(next);
    void persistPersonal({ hiddenModules: next });
  };

  const handleSaveOwnPin = async (pinValue: string) => {
    const trimmed = pinValue.trim();
    if (trimmed !== '' && !/^\d{4}$/.test(trimmed)) {
      setErrorMsg(lang === 'de' ? 'PIN muss genau 4 Ziffern (0–9) haben.' : 'PIN must be exactly 4 digits (0-9).');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    setPinMsg(null);
    try {
      const res = await updateProfilePersonalSettingsApi(activeProfile.id, { pin: trimmed });
      if (!res.ok) {
        setErrorMsg(res.error || (lang === 'de' ? 'PIN konnte nicht geändert werden.' : 'Failed to update PIN.'));
        return;
      }
      if (res.profiles) onProfilesChanged(res.profiles);
      setNewPin('');
      setPinMsg(
        trimmed
          ? lang === 'de'
            ? 'Eigene PIN aktualisiert.'
            : 'Own PIN updated.'
          : lang === 'de'
            ? 'PIN entfernt.'
            : 'PIN removed.'
      );
      setTimeout(() => setPinMsg(null), 2600);
    } finally {
      setSaving(false);
    }
  };

  const toggleTodoListAssignment = (listId: string) => {
    const enforcedTodos = [
      ...(activeProfile.adminOverrides?.enforcedTodoListIds ?? []),
      ...(activeProfile.role === 'member' ? (activeProfile.parentOverrides?.enforcedTodoListIds ?? []) : []),
    ];
    if (enforcedTodos.includes(listId)) return;
    const next = assignedTodoIds.includes(listId)
      ? assignedTodoIds.filter((id) => id !== listId)
      : [...assignedTodoIds, listId];
    setAssignedTodoIds(next);
    void persistPersonal({ assignedTodoIds: next });
  };

  const handleCreatePersonalTodoList = async () => {
    const title = newTodoListName.trim();
    if (!title) return;
    const newId = `todo-list-${Date.now()}`;
    const newList: TodoList = {
      id: newId,
      name: title,
      color: activeProfile.color || '#06b6d4',
      items: [],
    };
    await onSaveTodoLists([...todoLists, newList]);
    const nextAssigned = [...assignedTodoIds, newId];
    setAssignedTodoIds(nextAssigned);
    setNewTodoListName('');
    await persistPersonal({ assignedTodoIds: nextAssigned });
  };

  const linkedCalendars = calendarSources.filter(
    (c) => activeProfile.assignedCalendarIds.includes(c.id) || activeProfile.assignedTimetableIds.includes(c.id)
  );
  const mealSuggestions = lang === 'de' ? MEAL_SUGGESTIONS_DE : MEAL_SUGGESTIONS_EN;

  return (
    <div className="space-y-5">
      {/* Profile Header */}
      <div
        className="np-card oh-profile-bg-wrap flex flex-wrap items-center justify-between gap-4 rounded-3xl border p-5"
        style={{ borderColor: `${activeProfile.color}55` }}
      >
        {activeProfile.backgroundImageUrl && (
          <>
            <img
              src={activeProfile.backgroundImageUrl}
              alt=""
              aria-hidden="true"
              className="oh-profile-bg-img"
            />
            <div className="oh-profile-bg-scrim" aria-hidden="true" />
          </>
        )}
        <div className="flex items-center gap-4">
          <ProfileAvatar profile={activeProfile} size="lg" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold text-white">
                {activeProfile.displayName || activeProfile.name}
              </h2>
              <span
                className="rounded-full border px-2.5 py-0.5 text-[11px] font-semibold"
                style={{
                  borderColor: `${activeProfile.color}66`,
                  backgroundColor: `${activeProfile.color}20`,
                  color: activeProfile.color,
                }}
              >
                {getRoleLabel(activeProfile.role, lang)}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              {lang === 'de'
                ? 'Deine persönlichen Einstellungen für Spotify, YouTube, Start-Haltestelle, Lieblingsessen & Aufgaben.'
                : 'Your personal settings for Spotify, YouTube, start transit stop, favorite meals & tasks.'}
            </p>
            {linkedCalendars.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {linkedCalendars.map((c) => (
                  <span
                    key={c.id}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/70 px-2 py-0.5 text-[10px] text-slate-300"
                  >
                    <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: c.color }} />
                    {c.name}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {savedBanner && (
            <span className="inline-flex items-center gap-1 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300">
              <Check className="h-3.5 w-3.5" />
              {lang === 'de' ? 'Gespeichert' : 'Saved'}
            </span>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={() => void persistPersonal()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 shadow-lg shadow-cyan-500/15 transition hover:bg-cyan-400 disabled:opacity-60"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? (lang === 'de' ? 'Speichere…' : 'Saving…') : lang === 'de' ? 'Speichern' : 'Save'}</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {activeProfile.role === 'member' && <TaskFeedback todoLists={todoLists} profileId={activeProfile.id} />}

      <ProfileMediaCard key={activeProfile.id} profile={activeProfile} onProfilesChanged={onProfilesChanged} />

      {/* Personal Default Calendar & WebUntis Sub-Views + Optional Start View */}
      <section className="np-card space-y-4 rounded-2xl border border-slate-800 p-5">
        <div>
          <h3 className="text-sm font-bold text-white">
            {lang === 'de' ? 'Persönliche Ansichten' : 'Personal Views'}
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">
            {lang === 'de'
              ? 'Legt fest, in welcher Ansicht Kalender und WebUntis beim Öffnen oder Profilwechsel starten. Manuelles Umschalten bleibt jederzeit möglich.'
              : 'Sets the initial layout for Calendars and WebUntis when opening or switching profiles. Manual switching remains possible anytime.'}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label
              htmlFor="profile-default-calendar-view"
              className="mb-1 block text-xs font-medium text-slate-300"
            >
              {lang === 'de' ? 'Standard-Kalenderansicht' : 'Default Calendar View'}
            </label>
            <select
              id="profile-default-calendar-view"
              data-testid="profile-default-calendar-view-select"
              value={defaultCalendarView}
              onChange={(e) => {
                const next = e.target.value as ProfileCalendarView | '';
                setDefaultCalendarView(next);
                void persistPersonal({ defaultCalendarView: next });
              }}
              className="min-h-[44px] w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-medium text-white"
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
            <label
              htmlFor="profile-default-webuntis-view"
              className="mb-1 block text-xs font-medium text-slate-300"
            >
              {lang === 'de' ? 'Standard-WebUntis-Ansicht' : 'Default WebUntis View'}
            </label>
            <select
              id="profile-default-webuntis-view"
              data-testid="profile-default-webuntis-view-select"
              value={defaultWebUntisView}
              onChange={(e) => {
                const next = e.target.value as ProfileWebUntisView | '';
                setDefaultWebUntisView(next);
                void persistPersonal({ defaultWebUntisView: next });
              }}
              className="min-h-[44px] w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-medium text-white"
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
            <label
              htmlFor="profile-default-todo-view"
              className="mb-1 block text-xs font-medium text-slate-300"
            >
              {lang === 'de' ? 'Standard-Aufgabenansicht' : 'Default Tasks View'}
            </label>
            <select
              id="profile-default-todo-view"
              data-testid="profile-default-todo-view-select"
              value={defaultTodoView}
              onChange={(e) => {
                const next = e.target.value as ProfileTodoView | '';
                setDefaultTodoView(next);
                void persistPersonal({ defaultTodoView: next });
              }}
              className="min-h-[44px] w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-medium text-white"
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
      </section>

      {/* Personal Module Visibility (strictly within Admin-allowed modules; Admin-locked modules are never shown) */}
      {adminAllowedModules.length > 0 && (
        <section className="np-card rounded-3xl border border-slate-800 p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-white">
                {lang === 'de' ? 'Meine sichtbaren Bereiche' : 'My Visible Modules'}
              </h3>
              <p className="mt-0.5 text-xs text-slate-400">
                {lang === 'de'
                  ? 'Passe deine Ansicht innerhalb der für dich freigegebenen Bereiche an. Vom Admin festgelegte Bereiche bleiben immer aktiv.'
                  : 'Customize your view within your permitted modules. Admin-enforced modules remain active.'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {adminAllowedModules.map((mod) => {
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
              const enforcedAdmin = effectiveModules.enforcedByAdmin[mod];
              const enforcedParent = effectiveModules.enforcedByParent[mod];
              const enforced = enforcedAdmin || enforcedParent;
              const isVisible = enforced || !hiddenModules.includes(mod);
              return (
                <button
                  key={mod}
                  type="button"
                  disabled={enforced}
                  onClick={() => togglePersonalModuleVisibility(mod)}
                  className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                    enforced
                      ? 'cursor-not-allowed border-slate-700/70 bg-slate-900/60 text-slate-400 opacity-75'
                      : isVisible
                        ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/20'
                        : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  }`}
                >
                  <Check className={`h-3.5 w-3.5 ${isVisible ? 'opacity-100' : 'opacity-20'}`} />
                  <span>{labels[mod][lang]}</span>
                  {enforced && (
                    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] font-bold uppercase text-slate-300">
                      {enforcedAdmin
                        ? 'Admin'
                        : lang === 'de'
                          ? 'Eltern'
                          : 'Parent'}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Own PIN: its own card, independent of the visible-modules card */}
      <section className="np-card space-y-3 rounded-3xl border border-slate-800 p-5" data-testid="own-pin-card">
        <div>
          <h3 className="text-sm font-bold text-white">{lang === 'de' ? 'Meine PIN' : 'My PIN'}</h3>
          <p className="mt-0.5 text-xs text-slate-400">
            {activeProfile.hasPin
              ? lang === 'de' ? 'Dein Profil ist mit einer 4-stelligen PIN geschützt.' : 'Your profile is protected by a 4-digit PIN.'
              : lang === 'de' ? 'Dein Profil hat keine PIN.' : 'Your profile has no PIN.'}
          </p>
        </div>
        {activeProfile.permissions.canChangeOwnPin ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-slate-200">
              {lang === 'de' ? 'Eigene 4-stellige PIN ändern:' : 'Change own 4-digit PIN:'}
            </span>
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={newPin}
              data-testid="own-pin-input"
              aria-label={lang === 'de' ? 'Neue PIN' : 'New PIN'}
              onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="••••"
              className="min-h-[44px] w-24 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-center font-mono text-xs tracking-[0.3em] text-white"
            />
            <button
              type="button"
              disabled={saving || newPin.length !== 4}
              onClick={() => void handleSaveOwnPin(newPin)}
              className="min-h-[44px] rounded-xl bg-cyan-500/20 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/30 disabled:opacity-40"
            >
              {lang === 'de' ? 'PIN setzen' : 'Set PIN'}
            </button>
            {activeProfile.hasPin && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveOwnPin('')}
                className="min-h-[44px] rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200 hover:bg-rose-500/20"
              >
                {lang === 'de' ? 'PIN entfernen' : 'Remove PIN'}
              </button>
            )}
            {pinMsg && <span className="text-xs text-emerald-300">{pinMsg}</span>}
          </div>
        ) : (
          <p data-testid="own-pin-note" className="text-xs leading-snug text-amber-300">
            {activeProfile.role !== 'member' && !activeProfile.hasPin
              ? lang === 'de'
                ? 'Die erste PIN eines Eltern- oder Admin-Profils setzt ein Administrator (Admincenter › Benutzer › Profil bearbeiten). Danach kannst du sie hier ändern.'
                : 'The first PIN of a parent or admin profile is set by an administrator (Admin center › Users › Edit profile). Afterwards you can change it here.'
              : lang === 'de'
                ? 'Das Ändern der eigenen PIN ist für dieses Profil nicht freigegeben. Ein Administrator kann sie unter Admincenter › Benutzer setzen.'
                : 'Changing your own PIN is not enabled for this profile. An administrator can set it under Admin center › Users.'}
          </p>
        )}
      </section>

      <ProfileRoomsCard
        profiles={profiles}
        activeProfile={activeProfile}
        options={smartHomeRooms}
        onProfilesChanged={onProfilesChanged}
      />

      <ProfileAppearanceCard {...deviceAppearance} />
      <ProfileKitchenTimerCard />
      <ProfileWeatherCard />

      {/* Connected Accounts (per user profile: Google, Apple-ID, Facebook or Email) */}
      <section className="np-card space-y-2.5 rounded-3xl p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <UserCheck className="h-4 w-4 text-cyan-400" />
              <span>{lang === 'de' ? 'Verbundene Konten' : 'Connected Accounts'}</span>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-400">
              {lang === 'de'
                ? 'Einfache Anmeldung mit Google, Apple-ID, Facebook oder E-Mail — ohne Entwicklerdaten.'
                : 'Simple sign-in with Google, Apple ID, Facebook, or email — no developer keys needed.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Spotify Account */}
            <div className="flex items-center gap-1.5 rounded-2xl border border-slate-800 bg-slate-950/80 px-2.5 py-1.5">
              <Disc3 className={`h-4 w-4 ${spotifyConnected ? 'text-emerald-400' : 'text-slate-400'}`} />
              <span className="text-xs font-medium text-slate-200">
                Spotify{spotifyProvider ? ` · ${PROVIDER_LABELS[spotifyProvider]}` : ''}
              </span>
              {spotifyConnected ? (
                <>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" /> {lang === 'de' ? 'Angemeldet' : 'Connected'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setLoginModal('spotify')}
                    className="rounded-lg px-2 py-0.5 text-[10px] text-slate-400 hover:bg-slate-800 hover:text-white"
                  >
                    {lang === 'de' ? 'Wechseln' : 'Switch'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSpotifyConnected(false);
                      void disconnectSpotifyApi(activeProfile.id);
                      void persistPersonal({ spotifyConnected: false });
                    }}
                    className="rounded-lg p-1 text-slate-500 hover:text-rose-400"
                    title={lang === 'de' ? 'Trennen' : 'Disconnect'}
                  >
                    <LogOut className="h-3 w-3" />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setLoginModal('spotify')}
                  className="inline-flex items-center gap-1 rounded-xl bg-emerald-500 px-3 py-1 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400"
                >
                  <LogIn className="h-3 w-3" />
                  <span>{lang === 'de' ? 'Anmelden' : 'Sign In'}</span>
                </button>
              )}
            </div>

            {/* YouTube Account */}
            <div className="flex items-center gap-1.5 rounded-2xl border border-slate-800 bg-slate-950/80 px-2.5 py-1.5">
              <Tv className={`h-4 w-4 ${youtubeConnected ? 'text-rose-400' : 'text-slate-400'}`} />
              <span className="text-xs font-medium text-slate-200">YouTube</span>
              {youtubeConnected ? (
                <>
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" /> {lang === 'de' ? 'Angemeldet' : 'Connected'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setLoginModal('youtube')}
                    className="rounded-lg px-2 py-0.5 text-[10px] text-slate-400 hover:bg-slate-800 hover:text-white"
                  >
                    {lang === 'de' ? 'Wechseln' : 'Switch'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setYoutubeConnected(false);
                      void persistPersonal({ youtubeConnected: false });
                    }}
                    className="rounded-lg p-1 text-slate-500 hover:text-rose-400"
                    title={lang === 'de' ? 'Trennen' : 'Disconnect'}
                  >
                    <LogOut className="h-3 w-3" />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setLoginModal('youtube')}
                  className="inline-flex items-center gap-1 rounded-xl bg-rose-500 px-3 py-1 text-[11px] font-semibold text-white hover:bg-rose-400"
                >
                  <LogIn className="h-3 w-3" />
                  <span>{lang === 'de' ? 'Mit Google anmelden' : 'Sign in with Google'}</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {loginFeedback && (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-200">
            <span>{loginFeedback}</span>
            <button type="button" onClick={() => setLoginFeedback(null)} className="text-cyan-300 hover:text-white">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Per-Profile 1-Click Spotify Library Authorization (uses central Admin Client ID/Secret; tokens strictly isolated per profile) */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-2.5">
          {activeProfile.personalSettings?.hasSpotifyLibraryAuth ? (
            <>
              <div className="flex flex-col gap-0.5">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>
                    {lang === 'de'
                      ? '✓ Spotify-Bibliothek freigegeben'
                      : '✓ Spotify library authorized'}
                    {activeProfile.personalSettings?.spotifyDisplayName
                      ? ` · ${activeProfile.personalSettings.spotifyDisplayName}`
                      : ''}
                  </span>
                </span>
                {!activeProfile.personalSettings?.hasSpotifyStreamingScope && (
                  <span className="text-[11px] text-amber-300/90">
                    {lang === 'de'
                      ? 'Für volle Premium-Wiedergabe Spotify-Freigabe einmalig erneuern'
                      : 'Renew Spotify authorization once for full Premium playback'}
                  </span>
                )}
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSpotifyOAuthConnect()}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-[11px] font-semibold text-slate-300 transition hover:border-emerald-500/40 hover:text-emerald-200"
              >
                <RefreshCw className="h-3 w-3" />
                <span>{lang === 'de' ? 'Freigabe erneuern' : 'Renew authorization'}</span>
              </button>
            </>
          ) : (
            <>
              <span className="text-[11px] text-slate-400">
                {lang === 'de'
                  ? 'Eigene Spotify-Playlists & Alben für den Mediaplayer freigeben (strikt nur für dieses Profil).'
                  : 'Authorize your personal Spotify playlists & albums for the Media Player (isolated to this profile).'}
              </span>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSpotifyOAuthConnect()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-1.5 text-[11px] font-semibold text-slate-950 transition hover:bg-emerald-400"
              >
                <Disc3 className="h-3.5 w-3.5" />
                <span>
                  {lang === 'de' ? 'Spotify-Bibliothek freigeben' : 'Authorize Spotify library'}
                </span>
              </button>
            </>
          )}
        </div>
      </section>

      {/* Row 1: Spotify & YouTube Personal Settings */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Spotify Card */}
        <section className="np-card space-y-4 rounded-3xl p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
                <Music className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">
                  {lang === 'de' ? 'Mein Spotify' : 'My Spotify'}
                </h3>
                <p className="text-[11px] text-slate-400">
                  {lang === 'de'
                    ? 'Persönliche Lieblings-Playlist, Album oder Podcast für 1-Klick-Start'
                    : 'Personal favorite playlist, album or podcast for 1-click playback'}
                </p>
              </div>
            </div>
            {spotifyUrl.trim() && (
              <button
                type="button"
                onClick={() =>
                  onPlayPersonalMedia({
                    kind: 'spotify',
                    title: spotifyLabel.trim() || `${activeProfile.displayName} · Spotify`,
                    url: spotifyUrl.trim(),
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                <Play className="h-3.5 w-3.5" />
                <span>{lang === 'de' ? 'Abspielen' : 'Play'}</span>
              </button>
            )}
          </div>

          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-400">
                {lang === 'de' ? 'Bezeichnung' : 'Label'}
              </label>
              <input
                type="text"
                value={spotifyLabel}
                onChange={(e) => setSpotifyLabel(e.target.value)}
                placeholder={lang === 'de' ? 'z. B. Mein Morgen-Mix' : 'e.g. Morning Mix'}
                className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-white focus:border-emerald-500/60 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-400">
                {lang === 'de' ? 'Spotify-Link (Playlist, Album, Track oder Künstler)' : 'Spotify URL (Playlist, Album, Track or Artist)'}
              </label>
              <input
                type="url"
                value={spotifyUrl}
                onChange={(e) => setSpotifyUrl(e.target.value)}
                placeholder="https://open.spotify.com/playlist/..."
                className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-emerald-500/60 focus:outline-none"
              />
            </div>
          </div>
        </section>

        {/* YouTube Card */}
        <section className="np-card space-y-4 rounded-3xl p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-400">
                <Youtube className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">
                  {lang === 'de' ? 'Mein YouTube' : 'My YouTube'}
                </h3>
                <p className="text-[11px] text-slate-400">
                  {lang === 'de'
                    ? 'Persönliche YouTube-Playlist, Livestream oder Musikvideo'
                    : 'Personal YouTube playlist, livestream or music video'}
                </p>
              </div>
            </div>
            {youtubeUrl.trim() && (
              <button
                type="button"
                onClick={() =>
                  onPlayPersonalMedia({
                    kind: 'youtube',
                    title: youtubeLabel.trim() || `${activeProfile.displayName} · YouTube`,
                    url: youtubeUrl.trim(),
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-400"
              >
                <Play className="h-3.5 w-3.5" />
                <span>{lang === 'de' ? 'Abspielen' : 'Play'}</span>
              </button>
            )}
          </div>

          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-400">
                {lang === 'de' ? 'Bezeichnung' : 'Label'}
              </label>
              <input
                type="text"
                value={youtubeLabel}
                onChange={(e) => setYoutubeLabel(e.target.value)}
                placeholder={lang === 'de' ? 'z. B. Lofi Focus / Nachrichten' : 'e.g. Lofi Focus / News'}
                className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-white focus:border-rose-500/60 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-400">
                {lang === 'de' ? 'YouTube-Link (Video, Stream oder Playlist)' : 'YouTube URL (Video, Stream or Playlist)'}
              </label>
              <input
                type="url"
                value={youtubeUrl}
                onChange={(e) => setYoutubeUrl(e.target.value)}
                placeholder="https://www.youtube.com/watch?v=... oder playlist?list=..."
                className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-xs text-white focus:border-rose-500/60 focus:outline-none"
              />
            </div>
          </div>
        </section>
      </div>

      {/* Row 2: Personal Start Transit Stop (ÖPNV) */}
      <section className="np-card space-y-4 rounded-3xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400">
              <TrainFront className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">
                {lang === 'de' ? 'Meine Start-Haltestelle (ÖPNV)' : 'My Start Transit Stop'}
              </h3>
              <p className="text-[11px] text-slate-400">
                {lang === 'de'
                  ? 'Wird im Nahverkehrsbereich automatisch als deine persönliche Live-Abfahrtstafel angezeigt.'
                  : 'Automatically pinned as your personal live departure board in Transit.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenTransit}
            className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-amber-500/40 hover:text-white"
          >
            {lang === 'de' ? 'Nahverkehr öffnen →' : 'Open Transit →'}
          </button>
        </div>

        {/* Active Stop Chip + Search */}
        <div className="flex flex-wrap items-center gap-2">
          {homeStop ? (
            <div className="inline-flex items-center gap-2 rounded-xl border border-amber-500/45 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200">
              <MapPin className="h-3.5 w-3.5" />
              <span>{homeStop.name}</span>
              <button
                type="button"
                onClick={() => {
                  setHomeStop(null);
                  void persistPersonal({ homeStop: null });
                }}
                title={lang === 'de' ? 'Entfernen' : 'Remove'}
                className="rounded p-0.5 text-amber-300 hover:bg-amber-500/20"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <span className="text-xs text-slate-500">
              {lang === 'de' ? 'Noch keine Start-Haltestelle ausgewählt.' : 'No start stop selected yet.'}
            </span>
          )}
        </div>

        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={stopQuery}
              onChange={(e) => setStopQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSearchStops();
                }
              }}
              placeholder={
                lang === 'de'
                  ? 'Haltestelle suchen (z. B. S Ostkreuz, U Hermannplatz, Alexanderplatz)…'
                  : 'Search stop (e.g. Alexanderplatz, Ostkreuz)…'
              }
              className="w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pr-3 pl-9 text-xs text-white focus:border-amber-500/60 focus:outline-none"
            />
          </div>
          <button
            type="button"
            disabled={searchingStops}
            onClick={() => void handleSearchStops()}
            className="rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-60"
          >
            {searchingStops ? '…' : lang === 'de' ? 'Suchen' : 'Search'}
          </button>
        </div>

        {stopResults.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {stopResults.map((st) => {
              const selected = homeStop?.id === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => {
                    setHomeStop(st);
                    setStopResults([]);
                    setStopQuery('');
                    void persistPersonal({ homeStop: st });
                  }}
                  className={`rounded-xl border px-3 py-1.5 text-xs transition ${
                    selected
                      ? 'border-amber-500/50 bg-amber-500/20 text-amber-200'
                      : 'border-slate-800 bg-slate-950 text-slate-200 hover:border-amber-500/40'
                  }`}
                >
                  {st.name}
                </button>
              );
            })}
          </div>
        )}

        {/* Live Departures Preview for Start Stop */}
        {homeStop && (
          <div className="space-y-2 border-t border-slate-800/80 pt-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-300">
                {lang === 'de' ? `Nächste Abfahrten ab ${homeStop.name}` : `Next Departures from ${homeStop.name}`}
              </span>
              <button
                type="button"
                onClick={() => void loadHomeStopDepartures(homeStop)}
                disabled={loadingDeps}
                className="inline-flex items-center gap-1 text-[11px] text-amber-300 hover:text-amber-200"
              >
                <RefreshCw className={`h-3 w-3 ${loadingDeps ? 'animate-spin' : ''}`} />
                <span>{lang === 'de' ? 'Aktualisieren' : 'Refresh'}</span>
              </button>
            </div>
            {stopDepartures.length === 0 ? (
              <p className="text-xs text-slate-500">
                {loadingDeps
                  ? lang === 'de'
                    ? 'Lade Live-Abfahrten…'
                    : 'Loading live departures…'
                  : lang === 'de'
                    ? 'Aktuell keine Abfahrten verfügbar.'
                    : 'No departures available right now.'}
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {stopDepartures.slice(0, 6).map((dep) => {
                  const diffMin = Math.round((Date.parse(dep.when) - Date.now()) / 60000);
                  const timeStr =
                    diffMin <= 0
                      ? lang === 'de'
                        ? 'jetzt'
                        : 'now'
                      : diffMin < 60
                        ? `in ${diffMin} min`
                        : new Date(dep.when).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
                  return (
                    <div
                      key={dep.id}
                      className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                        dep.cancelled
                          ? 'border-rose-500/40 bg-rose-500/10'
                          : 'border-slate-800 bg-slate-950/70'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={`shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold ${lineBadgeStyle(
                            dep.line
                          )}`}
                        >
                          {dep.line}
                        </span>
                        <span className={`truncate text-slate-200 ${dep.cancelled ? 'line-through opacity-70' : ''}`}>
                          {dep.direction}
                        </span>
                      </div>
                      <span
                        className={`shrink-0 font-mono text-[11px] font-semibold tabular-nums ${
                          dep.cancelled
                            ? 'text-rose-400'
                            : dep.delayMinutes > 2
                              ? 'text-amber-300'
                              : 'text-emerald-300'
                        }`}
                      >
                        {dep.cancelled ? (lang === 'de' ? 'Ausfall' : 'Cancelled') : timeStr}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Row 3: Favorite Meals & Personal To-Do Lists */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Favorite Meals */}
        <section className="np-card space-y-4 rounded-3xl p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-pink-500/15 text-pink-400">
                <UtensilsCrossed className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">
                  {lang === 'de' ? 'Meine Lieblingsessen' : 'My Favorite Meals'}
                </h3>
                <p className="text-[11px] text-slate-400">
                  {lang === 'de'
                    ? 'Werden in „Essen & Rezepte“ als persönliche Essenswünsche angezeigt.'
                    : 'Shown as your personal meal wishes in Meals & Recipes.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenMeals}
              className="rounded-xl border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-300 hover:text-white"
            >
              {lang === 'de' ? 'Essen →' : 'Meals →'}
            </button>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={mealInput}
              onChange={(e) => setMealInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addMealWish(mealInput);
                }
              }}
              placeholder={lang === 'de' ? 'Lieblingsgericht hinzufügen…' : 'Add a favorite meal…'}
              className="flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-white focus:border-pink-500/60 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => addMealWish(mealInput)}
              className="inline-flex items-center gap-1 rounded-xl bg-pink-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-pink-400"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{lang === 'de' ? 'Hinzufügen' : 'Add'}</span>
            </button>
          </div>

          {mealWishes.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {mealWishes.map((wish) => (
                <span
                  key={wish}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-pink-500/35 bg-pink-500/15 px-3 py-1 text-xs font-medium text-pink-200"
                >
                  <Heart className="h-3 w-3 text-pink-400" />
                  <span>{wish}</span>
                  <button
                    type="button"
                    onClick={() => removeMealWish(wish)}
                    className="rounded p-0.5 text-pink-300 hover:bg-pink-500/20"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              {lang === 'de' ? 'Noch keine Lieblingsessen eingetragen.' : 'No favorite meals added yet.'}
            </p>
          )}

          <div className="border-t border-slate-800/70 pt-3">
            <div className="mb-1.5 text-[10px] font-semibold tracking-wider text-slate-500 uppercase">
              {lang === 'de' ? 'Schnell hinzufügen' : 'Quick add'}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {mealSuggestions
                .filter((s) => !mealWishes.some((m) => m.toLowerCase() === s.toLowerCase()))
                .slice(0, 6)
                .map((sug) => (
                  <button
                    key={sug}
                    type="button"
                    onClick={() => addMealWish(sug)}
                    className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1 text-[11px] text-slate-300 hover:border-pink-500/40 hover:text-pink-200"
                  >
                    + {sug}
                  </button>
                ))}
            </div>
          </div>
        </section>

        {/* Personal To-Do Lists */}
        <section className="np-card space-y-4 rounded-3xl p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-cyan-500/15 text-cyan-400">
                <CheckSquare className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">
                  {lang === 'de' ? 'Meine Aufgaben' : 'My Tasks'}
                </h3>
                <p className="text-[11px] text-slate-400">
                  {lang === 'de'
                    ? 'Wähle deine zugeordneten Listen aus oder erstelle direkt eine neue Liste.'
                    : 'Choose your assigned lists or create a new personal list right here.'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenTodos}
              className="rounded-xl border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-300 hover:text-white"
            >
              {lang === 'de' ? 'Aufgaben →' : 'Tasks →'}
            </button>
          </div>

          <div className="space-y-2">
            {todoLists.length === 0 ? (
              <p className="text-xs text-slate-500">
                {lang === 'de' ? 'Noch keine Aufgaben-Listen vorhanden.' : 'No task lists yet.'}
              </p>
            ) : (
              todoLists.map((list) => {
                const checked = assignedTodoIds.includes(list.id);
                const openCount = list.items.filter((i) => !i.done).length;
                return (
                  <button
                    key={list.id}
                    type="button"
                    onClick={() => toggleTodoListAssignment(list.id)}
                    className={`flex w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-left text-xs transition ${
                      checked
                        ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                        : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <span
                        className={`flex h-4 w-4 items-center justify-center rounded border ${
                          checked ? 'border-cyan-400 bg-cyan-500 text-slate-950' : 'border-slate-600'
                        }`}
                      >
                        {checked && <Check className="h-3 w-3" />}
                      </span>
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: list.color || '#06b6d4' }} />
                      <span className="font-semibold">{list.name}</span>
                    </span>
                    <span className="rounded-md bg-slate-900/90 px-2 py-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
                      {openCount} {lang === 'de' ? 'offen' : 'open'}
                    </span>
                  </button>
                );
              })
            )}
          </div>

          <div className="flex gap-2 border-t border-slate-800/70 pt-3">
            <input
              type="text"
              value={newTodoListName}
              onChange={(e) => setNewTodoListName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleCreatePersonalTodoList();
                }
              }}
              placeholder={lang === 'de' ? 'Neue persönliche Aufgaben-Liste anlegen…' : 'Create new personal task list…'}
              className="flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-white focus:border-cyan-500/60 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleCreatePersonalTodoList()}
              className="inline-flex items-center gap-1 rounded-xl bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{lang === 'de' ? 'Anlegen' : 'Create'}</span>
            </button>
          </div>
        </section>
      </div>

      {/* Consumer Authentication Provider Modal (Google, Apple-ID, Facebook — per user profile) */}
      {loginModal && (
        <Dialog
          open={true}
          onClose={() => setLoginModal(null)}
          ariaLabel={
            loginModal === 'spotify'
              ? lang === 'de'
                ? 'Bei Spotify anmelden'
                : 'Sign in to Spotify'
              : lang === 'de'
                ? 'Bei YouTube anmelden'
                : 'Sign in to YouTube'
          }
          backdropClassName="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          panelClassName="w-full max-w-sm rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
        >
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-base font-bold text-white">
                {loginModal === 'spotify'
                  ? lang === 'de'
                    ? 'Bei Spotify anmelden'
                    : 'Sign in to Spotify'
                  : lang === 'de'
                    ? 'Bei YouTube anmelden'
                    : 'Sign in to YouTube'}
              </h3>
              <button type="button" onClick={() => setLoginModal(null)} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mb-4 text-xs text-slate-400">
              {lang === 'de'
                ? 'Wähle deinen gewohnten Anmeldedienst. Es werden keine API-Keys oder Entwicklerdaten benötigt.'
                : 'Choose your preferred sign-in provider. No API keys or developer credentials required.'}
            </p>

            {loginModal === 'spotify' ? (
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => handleConsumerSignIn('spotify', 'google')}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-white py-2.5 text-xs font-bold text-slate-900 transition hover:bg-slate-100"
                >
                  <span>G</span>
                  <span>{lang === 'de' ? 'Weiter mit Google' : 'Continue with Google'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleConsumerSignIn('spotify', 'apple')}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl border border-slate-700 bg-black py-2.5 text-xs font-bold text-white transition hover:bg-slate-950"
                >
                  <span>{lang === 'de' ? 'Weiter mit Apple-ID' : 'Continue with Apple ID'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleConsumerSignIn('spotify', 'facebook')}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#1877F2] py-2.5 text-xs font-bold text-white transition hover:brightness-110"
                >
                  <span>f</span>
                  <span>{lang === 'de' ? 'Weiter mit Facebook' : 'Continue with Facebook'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleConsumerSignIn('spotify', 'spotify')}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400"
                >
                  <Disc3 className="h-4 w-4" />
                  <span>{lang === 'de' ? 'Mit Spotify-Konto (E-Mail)' : 'Continue with Spotify Email'}</span>
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => handleConsumerSignIn('youtube', 'google')}
                  className="flex w-full items-center justify-center gap-2 rounded-2xl bg-white py-2.5 text-xs font-bold text-slate-900 transition hover:bg-slate-100"
                >
                  <span>G</span>
                  <span>{lang === 'de' ? 'Mit Google-Konto bei YouTube anmelden' : 'Sign in to YouTube with Google'}</span>
                </button>
              </div>
            )}

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setLoginModal(null)}
                className="rounded-xl border border-slate-700 px-3.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              >
                {lang === 'de' ? 'Abbrechen' : 'Cancel'}
              </button>
            </div>
        </Dialog>
      )}
    </div>
  );
}
