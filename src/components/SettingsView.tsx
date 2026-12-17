import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, Download, LayoutPanelLeft, LayoutPanelTop,
  Monitor, Moon, Network, Palette, Plus, Save, Search,
  Settings2, Shield, Sun, TrainFront, Trash2, Upload, Video, XCircle,
} from 'lucide-react';
import type {
  CalendarSource,
  CameraAccessMode,
  CameraConfig,
  CameraStreamQuality,
  ColorMode,
  DesignPreset,
  FamilyProfile,
  HueScene,
  IntegrationSettings,
  KioskMediaDisplayMode,
  KioskModuleConfig,
  KioskSleepSchedule,
  MediaBackgroundMode,
  NavLayout,
  ServiceKind,
  SmartHomeEntity,
  TransitSocialChannel,
} from '@shared/types';
import {
  fetchSettings,
  connectBringApi,
  listBringListsApi,
  searchBvgStopsApi,
  searchTransitCatalogApi,
  searchWeatherLocationsApi,
  testCameraConnectionApi,
  testIntegrationConnection,
  testTransitFilterApi,
  updateAdminPasswordApi,
} from '../api';
import { applySavedBring, newBringPassword, omitUnchangedBringTokens } from '../bringSettings';
import { useI18n } from '../i18n';
import { DEFAULT_KIOSK_ROTATION_SEC, normalizeKioskDisplayMode } from '@shared/kioskMedia';
import { DEFAULT_KIOSK_SLEEP_SCHEDULE, normalizeKioskSleepSchedule } from '@shared/kioskSleep';
import { getKioskModuleLabel, normalizeKioskLayout } from './KioskView';
import { KioskMediaManager } from './KioskMediaManager';
import { SystemRestartCard } from './SystemRestartDialog';
import { HuePairingWidget } from './HuePairingWidget';
import { CleanupCenterCard } from './CleanupCenterCard';
import { SmartHomeRoomAdmin } from './SmartHomeRoomAdmin';
import { HomeAssistantDialog } from './dialogs/HomeAssistantDialog';
import { WebUntisDialog } from './dialogs/WebUntisDialog';
import { GoogleCalendarDialog } from './dialogs/GoogleCalendarDialog';
import { BoschSmartHomeDialog } from './dialogs/BoschSmartHomeDialog';
import { NetworkDiscoveryDialog } from './dialogs/NetworkDiscoveryDialog';
import {
  ImportConfirmDialog,
  validateImport,
  type ImportValidationResult,
} from './dialogs/ImportConfirmDialog';

interface SettingsViewProps {
  smartHomeRooms?: Array<{ room: string; count: number }>;
  allSmartHomeRooms?: Array<{ room: string; count: number }>;
  /** Devices and scenes as the systems report them (no aliases applied), for the room table and diagnosis */
  smartHomeEntities?: SmartHomeEntity[];
  smartHomeScenes?: HueScene[];
  profiles?: FamilyProfile[];
  /** Bring! was connected or its list changed here (already saved by the server). */
  onBringSettingsChanged?: (bring: IntegrationSettings['bring'], connected: boolean) => void;
  onSaveSettings: (next: IntegrationSettings) => Promise<void>;
  onUpdateAppearance?: (patch: {
    designPreset?: DesignPreset;
    colorMode?: ColorMode;
    navLayout?: NavLayout;
  }) => Promise<void>;
  onEnterSleepMode?: () => void;
  onOpenRestartDialog?: (mode?: 'choose' | 'confirm-server') => void;
}

const COLORS = ['#06b6d4', '#10b981', '#f59e0b', '#a855f7', '#ec4899', '#3b82f6'];

const HOMELAB_PRESETS: Array<{ name: string; url: string; kind: ServiceKind }> = [
  { name: 'Proxmox VE', url: 'https://192.168.178.20:8006', kind: 'dashboard' },
  { name: 'Pi-hole', url: 'http://192.168.178.2/admin', kind: 'network' },
  { name: 'Grafana', url: 'http://192.168.178.20:3000', kind: 'monitoring' },
  { name: 'Portainer', url: 'http://192.168.178.20:9000', kind: 'dashboard' },
  { name: 'UniFi Controller', url: 'https://192.168.178.10:8443', kind: 'network' },
  { name: 'Synology DSM', url: 'https://192.168.178.30:5001', kind: 'storage' },
  { name: 'Jellyfin', url: 'http://192.168.178.30:8096', kind: 'media' },
];

export function SettingsView({
  smartHomeRooms = [],
  allSmartHomeRooms = [],
  smartHomeEntities = [],
  smartHomeScenes = [],
  profiles = [],
  onBringSettingsChanged,
  onSaveSettings,
  onUpdateAppearance,
  onEnterSleepMode,
  onOpenRestartDialog,
}: SettingsViewProps) {
  const { lang, setLang } = useI18n();
  const [activeSettingsTab, setActiveSettingsTab] = useState<
    'design' | 'smarthome' | 'calendars' | 'media' | 'transit' | 'services' | 'system'
  >('design');
  const [form, setForm] = useState<IntegrationSettings | null>(null);
  const [savedBaseline, setSavedBaseline] = useState<IntegrationSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [calendarSaveNotice, setCalendarSaveNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const hasUnsavedChanges = useMemo(() => {
    if (!form || !savedBaseline) return false;
    return JSON.stringify(form) !== JSON.stringify(savedBaseline);
  }, [form, savedBaseline]);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; message: string }>>({});

  // Dialog visibility state
  const [showHaDialog, setShowHaDialog] = useState(false);
  const [showBoschDialog, setShowBoschDialog] = useState(false);
  const [showNetworkDialog, setShowNetworkDialog] = useState(false);

  // Admin password change state
  const [currentAdminPwd, setCurrentAdminPwd] = useState('');
  const [newAdminPwd, setNewAdminPwd] = useState('');
  const [pwdFeedback, setPwdFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Bring! lists lookup state
  const [bringLists, setBringLists] = useState<Array<{ listUuid: string; name: string }>>([]);
  const [bringMsg, setBringMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loadingBring, setLoadingBring] = useState(false);
  const bringConnected = Boolean(savedBaseline?.configuredSecrets?.bringConnected);

  /** Lists of the connected account, using the tokens stored on the server. */
  const loadStoredBringLists = async () => {
    setLoadingBring(true);
    setBringMsg(null);
    try {
      const res = await listBringListsApi();
      if (res.ok) setBringLists(res.lists);
      else setBringMsg({ ok: false, text: res.error || bringLoadError });
    } catch {
      setBringMsg({ ok: false, text: bringLoadError });
    } finally {
      setLoadingBring(false);
    }
  };
  const bringLoadError =
    lang === 'de' ? 'Bring!-Listen konnten nicht geladen werden.' : 'Could not load Bring! lists.';

  useEffect(() => {
    if (activeSettingsTab === 'media' && bringConnected && bringLists.length === 0) {
      void loadStoredBringLists();
    }
    // Only when the section is opened or the account gets connected, not on every list change
  }, [activeSettingsTab, bringConnected]);

  const [editingWebUntisId, setEditingWebUntisId] = useState<string | null>(null);
  const [editingIcsCalId, setEditingIcsCalId] = useState<string | null>(null);

  // Import validation
  const [importResult, setImportResult] = useState<ImportValidationResult | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Weather location search
  const [cityQuery, setCityQuery] = useState('');
  const [cityResults, setCityResults] = useState<
    Array<{ name: string; country?: string; admin1?: string; latitude: number; longitude: number }>
  >([]);

  // Transit Social Channels (X/Twitter & Instagram) search & filter tester
  const [transitQuery, setTransitQuery] = useState('');
  const [transitPlatform, setTransitPlatform] = useState<'all' | 'bluesky' | 'mastodon' | 'x' | 'instagram'>('all');
  const [transitCatalog, setTransitCatalog] = useState<
    Array<{
      platform: 'bluesky' | 'mastodon' | 'x' | 'instagram';
      handle: string;
      label: string;
      operator: string;
      region: string;
    }>
  >([]);
  const [stopQuery, setStopQuery] = useState('');
  const [stopResults, setStopResults] = useState<Array<{ id: string; name: string }>>([]);
  const [filterTestText, setFilterTestText] = useState('');
  const [filterTestResult, setFilterTestResult] = useState<{
    relevant: boolean;
    relevanceScore: number;
    lines: string[];
    severity: string;
    matchedKeywords: string[];
    excludedBy?: string;
  } | null>(null);

  useEffect(() => {
    void fetchSettings().then((s) => {
      setForm(s);
      setSavedBaseline(structuredClone(s));
    });
    void searchTransitCatalogApi('', 'all').then(setTransitCatalog);
  }, []);

  if (!form) {
    return <div className="p-8 text-sm text-slate-400">Loading configuration…</div>;
  }

  // ── Bring! account & list ────────────────────────────────────────────────────

  const typedBringPassword = savedBaseline ? newBringPassword(form.bring, savedBaseline.bring) : '';

  /** `/api/bring/connect` saves on the server, so the form and its baseline follow the response. */
  const connectBring = async (
    payload: Parameters<typeof connectBringApi>[0],
    fallbackError: string,
    successText: (listName: string) => string
  ) => {
    setLoadingBring(true);
    setBringMsg(null);
    try {
      const res = await connectBringApi(payload);
      const saved = res.bring;
      if (!res.ok || !saved) {
        setBringMsg({ ok: false, text: res.error || fallbackError });
        return;
      }
      const sent = payload.password ? (['email', 'password'] as const) : [];
      const connected = res.connected ?? true;
      const follow = (target: IntegrationSettings, loaded: IntegrationSettings): IntegrationSettings => ({
        ...target,
        bring: applySavedBring(target.bring, loaded.bring, saved, [...sent]),
        configuredSecrets: target.configuredSecrets
          ? { ...target.configuredSecrets, bringConnected: connected }
          : target.configuredSecrets,
      });
      if (savedBaseline) {
        setForm((prev) => (prev ? follow(prev, savedBaseline) : prev));
        setSavedBaseline(follow(savedBaseline, savedBaseline));
      }
      setBringLists(res.lists);
      onBringSettingsChanged?.(saved, connected);
      // The server falls back to another list if the requested one is gone
      if (payload.listUuid && saved.listUuid !== payload.listUuid) {
        setBringMsg({ ok: false, text: fallbackError });
        return;
      }
      setBringMsg({ ok: true, text: successText(saved.listName ?? '') });
    } catch {
      setBringMsg({ ok: false, text: fallbackError });
    } finally {
      setLoadingBring(false);
    }
  };

  const handleBringAccountButton = () => {
    const email = form.bring.email.trim();
    const emailChanged = email !== (savedBaseline?.bring.email ?? '').trim();
    if (typedBringPassword) {
      void connectBring(
        { authProvider: 'email', email: emailChanged ? email : undefined, password: typedBringPassword },
        lang === 'de' ? 'Bring!-Anmeldung fehlgeschlagen.' : 'Bring! sign-in failed.',
        (listName) =>
          lang === 'de' ? `Verbunden. Aktive Liste: „${listName}“.` : `Connected. Active list: "${listName}".`
      );
    } else if (emailChanged) {
      setBringMsg({
        ok: false,
        text:
          lang === 'de'
            ? 'Für ein anderes Konto bitte auch das Passwort eingeben.'
            : 'Enter the password as well to use another account.',
      });
    } else {
      void loadStoredBringLists();
    }
  };

  const handleSelectBringList = (listUuid: string) => {
    const picked = bringLists.find((l) => l.listUuid === listUuid);
    if (!picked) return;
    void connectBring(
      { listUuid, listName: picked.name },
      lang === 'de'
        ? `Liste „${picked.name}“ konnte nicht ausgewählt werden.`
        : `Could not select list "${picked.name}".`,
      () => (lang === 'de' ? `Aktive Liste gespeichert: „${picked.name}“.` : `Active list saved: "${picked.name}".`)
    );
  };

  // ── Persistence ──────────────────────────────────────────────────────────────

  const persistSettings = (next: IntegrationSettings) =>
    onSaveSettings(omitUnchangedBringTokens(next, savedBaseline));

  const handleSave = async () => {
    setSaving(true);
    setSavedNotice(false);
    try {
      await persistSettings(form);
      setSavedBaseline(structuredClone(form));
      setSavedNotice(true);
    } finally {
      setSaving(false);
    }
  };

  // ── Connection testing ───────────────────────────────────────────────────────

  const runTest = async (
    key: string,
    target: 'homeAssistant' | 'hue' | 'boschSmartHome' | 'calendar',
    payload: Record<string, unknown>,
  ) => {
    setTestResults((prev) => ({ ...prev, [key]: { ok: true, message: 'Testing…' } }));
    const res = await testIntegrationConnection(target, payload);
    setTestResults((prev) => ({ ...prev, [key]: res }));
  };

  // ── Export / Import ──────────────────────────────────────────────────────────

  const handleExport = () => {
    const exportData = { ...form, schemaVersion: 1 };
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `network-pulse-settings-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = (file?: File) => {
    if (!file) return;
    void file.text().then((txt) => {
      const result = validateImport(txt, form);
      setImportResult(result);
    });
    // reset input so same file can be re-picked
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const applyImport = (merged: IntegrationSettings) => {
    setForm(merged);
    setSavedNotice(false);
  };

  // ── Calendar helpers ─────────────────────────────────────────────────────────

  const addCalendar = (type: CalendarSource['type']) => {
    const idx = form.calendars.length;
    const color = COLORS[idx % COLORS.length];
    if (type === 'webuntis') {
      const newCal: CalendarSource = {
        id: `cal-${Date.now()}`,
        name: 'WebUntis Timetable',
        type: 'webuntis',
        enabled: true,
        color,
        url: '',
        school: '',
        username: '',
        password: '',
      };
      setForm({ ...form, calendars: [...form.calendars, newCal] });
      setTimeout(() => setEditingWebUntisId(newCal.id), 50);
    } else {
      const newCal: CalendarSource = {
        id: `cal-${Date.now()}`,
        name: type === 'google_ics' ? 'Google Calendar' : 'CalDAV Calendar',
        type,
        enabled: true,
        color,
        url: '',
      };
      setForm({ ...form, calendars: [...form.calendars, newCal] });
      setTimeout(() => setEditingIcsCalId(newCal.id), 50);
    }
  };

  const updateCalendar = (id: string, patch: Partial<CalendarSource>) => {
    setForm({ ...form, calendars: form.calendars.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  };

  const removeCalendar = (id: string) => {
    setForm({ ...form, calendars: form.calendars.filter((c) => c.id !== id) });
  };

  // ── Custom services ──────────────────────────────────────────────────────────

  const addCustomService = (preset?: { name: string; url: string; kind: ServiceKind }) => {
    setForm({
      ...form,
      customServices: [
        ...form.customServices,
        {
          id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          name: preset?.name ?? 'My Dashboard',
          url: preset?.url ?? 'http://192.168.178.20:3000',
          kind: preset?.kind ?? 'dashboard',
          tags: ['pinned'],
        },
      ],
    });
  };

  // ── Active calendar sources being edited in dialogs ─────────────────────────
  const editingWebUntisSource = form.calendars.find((c) => c.id === editingWebUntisId);
  const editingIcsSource = form.calendars.find((c) => c.id === editingIcsCalId);

  return (
    <div className="max-w-5xl space-y-6">

      {/* ── Dialogs ─────────────────────────────────────────────────────────── */}
      {showHaDialog && (
        <HomeAssistantDialog
          config={form.homeAssistant}
          onSave={(next) => setForm({ ...form, homeAssistant: next })}
          onClose={() => setShowHaDialog(false)}
        />
      )}
      {showBoschDialog && (
        <BoschSmartHomeDialog
          config={form.boschSmartHome}
          onSave={(next, fullSettings) => {
            setForm((prev) =>
              fullSettings ? fullSettings : prev ? { ...prev, boschSmartHome: next } : prev
            );
          }}
          onClose={() => setShowBoschDialog(false)}
        />
      )}
      {showNetworkDialog && (
        <NetworkDiscoveryDialog
          settings={{
            customSubnet: form.customSubnet,
            scanPorts: form.scanPorts,
            autoScanIntervalSec: form.autoScanIntervalSec,
            trustedMacs: form.trustedMacs,
          }}
          onSave={(patch) => setForm({ ...form, ...patch })}
          onClose={() => setShowNetworkDialog(false)}
        />
      )}
      {editingWebUntisSource && (
        <WebUntisDialog
          source={editingWebUntisSource}
          onSave={(next) => updateCalendar(next.id, next)}
          onClose={() => setEditingWebUntisId(null)}
        />
      )}
      {editingIcsSource && (
        <GoogleCalendarDialog
          source={editingIcsSource}
          onSave={(next) => {
            const nextSettings: IntegrationSettings = {
              ...form,
              calendars: form.calendars.map((c) => (c.id === next.id ? next : c)),
            };
            setForm(nextSettings);
            setCalendarSaveNotice(null);
            setSaving(true);
            void persistSettings(nextSettings)
              .then(() => {
                setSavedBaseline(nextSettings);
                setSavedNotice(true);
                setCalendarSaveNotice({
                  ok: true,
                  text:
                    lang === 'de'
                      ? `Kalender „${next.name}“ gespeichert.`
                      : `Calendar "${next.name}" saved.`,
                });
                setTimeout(() => setSavedNotice(false), 2500);
              })
              .catch((err) => {
                setCalendarSaveNotice({
                  ok: false,
                  text:
                    err instanceof Error
                      ? err.message
                      : lang === 'de'
                        ? 'Kalender konnte nicht gespeichert werden (ggf. Admin-Session abgelaufen).'
                        : 'Failed to save calendar (admin session may have expired).',
                });
              })
              .finally(() => setSaving(false));
          }}
          onSaveMany={(picked) => {
            const withoutPlaceholder = form.calendars.filter(
              (c) => c.id !== editingIcsSource.id || Boolean(c.url || c.googleCalendarId)
            );
            const map = new Map(picked.map((p) => [p.id, p]));
            const merged = withoutPlaceholder.map((c) => map.get(c.id) ?? c);
            const existingIds = new Set(withoutPlaceholder.map((c) => c.id));
            const added = picked.filter((p) => !existingIds.has(p.id));
            const nextSettings: IntegrationSettings = {
              ...form,
              calendars: [...merged, ...added],
            };
            setForm(nextSettings);
            setCalendarSaveNotice(null);
            setSaving(true);
            void persistSettings(nextSettings)
              .then(() => {
                setSavedBaseline(nextSettings);
                setSavedNotice(true);
                setCalendarSaveNotice({
                  ok: true,
                  text:
                    lang === 'de'
                      ? `${picked.length} Google-Kalender direkt gespeichert & synchronisiert.`
                      : `${picked.length} Google Calendar(s) saved & synced.`,
                });
                setTimeout(() => setSavedNotice(false), 2500);
              })
              .catch((err) => {
                setCalendarSaveNotice({
                  ok: false,
                  text:
                    err instanceof Error
                      ? err.message
                      : lang === 'de'
                        ? 'Google-Kalender konnten nicht gespeichert werden (ggf. Admin-Session abgelaufen).'
                        : 'Failed to save Google Calendars (admin session may have expired).',
                });
              })
              .finally(() => setSaving(false));
          }}
          onClose={() => {
            // Remove empty unconfigured placeholder if user cancelled on newly added entry
            if (!editingIcsSource.url && !editingIcsSource.googleCalendarId) {
              removeCalendar(editingIcsSource.id);
            }
            setEditingIcsCalId(null);
          }}
        />
      )}
      {importResult && (
        <ImportConfirmDialog
          result={importResult}
          onConfirm={applyImport}
          onClose={() => setImportResult(null)}
        />
      )}

      {/* ── Sticky Settings Header: Central Save Button + Responsive Tab Bar ── */}
      <div className="sticky top-2 z-10 rounded-2xl border border-slate-800/90 bg-slate-950/92 p-3 shadow-lg shadow-black/30 backdrop-blur-md sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-white sm:text-base">
              {lang === 'de' ? 'Einstellungen' : 'Settings'}
            </h2>
            <p className="text-[11px] text-slate-400">
              {hasUnsavedChanges
                ? lang === 'de'
                  ? 'Ungespeicherte Änderungen vorhanden'
                  : 'You have unsaved changes'
                : lang === 'de'
                  ? 'Alle Änderungen sind gespeichert'
                  : 'All changes saved'}
            </p>
            {calendarSaveNotice && (
              <p
                className={`mt-1 text-[11px] font-medium ${
                  calendarSaveNotice.ok ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {calendarSaveNotice.text}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {savedNotice && (
              <span className="inline-flex items-center gap-1 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-medium text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>{lang === 'de' ? 'Gespeichert!' : 'Saved!'}</span>
              </span>
            )}
            {hasUnsavedChanges && savedBaseline && (
              <button
                type="button"
                onClick={() => setForm(structuredClone(savedBaseline))}
                className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-300 transition hover:bg-slate-800 hover:text-white"
              >
                {lang === 'de' ? 'Zurücksetzen' : 'Reset'}
              </button>
            )}
            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition sm:text-sm ${
                hasUnsavedChanges
                  ? 'bg-cyan-500 text-slate-950 shadow-md shadow-cyan-500/25 hover:bg-cyan-400'
                  : 'bg-cyan-500/85 text-slate-950 hover:bg-cyan-400'
              } disabled:opacity-60`}
            >
              <Save className="h-4 w-4" />
              <span>
                {saving
                  ? lang === 'de'
                    ? 'Speichere…'
                    : 'Saving…'
                  : lang === 'de'
                    ? 'Speichern'
                    : 'Save'}
              </span>
            </button>
          </div>
        </div>

        {/* Scrollable / Responsive Tab Bar */}
        <div role="tablist" className="oh-tab-strip mt-3 pb-0.5">
          {(
            [
              { id: 'design', label: lang === 'de' ? 'Design & Kiosk' : 'Design & Kiosk' },
              { id: 'smarthome', label: 'Smart Home' },
              { id: 'calendars', label: lang === 'de' ? 'Kalender & WebUntis' : 'Calendars & WebUntis' },
              { id: 'media', label: lang === 'de' ? 'Medien & Einkauf' : 'Media & Shopping' },
              { id: 'transit', label: lang === 'de' ? 'ÖPNV & Feeds' : 'Transit & Feeds' },
              { id: 'services', label: lang === 'de' ? 'Dienste & Kameras' : 'Services & Cameras' },
              { id: 'system', label: lang === 'de' ? 'System & Wetter' : 'System & Weather' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSettingsTab(tab.id)}
              className={`min-h-[44px] shrink-0 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                activeSettingsTab === tab.id
                  ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                  : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* ── 1. Discovery Engine & Scheduler (System Tab) ────────────────────── */}
      {activeSettingsTab === 'system' && (
        <CleanupCenterCard
          onAfterPurge={() => {
            void fetchSettings().then((s) => {
              setForm(s);
              setSavedBaseline(structuredClone(s));
            });
          }}
        />
      )}

      {activeSettingsTab === 'system' && (
      <section className="np-card space-y-4 rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">Discovery Engine & Scheduler</h2>
            <p className="text-xs text-slate-400">
              Control background LAN scanning, automation cooldowns, and backup/restore your configuration.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" /> Export JSON
            </button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800">
              <Upload className="h-3.5 w-3.5" /> Import JSON
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => handleImportFile(e.target.files?.[0])}
              />
            </label>
          </div>
        </div>

        {/* Summary row + Configure button */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
          <div className="flex flex-wrap gap-4 text-xs text-slate-400">
            <span>Scan interval: <strong className="text-slate-200">{form.autoScanIntervalSec}s</strong></span>
            <span>Ports: <strong className="text-slate-200">{form.scanPorts.length} ports</strong></span>
            <span>Subnet: <strong className="text-slate-200">{form.customSubnet || 'auto'}</strong></span>
            <span>Trusted MACs: <strong className="text-slate-200">{form.trustedMacs.length}</strong></span>
            <span>Automation cooldown: <strong className="text-slate-200">{form.automationCooldownMin}min</strong></span>
          </div>
          <button
            type="button"
            onClick={() => setShowNetworkDialog(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20"
          >
            <Network className="h-3.5 w-3.5" /> Configure Discovery
          </button>
        </div>

        {/* Automation cooldown & Admin PIN */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-400">Automation Rule Cooldown</label>
            <select
              value={form.automationCooldownMin}
              onChange={(e) => setForm({ ...form, automationCooldownMin: Number(e.target.value) })}
              className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100"
            >
              <option value={0}>No cooldown</option>
              <option value={5}>5 minutes</option>
              <option value={15}>15 minutes (Recommended)</option>
              <option value={60}>60 minutes</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-400">
              Admin Password Protection (Change Password)
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                type="password"
                value={currentAdminPwd}
                onChange={(e) => setCurrentAdminPwd(e.target.value)}
                placeholder="Current password"
                className="min-w-[120px] flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100"
              />
              <input
                type="password"
                value={newAdminPwd}
                onChange={(e) => setNewAdminPwd(e.target.value)}
                placeholder="New password (min 4 chars)"
                className="min-w-[140px] flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100"
              />
              <button
                type="button"
                onClick={async () => {
                  const res = await updateAdminPasswordApi({
                    currentPassword: currentAdminPwd,
                    newPassword: newAdminPwd,
                  });
                  setPwdFeedback({
                    ok: res.ok,
                    text: res.ok ? 'Admin password updated.' : res.error || 'Failed to update password.',
                  });
                  if (res.ok) {
                    setCurrentAdminPwd('');
                    setNewAdminPwd('');
                  }
                }}
                className="rounded-xl bg-amber-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400"
              >
                Update
              </button>
            </div>
            {pwdFeedback && (
              <p className={`mt-1 text-[11px] ${pwdFeedback.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
                {pwdFeedback.text}
              </p>
            )}

            {/* Configurable Admin Auto-Logout on Inactivity (Default 60 min) */}
            <div className="mt-4 space-y-2 border-t border-slate-800/80 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-slate-200">
                  {lang === 'de'
                    ? 'Automatischer Admin-Logout bei Inaktivität (Minuten)'
                    : 'Auto-Logout Admin on Inactivity (Minutes)'}
                </label>
                <input
                  type="number"
                  min={0}
                  max={1440}
                  value={form.dashboardPrefs?.adminAutoLogoutMinutes ?? 60}
                  onChange={(e) => {
                    const val = Math.max(0, Math.min(1440, Number(e.target.value) || 0));
                    setForm({
                      ...form,
                      dashboardPrefs: {
                        ...form.dashboardPrefs,
                        adminAutoLogoutMinutes: val,
                      },
                    });
                  }}
                  className="w-24 rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-white"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  { mins: 0, label: lang === 'de' ? 'Deaktiviert (0)' : 'Disabled (0)' },
                  { mins: 15, label: '15 min' },
                  { mins: 30, label: '30 min' },
                  { mins: 60, label: lang === 'de' ? '60 min (Standard)' : '60 min (Default)' },
                  { mins: 120, label: '120 min' },
                ].map((opt) => {
                  const active = (form.dashboardPrefs?.adminAutoLogoutMinutes ?? 60) === opt.mins;
                  return (
                    <button
                      key={opt.mins}
                      type="button"
                      onClick={() =>
                        setForm({
                          ...form,
                          dashboardPrefs: {
                            ...form.dashboardPrefs,
                            adminAutoLogoutMinutes: opt.mins,
                          },
                        })
                      }
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                        active
                          ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                          : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>
      )}

      {/* ── Weather & Forecast Configuration (System Tab) ────────────────────── */}
      {activeSettingsTab === 'system' && (
      <section className="np-card space-y-4 rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white">Weather &amp; Forecast Module</h2>
            <p className="text-xs text-slate-400">
              Powered by Open-Meteo (no API key required). Search your city to set coordinates.
            </p>
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-200">
            <input
              type="checkbox"
              checked={form.weather.enabled}
              onChange={(e) => setForm({ ...form, weather: { ...form.weather, enabled: e.target.checked } })}
              className="accent-cyan-400"
            />
            <span>Enabled</span>
          </label>
        </div>

        <div className="flex gap-2">
          <input
            type="text"
            value={cityQuery}
            onChange={(e) => setCityQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                void searchWeatherLocationsApi(cityQuery).then(setCityResults);
              }
            }}
            placeholder="Search city (e.g. Munich, Berlin, Zurich)..."
            className="flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-white"
          />
          <button
            type="button"
            onClick={() => void searchWeatherLocationsApi(cityQuery).then(setCityResults)}
            className="rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3.5 py-2 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20"
          >
            Search City
          </button>
        </div>

        {cityResults.length > 0 && (
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {cityResults.map((c, idx) => (
              <button
                key={`${c.name}-${idx}`}
                type="button"
                onClick={() => {
                  setForm({
                    ...form,
                    weather: {
                      ...form.weather,
                      locationName: [c.name, c.country].filter(Boolean).join(', '),
                      latitude: c.latitude,
                      longitude: c.longitude,
                    },
                  });
                  setCityResults([]);
                  setCityQuery('');
                }}
                className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-left text-xs text-slate-200 hover:border-cyan-500/50"
              >
                <span>
                  {c.name}
                  {c.admin1 ? `, ${c.admin1}` : ''} {c.country ? `(${c.country})` : ''}
                </span>
                <span className="font-mono text-[10px] text-slate-500">
                  {c.latitude.toFixed(2)}, {c.longitude.toFixed(2)}
                </span>
              </button>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <div className="md:col-span-2">
            <label className="mb-1 block text-[11px] text-slate-400">Location Name</label>
            <input
              type="text"
              value={form.weather.locationName}
              onChange={(e) => setForm({ ...form, weather: { ...form.weather, locationName: e.target.value } })}
              className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-slate-400">Latitude / Longitude</label>
            <div className="flex gap-1.5">
              <input
                type="number"
                step="0.01"
                value={form.weather.latitude}
                onChange={(e) => setForm({ ...form, weather: { ...form.weather, latitude: Number(e.target.value) } })}
                className="w-1/2 rounded-xl border border-slate-800 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-200"
              />
              <input
                type="number"
                step="0.01"
                value={form.weather.longitude}
                onChange={(e) => setForm({ ...form, weather: { ...form.weather, longitude: Number(e.target.value) } })}
                className="w-1/2 rounded-xl border border-slate-800 bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-200"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-[11px] text-slate-400">Units</label>
            <select
              value={form.weather.units}
              onChange={(e) =>
                setForm({ ...form, weather: { ...form.weather, units: e.target.value as 'C' | 'F' } })
              }
              className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-white"
            >
              <option value="C">Celsius (°C)</option>
              <option value="F">Fahrenheit (°F)</option>
            </select>
          </div>
        </div>
      </section>
      )}

      {/* ── App & System Restart (System Tab) ────────────────────────────────── */}
      {activeSettingsTab === 'system' && onOpenRestartDialog && (
        <SystemRestartCard onOpenRestartDialog={onOpenRestartDialog} />
      )}

      {/* ── 2. Smart Home & Router Integrations ──────────────────────────────── */}
      {activeSettingsTab === 'smarthome' && (
      <section className="np-card space-y-5 rounded-2xl p-4 sm:p-5">
        <div>
          <h2 className="text-base font-semibold text-white">Smart Home & Router Integrations</h2>
          <p className="text-xs text-slate-400">
            Click <strong>Configure</strong> for a detailed setup dialog with inline help and live connection testing.
          </p>
        </div>

        {/* Home Assistant */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
          <div className="flex items-center gap-3">
            <input
              type="checkbox"
              checked={form.homeAssistant.enabled}
              onChange={(e) => setForm({ ...form, homeAssistant: { ...form.homeAssistant, enabled: e.target.checked } })}
              className="accent-cyan-400"
            />
            <div>
              <p className="text-sm font-medium text-white">Home Assistant</p>
              <p className="font-mono text-xs text-slate-500">{form.homeAssistant.url || 'Not configured'}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {testResults.ha && (
              <span className={`inline-flex items-center gap-1 text-xs ${testResults.ha.ok ? 'text-emerald-400' : 'text-rose-400'}`}>
                {testResults.ha.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                {testResults.ha.message}
              </span>
            )}
            <button
              type="button"
              onClick={() => void runTest('ha', 'homeAssistant', form.homeAssistant as unknown as Record<string, unknown>)}
              className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-cyan-300 hover:bg-slate-700"
            >
              Test
            </button>
            <button
              type="button"
              onClick={() => setShowHaDialog(true)}
              className="inline-flex items-center gap-1 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20"
            >
              <Settings2 className="h-3.5 w-3.5" /> Configure
            </button>
          </div>
        </div>

        {/* Philips Hue */}
        <HuePairingWidget
          bridgeIp={form.hue.bridgeIp}
          apiKey={form.hue.apiKey}
          enabled={form.hue.enabled}
          onPaired={(hueNext, fullSettings) => {
            setForm((prev) => (fullSettings ? fullSettings : prev ? { ...prev, hue: hueNext } : prev));
          }}
          onToggleEnabled={(enabled) => setForm({ ...form, hue: { ...form.hue, enabled } })}
          onManualChange={(patch) => setForm({ ...form, hue: { ...form.hue, ...patch } })}
        />

        {/* Bosch Smart Home */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
          <div className="flex items-center gap-3">
            <input
              type="checkbox"
              checked={form.boschSmartHome.enabled}
              onChange={(e) =>
                setForm({
                  ...form,
                  boschSmartHome: { ...form.boschSmartHome, enabled: e.target.checked },
                })
              }
              className="accent-cyan-400"
            />
            <div>
              <div className="flex items-center gap-2">
                <p className="text-sm font-medium text-white">Bosch Smart Home Controller</p>
                {form.boschSmartHome.paired && (
                  <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                    Paired
                  </span>
                )}
              </div>
              <p className="font-mono text-xs text-slate-500">
                {form.boschSmartHome.controllerIp || 'Not configured — run Setup & Pair'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {testResults.bosch && (
              <span
                className={`inline-flex items-center gap-1 text-xs ${
                  testResults.bosch.ok ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {testResults.bosch.ok ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : (
                  <XCircle className="h-3.5 w-3.5" />
                )}
                {testResults.bosch.message}
              </span>
            )}
            <button
              type="button"
              onClick={() =>
                void runTest(
                  'bosch',
                  'boschSmartHome',
                  form.boschSmartHome as unknown as Record<string, unknown>
                )
              }
              className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-cyan-300 hover:bg-slate-700"
            >
              Test
            </button>
            <button
              type="button"
              onClick={() => setShowBoschDialog(true)}
              className="inline-flex items-center gap-1 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20"
            >
              <Settings2 className="h-3.5 w-3.5" /> Configure &amp; Pair
            </button>
          </div>
        </div>

        {/* FRITZ!Box & Zigbee2MQTT */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-white">FRITZ!Box Router</span>
              <input
                type="checkbox"
                checked={form.fritzBox.enabled}
                onChange={(e) => setForm({ ...form, fritzBox: { ...form.fritzBox, enabled: e.target.checked } })}
                className="accent-cyan-400"
              />
            </div>
            <input
              type="text"
              value={form.fritzBox.url}
              onChange={(e) => setForm({ ...form, fritzBox: { ...form.fritzBox, url: e.target.value } })}
              placeholder="http://fritz.box"
              className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-100"
            />
          </div>
          <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-white">Zigbee2MQTT UI</span>
              <input
                type="checkbox"
                checked={form.zigbee2mqtt.enabled}
                onChange={(e) => setForm({ ...form, zigbee2mqtt: { ...form.zigbee2mqtt, enabled: e.target.checked } })}
                className="accent-cyan-400"
              />
            </div>
            <input
              type="text"
              value={form.zigbee2mqtt.url}
              onChange={(e) => setForm({ ...form, zigbee2mqtt: { ...form.zigbee2mqtt, url: e.target.value } })}
              placeholder="http://192.168.178.25:8080"
              className="w-full rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-100"
            />
          </div>
        </div>

        {/* Optional Dashboard Room Overrides: Hide or Rename/Merge Rooms without modifying Home Assistant */}
        {allSmartHomeRooms.length > 0 && (() => {
          const hiddenRooms = form.dashboardPrefs?.hiddenDashboardRooms ?? [];
          const hiddenSet = new Set(hiddenRooms);
          const aliases = form.dashboardPrefs?.roomNameAliases ?? {};
          const toggleHideRoom = (roomName: string) => {
            const next = new Set(hiddenRooms);
            if (next.has(roomName)) next.delete(roomName);
            else next.add(roomName);
            setForm({
              ...form,
              dashboardPrefs: {
                ...form.dashboardPrefs,
                hiddenDashboardRooms: Array.from(next),
              },
            });
          };
          const updateAlias = (roomName: string, alias: string) => {
            const nextAliases = { ...aliases };
            if (alias.trim()) nextAliases[roomName] = alias;
            else delete nextAliases[roomName];
            setForm({
              ...form,
              dashboardPrefs: {
                ...form.dashboardPrefs,
                roomNameAliases: nextAliases,
              },
            });
          };
          return (
            <div className="space-y-3 border-t border-slate-800/80 pt-4">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  {lang === 'de'
                    ? 'Dashboard-Räume (Ausblenden & Zusammenlegen)'
                    : 'Dashboard Rooms (Hide & Rename / Merge)'}
                </h3>
                <p className="text-xs text-slate-400">
                  {lang === 'de'
                    ? 'Blende einzelne Gruppen aus oder gib zwei Räumen denselben Zielnamen, um sie im Dashboard zusammenzuführen.'
                    : 'Hide specific groups or assign the same display name to two rooms to merge them on the dashboard.'}
                </p>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {allSmartHomeRooms.map((rm) => {
                  const isHidden = hiddenSet.has(rm.room);
                  return (
                    <div
                      key={rm.room}
                      className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs ${
                        isHidden
                          ? 'border-slate-800/60 bg-slate-950/40 opacity-60'
                          : 'border-slate-800 bg-slate-950/70'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleHideRoom(rm.room)}
                        className={`shrink-0 rounded-lg border px-2 py-1 text-[10px] font-semibold transition ${
                          isHidden
                            ? 'border-slate-700 bg-slate-900 text-slate-400 hover:text-white'
                            : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                        }`}
                      >
                        {isHidden
                          ? lang === 'de'
                            ? 'Ausgeblendet'
                            : 'Hidden'
                          : lang === 'de'
                            ? 'Sichtbar'
                            : 'Visible'}
                      </button>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-slate-200">
                          {rm.room}{' '}
                          <span className="font-mono text-[10px] text-slate-500">({rm.count})</span>
                        </div>
                        <input
                          type="text"
                          value={aliases[rm.room] ?? ''}
                          onChange={(e) => updateAlias(rm.room, e.target.value)}
                          placeholder={
                            lang === 'de'
                              ? 'Optionaler Zielname zum Umbenennen/Zusammenlegen…'
                              : 'Optional target name to rename/merge…'
                          }
                          className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 placeholder-slate-500 focus:border-cyan-500/50 focus:outline-none"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })()}

        <SmartHomeRoomAdmin
          entities={smartHomeEntities}
          scenes={smartHomeScenes}
          aliases={form.dashboardPrefs?.roomNameAliases ?? {}}
          roomless={form.roomlessDeviceRooms ?? {}}
          lang={lang === 'de' ? 'de' : 'en'}
          onAliasesChange={(next) => setForm({ ...form, dashboardPrefs: { ...form.dashboardPrefs, roomNameAliases: next } })}
          onRoomlessChange={(next) => setForm({ ...form, roomlessDeviceRooms: next })}
        />
      </section>
      )}

      {/* ── Spotify & Bring! Integrations ────────────────────────────────────── */}
      {activeSettingsTab === 'media' && (
      <section className="np-card space-y-4 rounded-2xl p-4 sm:p-5">
        <div>
          <h2 className="text-base font-semibold text-white">Spotify &amp; Bring! Integrations</h2>
          <p className="text-xs text-slate-400">
            Optional Spotify API credentials for live search and Bring! account sync for Meals &amp; Shopping.
          </p>
        </div>

        {/* Spotify App Configuration (Central Client ID / Secret — User Tokens are isolated per profile) */}
        <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.spotify.enabled}
                onChange={(e) => setForm({ ...form, spotify: { ...form.spotify, enabled: e.target.checked } })}
                className="accent-cyan-400"
              />
              <span className="text-sm font-medium text-white">
                {lang === 'de' ? 'Spotify App-Konfiguration' : 'Spotify App Configuration'}
              </span>
            </div>
            <span className="text-[11px] text-slate-400">
              {lang === 'de'
                ? 'Zentrale App-Daten; jedes Familienmitglied gibt seine eigene Bibliothek unter „Mein Profil“ frei.'
                : 'Central app credentials; each family member authorizes their own library under “My Profile”.'}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <input
              type="text"
              value={form.spotify.clientId}
              onChange={(e) => setForm({ ...form, spotify: { ...form.spotify, clientId: e.target.value } })}
              placeholder="Spotify Client ID"
              className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100"
            />
            <input
              type="password"
              value={form.spotify.clientSecret}
              onChange={(e) => setForm({ ...form, spotify: { ...form.spotify, clientSecret: e.target.value } })}
              placeholder="Spotify Client Secret"
              className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 font-mono text-xs text-slate-100"
            />
          </div>
          {typeof window !== 'undefined' && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-[11px]">
              <div className="min-w-0 flex-1">
                <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  {lang === 'de'
                    ? 'Spotify Redirect-URI (im Spotify Developer Dashboard eintragen)'
                    : 'Spotify Redirect URI (add to Spotify Developer Dashboard)'}
                </div>
                <code className="block truncate font-mono text-xs text-cyan-300">
                  {`${window.location.origin}/api/spotify/callback`}
                </code>
              </div>
              <button
                type="button"
                onClick={() => {
                  const uri = `${window.location.origin}/api/spotify/callback`;
                  void navigator.clipboard?.writeText(uri);
                }}
                className="min-h-[44px] shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:border-cyan-500/50 hover:text-cyan-200"
              >
                {lang === 'de' ? 'Kopieren' : 'Copy'}
              </button>
            </div>
          )}
        </div>

        {/* Bring! Shopping List Integration */}
        <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.bring.enabled}
                onChange={(e) => setForm({ ...form, bring: { ...form.bring, enabled: e.target.checked } })}
                className="accent-emerald-400"
              />
              <span className="text-sm font-medium text-white">Bring! Shopping List</span>
              <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                Meals &amp; Shopping Sync
              </span>
            </div>
            <button
              type="button"
              disabled={loadingBring || (!bringConnected && !(form.bring.email && typedBringPassword))}
              onClick={handleBringAccountButton}
              className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
            >
              {loadingBring
                ? 'Loading…'
                : typedBringPassword
                  ? 'Sign in & load lists'
                  : 'Load Bring! Lists'}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <input
              type="email"
              value={form.bring.email}
              onChange={(e) => setForm({ ...form, bring: { ...form.bring, email: e.target.value } })}
              placeholder="Bring! Email"
              className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-100"
            />
            <input
              type="password"
              value={form.bring.password ?? ''}
              onChange={(e) => setForm({ ...form, bring: { ...form.bring, password: e.target.value } })}
              placeholder="Bring! Password"
              className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-100"
            />
            {bringLists.length > 0 ? (
              <select
                aria-label="Bring! list"
                value={bringLists.some((l) => l.listUuid === form.bring.listUuid) ? form.bring.listUuid : ''}
                disabled={loadingBring}
                onChange={(e) => handleSelectBringList(e.target.value)}
                className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-100"
              >
                {!bringLists.some((l) => l.listUuid === form.bring.listUuid) && (
                  <option value="" disabled>
                    {lang === 'de' ? 'Liste wählen…' : 'Choose a list…'}
                  </option>
                )}
                {bringLists.map((l) => (
                  <option key={l.listUuid} value={l.listUuid}>
                    {l.name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={form.bring.listName ?? ''}
                readOnly
                placeholder="Default Bring! List"
                className="rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2 text-xs text-slate-400"
              />
            )}
          </div>

          {bringMsg && (
            <p
              role={bringMsg.ok ? 'status' : 'alert'}
              className={`text-[11px] ${bringMsg.ok ? 'text-emerald-400' : 'text-rose-400'}`}
            >
              {bringMsg.text}
            </p>
          )}
        </div>
      </section>
      )}

      {/* ── 3. Calendars & WebUntis ───────────────────────────────────────────── */}
      {activeSettingsTab === 'calendars' && (
      <section className="np-card space-y-4 rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white">Calendars & WebUntis Schedules</h2>
            <p className="text-xs text-slate-400">
              Add Google Calendar iCal URLs, CalDAV feeds, or WebUntis school accounts.
              WebUntis sources open a dedicated setup dialog with field-level guidance.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => addCalendar('google_ics')}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5" /> Google ICS
            </button>
            <button
              type="button"
              onClick={() => addCalendar('webuntis')}
              className="inline-flex items-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-300 hover:bg-amber-500/20"
            >
              <Plus className="h-3.5 w-3.5" /> WebUntis
            </button>
            <button
              type="button"
              onClick={() => addCalendar('caldav')}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5" /> CalDAV
            </button>
          </div>
        </div>

        {form.calendars.length === 0 ? (
          <p className="text-xs text-slate-500">No external calendar feeds added yet.</p>
        ) : (
          <div className="space-y-3">
            {form.calendars.map((cal) => (
              <div
                key={cal.id}
                className={`space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4 transition ${
                  cal.enabled ? '' : 'opacity-60'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={cal.enabled}
                      onChange={(e) => updateCalendar(cal.id, { enabled: e.target.checked })}
                      className="accent-cyan-400"
                    />
                    <span
                      className="rounded px-2 py-0.5 text-[10px] font-semibold uppercase"
                      style={{ backgroundColor: `${cal.color}22`, color: cal.color }}
                    >
                      {cal.type}
                    </span>
                    <span className="text-sm font-medium text-white">{cal.name || '(unnamed)'}</span>
                    {!cal.enabled && (
                      <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-400">
                        {lang === 'de' ? 'Deaktiviert (ausgeblendet)' : 'Disabled (hidden)'}
                      </span>
                    )}
                    {cal.error && (
                      <span className="rounded bg-rose-900/30 px-2 py-0.5 text-[10px] text-rose-300" title={cal.error}>
                        Error
                      </span>
                    )}
                    {cal.lastSynced && !cal.error && (
                      <span className="text-[10px] text-slate-500">
                        {cal.eventCount ?? 0} events · synced {new Date(cal.lastSynced).toLocaleTimeString()}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {testResults[cal.id] && (
                      <span className={`text-xs ${testResults[cal.id].ok ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {testResults[cal.id].message}
                      </span>
                    )}
                    {cal.type !== 'webuntis' && (
                      <button
                        type="button"
                        onClick={() => void runTest(cal.id, 'calendar', cal as unknown as Record<string, unknown>)}
                        className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-cyan-300 hover:bg-slate-700"
                      >
                        Test
                      </button>
                    )}
                    {cal.type === 'webuntis' ? (
                      <button
                        type="button"
                        onClick={() => setEditingWebUntisId(cal.id)}
                        className="inline-flex items-center gap-1 rounded-xl border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300 hover:bg-amber-500/20"
                      >
                        <Settings2 className="h-3 w-3" /> Configure
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setEditingIcsCalId(cal.id)}
                        className="inline-flex items-center gap-1 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-medium text-cyan-300 hover:bg-cyan-500/20"
                      >
                        <Settings2 className="h-3 w-3" /> Configure
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => removeCalendar(cal.id)}
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Inline summary / URL field */}
                {cal.type === 'webuntis' ? (
                  <div className="grid grid-cols-2 gap-2 text-xs text-slate-400 md:grid-cols-4">
                    <div><span className="text-slate-500">Server:</span> <span className="font-mono text-slate-300">{cal.url || '—'}</span></div>
                    <div><span className="text-slate-500">School ID:</span> <span className="font-mono text-slate-300">{cal.school || 'auto'}</span></div>
                    <div><span className="text-slate-500">User:</span> <span className="text-slate-300">{cal.username || '—'}</span></div>
                    <div><span className="text-slate-500">Password:</span> <span className="text-slate-300">{cal.password ? '••••••' : '—'}</span></div>
                  </div>
                ) : cal.type === 'google_oauth' ? (
                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400">
                    <div><span className="text-slate-500">Google Calendar ID:</span> <span className="font-mono text-slate-300">{cal.googleCalendarId || 'primary'}</span></div>
                    <div><span className="text-slate-500">Auth:</span> <span className="text-emerald-300">{cal.refreshToken ? 'OAuth Refresh Token' : cal.accessToken ? 'OAuth Access Token' : 'Missing token'}</span></div>
                  </div>
                ) : (
                  <input
                    type="text"
                    value={cal.url ?? ''}
                    onChange={(e) => updateCalendar(cal.id, { url: e.target.value })}
                    placeholder="https://calendar.google.com/calendar/ical/.../basic.ics"
                    className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100"
                  />
                )}
              </div>
            ))}
          </div>
        )}
      </section>
      )}

      {/* ── 3a. Design, Navigation & Farbmodus (exakt 3×2×3) ───────────────── */}
      {activeSettingsTab === 'design' && (
      <section className="np-card space-y-5 rounded-2xl p-4 sm:p-5" data-testid="design-settings-section">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
              <Palette className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">
                {lang === 'de'
                  ? 'Standard-Design für neue Geräte'
                  : 'Default Design for New Devices'}
              </h2>
              <p className="text-xs text-slate-400">
                {lang === 'de'
                  ? 'Globaler Initial-/Fallback-Standard. Jedes Gerät kann seine eigene Ansicht jederzeit lokal über das Menü umschalten.'
                  : 'Global initial/fallback default. Each device can switch its own view locally at any time.'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-xl border border-slate-800 bg-slate-950 p-0.5 text-xs font-bold">
              <button
                type="button"
                onClick={() => void setLang('de')}
                className={`min-h-[44px] rounded-lg px-3 py-1 transition ${
                  lang === 'de' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                }`}
              >
                DE
              </button>
              <button
                type="button"
                onClick={() => void setLang('en')}
                className={`min-h-[44px] rounded-lg px-3 py-1 transition ${
                  lang === 'en' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                }`}
              >
                EN
              </button>
            </div>
            {((form.dashboardPrefs?.designPreset ?? 'card_board') !== 'card_board' ||
              (form.dashboardPrefs?.colorMode ?? 'light') !== 'light' ||
              (form.dashboardPrefs?.navLayout ?? 'left') !== 'left') && (
              <button
                type="button"
                data-testid="design-reset-default"
                onClick={() => {
                  setForm({
                    ...form,
                    dashboardPrefs: {
                      ...form.dashboardPrefs,
                      designPreset: 'card_board',
                      colorMode: 'light',
                      navLayout: 'left',
                    },
                  });
                  void onUpdateAppearance?.({
                    designPreset: 'card_board',
                    colorMode: 'light',
                    navLayout: 'left',
                  });
                }}
                className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/40 hover:text-cyan-300"
              >
                {lang === 'de' ? 'Standard wiederherstellen' : 'Reset to Default'}
              </button>
            )}
          </div>
        </div>

        {/* 1. Design (3 Designs) */}
        <div className="space-y-2.5" data-testid="design-picker">
          <div className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
            {lang === 'de' ? '1. Design' : '1. Design'}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {(
              [
                {
                  id: 'card_board' as DesignPreset,
                  title: 'Card Board',
                  badge: lang === 'de' ? 'Standard' : 'Default',
                  desc:
                    lang === 'de'
                      ? 'Ruhiges Karteikarten-Board im Papier-/Schiefer-Look für Wanddisplay, iPad & iPhone.'
                      : 'Calm paper/slate card board optimized for wall display, iPad & iPhone.',
                  swatches: ['#d8dadf', '#eef0f4', '#222733', '#c75320'],
                },
                {
                  id: 'swiss_grid' as DesignPreset,
                  title: 'Swiss Grid',
                  desc:
                    lang === 'de'
                      ? 'Präzises technisches Raster mit scharfen 2-px-Kanten, 1-px-Linien & Gold-Akzent.'
                      : 'Precise technical grid with sharp 2px geometry, hairlines & gold accents.',
                  swatches: ['#09090b', '#111113', '#f59e0b', '#f4f4f5'],
                },
                {
                  id: 'classic' as DesignPreset,
                  title: lang === 'de' ? 'OneHome Klassisch' : 'OneHome Classic',
                  desc:
                    lang === 'de'
                      ? 'Desktop-orientiertes klassisches Layout mit weichen Karten & kompakter Kopfzeile.'
                      : 'Desktop-oriented classic layout with soft rounded cards & compact header.',
                  swatches: ['#0f141e', '#171e2c', '#38bdf8', '#f4f6f9'],
                },
              ] as Array<{
                id: DesignPreset;
                title: string;
                badge?: string;
                desc: string;
                swatches: string[];
              }>
            ).map((preset) => {
              const currentPreset: DesignPreset = form.dashboardPrefs?.designPreset ?? 'card_board';
              const active = currentPreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={active}
                  data-testid={`design-option-${preset.id}`}
                  onClick={() => {
                    setForm({
                      ...form,
                      dashboardPrefs: {
                        ...form.dashboardPrefs,
                        designPreset: preset.id,
                      },
                    });
                    void onUpdateAppearance?.({ designPreset: preset.id });
                  }}
                  className={`flex min-h-[44px] flex-col justify-between rounded-2xl border p-3.5 text-left transition ${
                    active
                      ? 'border-cyan-500/70 bg-cyan-500/10 ring-1 ring-cyan-500/35'
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white">{preset.title}</span>
                      {preset.badge && (
                        <span className="rounded-md bg-cyan-500/15 px-1.5 py-0.5 text-[9px] font-bold text-cyan-300 uppercase">
                          {preset.badge}
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">{preset.desc}</p>
                  </div>
                  <div className="mt-3 flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      {preset.swatches.map((hex, i) => (
                        <span
                          key={i}
                          className="h-4 w-4 rounded-full border border-slate-600/60"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </div>
                    <span
                      className={`h-3.5 w-3.5 rounded-full border-2 ${
                        active ? 'border-cyan-400 bg-cyan-400' : 'border-slate-600'
                      }`}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* 2. Navigations-Position (2 Positionen: Seite | Oben) */}
        <div className="space-y-2.5" data-testid="nav-position-picker">
          <div className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
            {lang === 'de' ? '2. Navigations-Position' : '2. Navigation Position'}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {(
              [
                {
                  id: 'left' as NavLayout,
                  icon: LayoutPanelLeft,
                  title: lang === 'de' ? 'Seite' : 'Side',
                  desc:
                    lang === 'de'
                      ? 'Vertikale Seitenleiste / Karteikarten-Rail links (Standard).'
                      : 'Vertical sidebar / left card rail (default).',
                },
                {
                  id: 'top' as NavLayout,
                  icon: LayoutPanelTop,
                  title: lang === 'de' ? 'Oben' : 'Top',
                  desc:
                    lang === 'de'
                      ? 'Horizontale Navigationsleiste oben — volle Breite für Inhalte.'
                      : 'Horizontal top navigation bar — full width for content.',
                },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = (form.dashboardPrefs?.navLayout ?? 'left') === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  data-testid={`nav-option-${opt.id}`}
                  onClick={() => {
                    setForm({
                      ...form,
                      dashboardPrefs: { ...form.dashboardPrefs, navLayout: opt.id },
                    });
                    void onUpdateAppearance?.({ navLayout: opt.id });
                  }}
                  className={`flex min-h-[44px] items-start gap-3 rounded-2xl border p-3.5 text-left transition ${
                    active
                      ? 'border-cyan-500/70 bg-cyan-500/10 ring-1 ring-cyan-500/35'
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                  }`}
                >
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                      active ? 'bg-cyan-500/20 text-cyan-300' : 'bg-slate-900 text-slate-400'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white">{opt.title}</span>
                      <span
                        className={`h-3.5 w-3.5 shrink-0 rounded-full border-2 ${
                          active ? 'border-cyan-400 bg-cyan-400' : 'border-slate-600'
                        }`}
                      />
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{opt.desc}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* 3. Farbmodus (3 Modi: Hell | Dunkel | Auto) */}
        <div className="space-y-2.5" data-testid="color-mode-picker">
          <div className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
            {lang === 'de' ? '3. Farbmodus' : '3. Color Mode'}
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {(
              [
                {
                  id: 'light' as ColorMode,
                  icon: Sun,
                  title: lang === 'de' ? 'Hell' : 'Light',
                  desc:
                    lang === 'de'
                      ? 'Helle, tageslichttaugliche Oberflächen mit klarem Kontrast.'
                      : 'Bright daylight-friendly surfaces with calibrated contrast.',
                },
                {
                  id: 'dark' as ColorMode,
                  icon: Moon,
                  title: lang === 'de' ? 'Dunkel' : 'Dark',
                  desc:
                    lang === 'de'
                      ? 'Augenschonender Dunkelmodus für Abend & Wanddisplay.'
                      : 'Eye-friendly dark mode for evening & wall display.',
                },
                {
                  id: 'system' as ColorMode,
                  icon: Monitor,
                  title: 'Auto',
                  desc:
                    lang === 'de'
                      ? 'Folgt automatisch den Hell-/Dunkel-Einstellungen deines Geräts.'
                      : 'Automatically follows your device light/dark preference.',
                },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const currentMode: ColorMode = form.dashboardPrefs?.colorMode ?? 'light';
              const active = currentMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  data-testid={`colormode-option-${opt.id}`}
                  onClick={() => {
                    setForm({
                      ...form,
                      dashboardPrefs: {
                        ...form.dashboardPrefs,
                        colorMode: opt.id,
                      },
                    });
                    void onUpdateAppearance?.({ colorMode: opt.id });
                  }}
                  className={`flex min-h-[44px] items-start gap-3 rounded-2xl border p-3.5 text-left transition ${
                    active
                      ? 'border-cyan-500/70 bg-cyan-500/10 ring-1 ring-cyan-500/35'
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                  }`}
                >
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                      active ? 'bg-cyan-500/20 text-cyan-300' : 'bg-slate-900 text-slate-400'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white">{opt.title}</span>
                      <span
                        className={`h-3.5 w-3.5 shrink-0 rounded-full border-2 ${
                          active ? 'border-cyan-400 bg-cyan-400' : 'border-slate-600'
                        }`}
                      />
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{opt.desc}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>
      )}

      {/* ── 3a-screensaver. Bildschirmschoner-Kioskmodus (Inaktivitätszeit x) ── */}
      {activeSettingsTab === 'design' && (
        <section className="np-card space-y-4 rounded-2xl p-5" data-testid="screensaver-settings">
          <div>
            <h2 className="text-base font-semibold text-white">
              {lang === 'de' ? 'Bildschirmschoner-Kioskmodus' : 'Screensaver Kiosk Mode'}
            </h2>
            <p className="text-xs text-slate-400">
              {lang === 'de'
                ? 'Aktiviert sich automatisch nach der eingestellten Inaktivitätszeit mit Hintergrundbild, Terminen, Uhrzeit & Wetter. Tippen beendet ohne Passwort und öffnet direkt den Profilwechsel.'
                : 'Activates automatically after the configured idle timeout with wallpaper, upcoming events, clock & weather. Tap anywhere to exit without password and open the profile switcher.'}
            </p>
          </div>

          <div className="space-y-2">
            <label
              htmlFor="kiosk-idle-minutes"
              className="block text-[11px] font-semibold tracking-wider text-slate-400 uppercase"
            >
              {lang === 'de' ? 'Inaktivitätszeit bis Bildschirmschoner (Minuten)' : 'Idle timeout before screensaver (minutes)'}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {[0, 1, 3, 5, 10, 15, 30].map((mins) => {
                const current = form.dashboardPrefs?.kioskIdleMinutes ?? 5;
                const active = current === mins;
                return (
                  <button
                    key={mins}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setForm({
                        ...form,
                        dashboardPrefs: { ...form.dashboardPrefs, kioskIdleMinutes: mins },
                      })
                    }
                    className={`min-h-[44px] rounded-xl border px-3 text-xs font-semibold transition ${
                      active
                        ? 'border-cyan-500/70 bg-cyan-500/15 text-cyan-200'
                        : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    {mins === 0 ? (lang === 'de' ? 'Aus' : 'Off') : `${mins} min`}
                  </button>
                );
              })}
              <input
                id="kiosk-idle-minutes"
                type="number"
                min={0}
                max={240}
                value={form.dashboardPrefs?.kioskIdleMinutes ?? 5}
                onChange={(e) => {
                  const val = Math.max(0, Math.min(240, Number(e.target.value) || 0));
                  setForm({
                    ...form,
                    dashboardPrefs: { ...form.dashboardPrefs, kioskIdleMinutes: val },
                  });
                }}
                className="min-h-[44px] w-24 rounded-xl border border-slate-800 bg-slate-950 px-3 text-xs text-white focus:border-cyan-500/60 focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-2 border-t border-slate-800/80 pt-3">
            <div className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              {lang === 'de' ? 'Anzeigemodus für Hintergründe' : 'Background display mode'}
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="group" aria-label={lang === 'de' ? 'Anzeigemodus' : 'Display mode'}>
              {(
                [
                  {
                    id: 'custom' as KioskMediaDisplayMode,
                    labelDe: 'Eigene Bilder',
                    labelEn: 'Custom images',
                    descDe: 'Nur aktive („Rahmen an“) Uploads',
                    descEn: 'Only active (Frame on) uploads',
                  },
                  {
                    id: 'default' as KioskMediaDisplayMode,
                    labelDe: 'Standard-Motive',
                    labelEn: 'Default motifs',
                    descDe: 'Ruhige integrierte Farbverläufe',
                    descEn: 'Calm built-in ambient gradients',
                  },
                  {
                    id: 'mixed' as KioskMediaDisplayMode,
                    labelDe: 'Gemischt',
                    labelEn: 'Mixed',
                    descDe: 'Eigene Bilder & Standard-Motive',
                    descEn: 'Custom images & default motifs',
                  },
                ] as const
              ).map((opt) => {
                const active = normalizeKioskDisplayMode(form.dashboardPrefs?.kioskDisplayMode) === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    data-testid={`kiosk-display-mode-${opt.id}`}
                    onClick={() =>
                      setForm({
                        ...form,
                        dashboardPrefs: { ...form.dashboardPrefs, kioskDisplayMode: opt.id },
                      })
                    }
                    className={`flex min-h-[44px] flex-col items-start rounded-xl border px-3 py-2 text-left transition ${
                      active
                        ? 'border-cyan-500/70 bg-cyan-500/15 text-cyan-200'
                        : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <span className="text-xs font-semibold">{lang === 'de' ? opt.labelDe : opt.labelEn}</span>
                    <span className="text-[10px] opacity-80">{lang === 'de' ? opt.descDe : opt.descEn}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <label
              htmlFor="kiosk-rotation-sec"
              className="block text-[11px] font-semibold tracking-wider text-slate-400 uppercase"
            >
              {lang === 'de' ? 'Wechselintervall (Sekunden)' : 'Rotation interval (seconds)'}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              {[10, 20, 30, 60, 120, 300].map((secs) => {
                const current = form.dashboardPrefs?.kioskRotationIntervalSec ?? DEFAULT_KIOSK_ROTATION_SEC;
                const active = current === secs;
                return (
                  <button
                    key={secs}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      setForm({
                        ...form,
                        dashboardPrefs: { ...form.dashboardPrefs, kioskRotationIntervalSec: secs },
                      })
                    }
                    className={`min-h-[44px] rounded-xl border px-3 text-xs font-semibold transition ${
                      active
                        ? 'border-cyan-500/70 bg-cyan-500/15 text-cyan-200'
                        : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    {secs >= 60 ? `${secs / 60} min` : `${secs} s`}
                  </button>
                );
              })}
              <input
                id="kiosk-rotation-sec"
                type="number"
                min={5}
                max={3600}
                value={form.dashboardPrefs?.kioskRotationIntervalSec ?? DEFAULT_KIOSK_ROTATION_SEC}
                onChange={(e) => {
                  const val = Math.max(5, Math.min(3600, Number(e.target.value) || DEFAULT_KIOSK_ROTATION_SEC));
                  setForm({
                    ...form,
                    dashboardPrefs: { ...form.dashboardPrefs, kioskRotationIntervalSec: val },
                  });
                }}
                className="min-h-[44px] w-24 rounded-xl border border-slate-800 bg-slate-950 px-3 text-xs text-white focus:border-cyan-500/60 focus:outline-none"
              />
            </div>
          </div>

          <KioskMediaManager />

          <div className="space-y-1.5 border-t border-slate-800/80 pt-3">
            <label
              htmlFor="kiosk-bg-url"
              className="block text-[11px] font-semibold tracking-wider text-slate-400 uppercase"
            >
              {lang === 'de' ? 'Fallback-Hintergrundbild-URL (optional)' : 'Fallback background image URL (optional)'}
            </label>
            <input
              id="kiosk-bg-url"
              type="text"
              value={form.dashboardPrefs?.kioskBackgroundUrl ?? ''}
              onChange={(e) =>
                setForm({
                  ...form,
                  dashboardPrefs: { ...form.dashboardPrefs, kioskBackgroundUrl: e.target.value },
                })
              }
              placeholder={
                lang === 'de'
                  ? 'Leer lassen für hochgeladene Bilder, Profil-Hintergrund oder Standard-Motive'
                  : 'Leave empty to use uploaded images, active profile wallpaper or default motifs'
              }
              className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-xs text-white placeholder-slate-500 focus:border-cyan-500/60 focus:outline-none"
            />
          </div>
        </section>
      )}

      {/* ── 3a-sleep. Zeitgesteuerter Ruhemodus (Screen off / Nachtmodus) ────── */}
      {activeSettingsTab === 'design' && (() => {
        const sleep = normalizeKioskSleepSchedule(form.dashboardPrefs?.kioskSleepSchedule ?? DEFAULT_KIOSK_SLEEP_SCHEDULE);
        const patchSleep = (patch: Partial<KioskSleepSchedule>) =>
          setForm({
            ...form,
            dashboardPrefs: {
              ...form.dashboardPrefs,
              kioskSleepSchedule: normalizeKioskSleepSchedule({ ...sleep, ...patch }),
            },
          });

        return (
          <section className="np-card space-y-4 rounded-2xl p-5" data-testid="sleep-mode-settings">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white">
                  {lang === 'de' ? 'Ruhemodus (Nachtmodus / Screen off)' : 'Sleep Mode (Night Mode / Screen off)'}
                </h2>
                <p className="text-xs text-slate-400">
                  {lang === 'de'
                    ? 'Schaltet den Bildschirm im gewählten Zeitfenster tiefschwarz und pausiert Polling & Animationen. Tippen oder eine Taste weckt sofort auf.'
                    : 'Switches the display to pure black during the configured window and pauses polling & animations. Tap or press any key to wake immediately.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onEnterSleepMode && (
                  <button
                    type="button"
                    data-testid="sleep-mode-activate-now"
                    onClick={onEnterSleepMode}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 text-xs font-semibold text-slate-200 transition hover:border-cyan-500/50 hover:text-white"
                  >
                    <Moon className="h-4 w-4 text-cyan-400" aria-hidden="true" />
                    <span>{lang === 'de' ? 'Jetzt aktivieren' : 'Activate now'}</span>
                  </button>
                )}
                <button
                  type="button"
                  role="switch"
                  aria-checked={sleep.enabled}
                  data-testid="sleep-mode-toggle"
                  onClick={() => patchSleep({ enabled: !sleep.enabled })}
                  className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3.5 text-xs font-semibold transition ${
                    sleep.enabled
                      ? 'border-emerald-500/55 bg-emerald-500/15 text-emerald-200'
                      : 'border-slate-700 bg-slate-900 text-slate-300'
                  }`}
                >
                  <span>{sleep.enabled ? (lang === 'de' ? 'Zeitplan aktiv' : 'Schedule active') : (lang === 'de' ? 'Aus' : 'Off')}</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor="sleep-start-time" className="block text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  {sleep.weekendSeparate
                    ? lang === 'de'
                      ? 'Startzeit (Mo–Fr)'
                      : 'Start time (Mon–Fri)'
                    : lang === 'de'
                      ? 'Startzeit (täglich)'
                      : 'Start time (daily)'}
                </label>
                <input
                  id="sleep-start-time"
                  type="time"
                  value={sleep.startTime}
                  onChange={(e) => patchSleep({ startTime: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-xs text-white focus:border-cyan-500/60 focus:outline-none"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="sleep-end-time" className="block text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  {sleep.weekendSeparate
                    ? lang === 'de'
                      ? 'Endzeit (Mo–Fr)'
                      : 'End time (Mon–Fri)'
                    : lang === 'de'
                      ? 'Endzeit (täglich)'
                      : 'End time (daily)'}
                </label>
                <input
                  id="sleep-end-time"
                  type="time"
                  value={sleep.endTime}
                  onChange={(e) => patchSleep({ endTime: e.target.value })}
                  className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-xs text-white focus:border-cyan-500/60 focus:outline-none"
                />
              </div>
            </div>

            <div className="space-y-3 border-t border-slate-800/80 pt-3">
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(sleep.weekendSeparate)}
                data-testid="sleep-weekend-toggle"
                onClick={() => patchSleep({ weekendSeparate: !sleep.weekendSeparate })}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3 text-xs font-medium transition ${
                  sleep.weekendSeparate
                    ? 'border-cyan-500/55 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                }`}
              >
                <span>
                  {lang === 'de'
                    ? 'Wochenende (Sa/So) separat regeln'
                    : 'Separate weekend schedule (Sat/Sun)'}
                </span>
              </button>

              {sleep.weekendSeparate && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <label htmlFor="sleep-weekend-start" className="block text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                      {lang === 'de' ? 'Startzeit (Sa–So)' : 'Start time (Sat–Sun)'}
                    </label>
                    <input
                      id="sleep-weekend-start"
                      type="time"
                      value={sleep.weekendStartTime ?? '23:30'}
                      onChange={(e) => patchSleep({ weekendStartTime: e.target.value })}
                      className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-xs text-white focus:border-cyan-500/60 focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="sleep-weekend-end" className="block text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                      {lang === 'de' ? 'Endzeit (Sa–So)' : 'End time (Sat–Sun)'}
                    </label>
                    <input
                      id="sleep-weekend-end"
                      type="time"
                      value={sleep.weekendEndTime ?? '08:00'}
                      onChange={(e) => patchSleep({ weekendEndTime: e.target.value })}
                      className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-slate-950 px-3 text-xs text-white focus:border-cyan-500/60 focus:outline-none"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2 border-t border-slate-800/80 pt-3">
              <label htmlFor="sleep-wake-grace" className="block text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                {lang === 'de' ? 'Schonzeit nach Aufwecken (Minuten)' : 'Wake grace period (minutes)'}
              </label>
              <div className="flex flex-wrap items-center gap-2">
                {[1, 2, 5, 10, 15].map((mins) => {
                  const active = (sleep.wakeGraceMinutes ?? 5) === mins;
                  return (
                    <button
                      key={mins}
                      type="button"
                      aria-pressed={active}
                      onClick={() => patchSleep({ wakeGraceMinutes: mins })}
                      className={`min-h-[44px] rounded-xl border px-3 text-xs font-semibold transition ${
                        active
                          ? 'border-cyan-500/70 bg-cyan-500/15 text-cyan-200'
                          : 'border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      {mins} min
                    </button>
                  );
                })}
                <input
                  id="sleep-wake-grace"
                  type="number"
                  min={1}
                  max={120}
                  value={sleep.wakeGraceMinutes ?? 5}
                  onChange={(e) => patchSleep({ wakeGraceMinutes: Number(e.target.value) || 5 })}
                  className="min-h-[44px] w-24 rounded-xl border border-slate-800 bg-slate-950 px-3 text-xs text-white focus:border-cyan-500/60 focus:outline-none"
                />
              </div>
            </div>
          </section>
        );
      })()}

      {/* ── 3a-kiosk. Kiosk Mode Widgets & Visible Rooms ────────────────────── */}
      {activeSettingsTab === 'design' && (() => {
        const kLayout = normalizeKioskLayout(form.dashboardPrefs?.kioskLayout);
        const hiddenRooms = form.dashboardPrefs?.kioskHiddenRooms ?? [];
        const hiddenRoomSet = new Set(hiddenRooms);
        const updateKiosk = (next: KioskModuleConfig[]) =>
          setForm({ ...form, dashboardPrefs: { ...form.dashboardPrefs, kioskLayout: next } });
        const moveKiosk = (idx: number, dir: -1 | 1) => {
          const target = idx + dir;
          if (target < 0 || target >= kLayout.length) return;
          const copy = [...kLayout];
          [copy[idx], copy[target]] = [copy[target], copy[idx]];
          updateKiosk(copy);
        };
        const toggleRoom = (roomName: string) => {
          const set = new Set(hiddenRooms);
          if (set.has(roomName)) set.delete(roomName);
          else set.add(roomName);
          setForm({
            ...form,
            dashboardPrefs: { ...form.dashboardPrefs, kioskHiddenRooms: Array.from(set) },
          });
        };

        return (
          <section className="np-card space-y-4 rounded-2xl p-5">
            <div>
              <h2 className="text-base font-semibold text-white">
                {lang === 'de' ? 'Kiosk-Modus: Widgets & sichtbare Räume' : 'Kiosk Mode: Widgets & Visible Rooms'}
              </h2>
              <p className="text-xs text-slate-400">
                {lang === 'de'
                  ? 'Lege fest, welche dedizierten Kiosk-Widgets (Raum-Lichter, Szenen, Heizung, Kalender, Stundenplan, Essensplan, ÖPNV, Mini-Player) und welche Licht-Räume im Kiosk erscheinen.'
                  : 'Choose which dedicated Kiosk widgets (Room Lighting, Scenes, Heating, Calendar, Timetable, Meals, Transit, Mini-Player) and rooms appear in Kiosk mode.'}
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {kLayout.map((mod, idx) => (
                <div
                  key={mod.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
                >
                  <label className="flex min-w-0 items-center gap-2 text-slate-200">
                    <input
                      type="checkbox"
                      checked={mod.visible}
                      onChange={(e) =>
                        updateKiosk(
                          kLayout.map((m) => (m.id === mod.id ? { ...m, visible: e.target.checked } : m))
                        )
                      }
                      className="h-4 w-4 accent-cyan-500"
                    />
                    <span className="truncate font-medium">{getKioskModuleLabel(mod.id, lang)}</span>
                  </label>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        updateKiosk(
                          kLayout.map((m) =>
                            m.id === mod.id ? { ...m, colSpan: m.colSpan === 2 ? 1 : 2 } : m
                          )
                        )
                      }
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-slate-300"
                    >
                      {mod.colSpan === 2 ? '2 Sp.' : '1 Sp.'}
                    </button>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveKiosk(idx, -1)}
                      className="rounded-lg border border-slate-700 bg-slate-900 p-1 text-slate-300 disabled:opacity-30"
                    >
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === kLayout.length - 1}
                      onClick={() => moveKiosk(idx, 1)}
                      className="rounded-lg border border-slate-700 bg-slate-900 p-1 text-slate-300 disabled:opacity-30"
                    >
                      <ArrowDown className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {smartHomeRooms.length > 0 && (
              <div className="space-y-2 border-t border-slate-800/80 pt-3">
                <div className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  {lang === 'de'
                    ? 'Sichtbare Beleuchtungs-Räume im Kiosk (Raum-Kacheln statt Einzellampen)'
                    : 'Visible Lighting Rooms in Kiosk (Room Tiles instead of single lamps)'}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {smartHomeRooms.map((rm) => {
                    const visible = !hiddenRoomSet.has(rm.room);
                    return (
                      <button
                        key={rm.room}
                        type="button"
                        onClick={() => toggleRoom(rm.room)}
                        className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                          visible
                            ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                            : 'border-slate-800 bg-slate-950 text-slate-500 line-through'
                        }`}
                      >
                        {rm.room} ({rm.count})
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        );
      })()}

      {/* ── 3b. Media Player & Background Playback ─────────────────────────── */}
      {activeSettingsTab === 'media' && (
      <section className="np-card space-y-4 rounded-2xl p-4 sm:p-5">
        <div>
          <h2 className="text-base font-semibold text-white">
            {lang === 'de' ? 'Mediaplayer & Hintergrundwiedergabe' : 'Media Player & Background Playback'}
          </h2>
          <p className="text-xs text-slate-400">
            {lang === 'de'
              ? 'Lege fest, wie sich Radio, Spotify und YouTube verhalten, wenn du die Mediaplayer-Ansicht verlässt.'
              : 'Choose how Radio, Spotify, and YouTube behave when you navigate away from the Media Player view.'}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {(
            [
              {
                id: 'mini_player' as MediaBackgroundMode,
                title: lang === 'de' ? 'Hintergrund + Mini-Player' : 'Background + Mini-Player',
                desc:
                  lang === 'de'
                    ? 'Musik läuft beim Ansichts-Wechsel weiter und ein kompakter Mini-Player bleibt sichtbar.'
                    : 'Playback continues across views with a floating Mini-Player bar (hidden on the full Media view).',
              },
              {
                id: 'background_only' as MediaBackgroundMode,
                title: lang === 'de' ? 'Nur im Hintergrund weiterlaufen' : 'Background Only (No Mini-Player)',
                desc:
                  lang === 'de'
                    ? 'Audio & Embeds laufen unsichtbar im Hintergrund weiter — ohne sichtbaren Mini-Player.'
                    : 'Audio and embeds continue seamlessly in the background without showing a Mini-Player.',
              },
              {
                id: 'stop_on_leave' as MediaBackgroundMode,
                title: lang === 'de' ? 'Beim Tab-/View-Wechsel stoppen' : 'Stop on View Switch',
                desc:
                  lang === 'de'
                    ? 'Stoppt Radio und laufende Embeds sofort, sobald du zu einer anderen Ansicht wechselst.'
                    : 'Immediately stops radio and embedded playback when leaving the Media Player view.',
              },
            ] as const
          ).map((opt) => {
            const currentMode: MediaBackgroundMode = form.dashboardPrefs?.mediaBackgroundMode ?? 'mini_player';
            const active = currentMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() =>
                  setForm({
                    ...form,
                    dashboardPrefs: {
                      ...form.dashboardPrefs,
                      mediaBackgroundMode: opt.id,
                    },
                  })
                }
                className={`flex flex-col items-start rounded-2xl border p-4 text-left transition ${
                  active
                    ? 'border-cyan-500/60 bg-cyan-500/10 ring-1 ring-cyan-500/30'
                    : 'border-slate-800 bg-slate-950/60 hover:border-slate-700'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-white">{opt.title}</span>
                  <span
                    className={`h-3.5 w-3.5 rounded-full border-2 ${
                      active ? 'border-cyan-400 bg-cyan-400' : 'border-slate-600'
                    }`}
                  />
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">{opt.desc}</p>
              </button>
            );
          })}
        </div>
      </section>
      )}

      {/* ── 3c. Transit & Traffic Social Channels (X / Instagram + ÖPNV Filter) */}
      {activeSettingsTab === 'transit' && (() => {
        const ts = form.transitSocial ?? {
          enabled: true,
          channels: [],
          filter: {
            minRelevanceScore: 25,
            includeKeywords: [],
            excludeKeywords: ['gewinnspiel', 'verlosung', 'giveaway', 'stellenangebot', 'karriere', 'werbung'],
            maxAgeHours: 72,
          },
          xBearerToken: '',
          instagramAccessToken: '',
          nitterInstanceUrl: '',
        };
        const patchTransit = (patch: Partial<typeof ts>) =>
          setForm({ ...form, transitSocial: { ...ts, ...patch } });
        const patchFilter = (patch: Partial<typeof ts.filter>) =>
          patchTransit({ filter: { ...ts.filter, ...patch } });
        const addChannel = (item: {
          platform: 'bluesky' | 'mastodon' | 'x' | 'instagram';
          handle: string;
          label: string;
          operator?: string;
          region?: string;
        }) => {
          const cleanHandle = item.handle.replace(/^@/, '').trim();
          if (
            ts.channels.some(
              (c) => c.platform === item.platform && c.handle.toLowerCase() === cleanHandle.toLowerCase()
            )
          ) {
            return;
          }
          const created: TransitSocialChannel = {
            id: `tr-${item.platform}-${cleanHandle.toLowerCase()}-${Date.now().toString(36)}`,
            platform: item.platform,
            handle: cleanHandle,
            label: item.label,
            operator: item.operator,
            region: item.region,
            enabled: true,
          };
          patchTransit({ channels: [...ts.channels, created] });
        };

        return (
          <section className="np-card space-y-5 rounded-2xl p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
                  <TrainFront className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-white">
                    {lang === 'de'
                      ? 'ÖPNV- & Verkehrskanäle (BVG/VBB, Bluesky, Mastodon, X & Instagram)'
                      : 'Public Transit Channels (BVG/VBB, Bluesky, Mastodon, X & Instagram)'}
                  </h2>
                  <p className="text-xs text-slate-400">
                    {lang === 'de'
                      ? 'BVG/VBB Live-API, Bluesky und Mastodon funktionieren sofort ohne API-Key. X & Instagram erfordern wegen Plattform-Sperren einen eigenen API-Token oder eine RSS-Bridge.'
                      : 'BVG/VBB Live API, Bluesky & Mastodon work immediately without API keys. X & Instagram require an API token or RSS-Bridge due to platform login/rate limits.'}
                  </p>
                </div>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={ts.enabled}
                  onChange={(e) => patchTransit({ enabled: e.target.checked })}
                  className="h-4 w-4 rounded accent-cyan-500"
                />
                <span>{lang === 'de' ? 'Aktiv' : 'Enabled'}</span>
              </label>
            </div>

            {/* Official BVG / VBB Live REST API (no API key needed) */}
            {(() => {
              const bvg = ts.bvgApi ?? {
                enabled: true,
                baseUrl: 'https://v6.bvg.transport.rest',
                stops: [
                  { id: '900100003', name: 'S+U Alexanderplatz Bhf (Berlin)' },
                  { id: '900003201', name: 'S+U Berlin Hauptbahnhof' },
                ],
                durationMinutes: 60,
              };
              const patchBvg = (patch: Partial<typeof bvg>) =>
                patchTransit({ bvgApi: { ...bvg, ...patch } });
              return (
                <div className="space-y-3 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 text-xs font-bold text-white">
                        <span className="rounded-md border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300 uppercase">
                          BVG / VBB API
                        </span>
                        <span>
                          {lang === 'de'
                            ? 'Live-Abfahrten & offizielle Störungen (ohne API-Key)'
                            : 'Live Departures & Official Disruptions (no API key)'}
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-400">
                        {lang === 'de'
                          ? 'Nutzt v6.bvg.transport.rest (mit automatischem VBB-Fallback) für Echtzeit-Abfahrten, Ausfälle & Baustellen.'
                          : 'Uses v6.bvg.transport.rest (with automatic VBB fallback) for real-time departures, cancellations & warnings.'}
                      </p>
                    </div>
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                      <input
                        type="checkbox"
                        checked={bvg.enabled}
                        onChange={(e) => patchBvg({ enabled: e.target.checked })}
                        className="h-4 w-4 accent-amber-500"
                      />
                      <span>{lang === 'de' ? 'Aktiv' : 'Enabled'}</span>
                    </label>
                  </div>

                  {/* Stop search */}
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={stopQuery}
                      onChange={(e) => setStopQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void searchBvgStopsApi(stopQuery).then(setStopResults);
                        }
                      }}
                      placeholder={
                        lang === 'de'
                          ? 'Haltestelle suchen (z. B. Alexanderplatz, Ostkreuz, Zoo)…'
                          : 'Search stop/station (e.g. Alexanderplatz, Ostkreuz)…'
                      }
                      className="flex-1 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={() => void searchBvgStopsApi(stopQuery).then(setStopResults)}
                      className="rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                    >
                      {lang === 'de' ? 'Suchen' : 'Search'}
                    </button>
                  </div>

                  {stopResults.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {stopResults.map((st) => {
                        const already = bvg.stops.some((s) => s.id === st.id);
                        return (
                          <button
                            key={st.id}
                            type="button"
                            disabled={already}
                            onClick={() => patchBvg({ stops: [...bvg.stops, st] })}
                            className={`rounded-xl border px-2.5 py-1 text-[11px] ${
                              already
                                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 opacity-70'
                                : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-amber-500/50'
                            }`}
                          >
                            {st.name} {already ? '✓' : '+'}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Selected stops */}
                  <div className="flex flex-wrap gap-1.5">
                    {bvg.stops.map((st) => (
                      <span
                        key={st.id}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/30 bg-slate-900 px-2.5 py-1 text-xs text-slate-200"
                      >
                        <span>{st.name}</span>
                        <button
                          type="button"
                          onClick={() => patchBvg({ stops: bvg.stops.filter((s) => s.id !== st.id) })}
                          className="text-slate-400 hover:text-rose-400"
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              );
            })()}

            {/* Channel Search & Catalog Add */}
            <div className="space-y-2.5 rounded-2xl border border-slate-800/80 bg-slate-950/60 p-3.5">
              <div className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                {lang === 'de'
                  ? 'Verkehrsbetriebe suchen oder @Handle hinzufügen'
                  : 'Search transit operators or add @handle'}
              </div>
              <div className="flex flex-wrap gap-2">
                <div className="relative min-w-[200px] flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={transitQuery}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTransitQuery(val);
                      void searchTransitCatalogApi(val, transitPlatform).then(setTransitCatalog);
                    }}
                    placeholder={lang === 'de' ? 'z. B. BVG, S-Bahn, VBB, MVG, HVV oder @Handle…' : 'e.g. BVG, S-Bahn, VBB, MVG, HVV or @handle…'}
                    className="w-full rounded-xl border border-slate-800 bg-slate-900 py-1.5 pr-3 pl-8 text-xs text-white"
                  />
                </div>
                <select
                  value={transitPlatform}
                  onChange={(e) => {
                    const p = e.target.value as 'all' | 'bluesky' | 'mastodon' | 'x' | 'instagram';
                    setTransitPlatform(p);
                    void searchTransitCatalogApi(transitQuery, p).then(setTransitCatalog);
                  }}
                  className="rounded-xl border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
                >
                  <option value="all">{lang === 'de' ? 'Alle Plattformen' : 'All Platforms'}</option>
                  <option value="bluesky">Bluesky (ohne Token)</option>
                  <option value="mastodon">Mastodon (ohne Token)</option>
                  <option value="x">X / Twitter (Token/Bridge)</option>
                  <option value="instagram">Instagram (Token/Bridge)</option>
                </select>
              </div>

              <div className="flex flex-wrap gap-1.5 pt-1">
                {transitCatalog.map((item) => {
                  const exists = ts.channels.some(
                    (c) => c.platform === item.platform && c.handle.toLowerCase() === item.handle.toLowerCase()
                  );
                  const badgeCls =
                    item.platform === 'bluesky'
                      ? 'bg-sky-500/20 text-sky-300'
                      : item.platform === 'mastodon'
                        ? 'bg-violet-500/20 text-violet-300'
                        : item.platform === 'x'
                          ? 'bg-slate-800 text-slate-200'
                          : 'bg-pink-500/20 text-pink-300';
                  const badgeTxt =
                    item.platform === 'bluesky'
                      ? 'BSKY'
                      : item.platform === 'mastodon'
                        ? 'MASTO'
                        : item.platform === 'x'
                          ? 'X'
                          : 'IG';
                  return (
                    <button
                      key={`${item.platform}-${item.handle}`}
                      type="button"
                      disabled={exists}
                      onClick={() => addChannel(item)}
                      className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] transition ${
                        exists
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 opacity-70'
                          : 'border-slate-800 bg-slate-900 text-slate-200 hover:border-cyan-500/50'
                      }`}
                    >
                      <span className={`rounded px-1 py-0.5 text-[9px] font-bold uppercase ${badgeCls}`}>
                        {badgeTxt}
                      </span>
                      <span>{item.label}</span>
                      <span className="text-slate-500">{exists ? '✓' : '+'}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Configured Channels */}
            <div className="space-y-2">
              <div className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                {lang === 'de'
                  ? `Aktive & konfigurierte Kanäle (${ts.channels.length})`
                  : `Configured Channels (${ts.channels.length})`}
              </div>
              {ts.channels.map((ch) => (
                <div
                  key={ch.id}
                  className="grid grid-cols-1 items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-2.5 md:grid-cols-12"
                >
                  <label className="flex items-center gap-2 md:col-span-4">
                    <input
                      type="checkbox"
                      checked={ch.enabled}
                      onChange={(e) =>
                        patchTransit({
                          channels: ts.channels.map((c) =>
                            c.id === ch.id ? { ...c, enabled: e.target.checked } : c
                          ),
                        })
                      }
                      className="h-4 w-4 accent-cyan-500"
                    />
                    <span
                      className={`rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${
                        ch.platform === 'bluesky'
                          ? 'bg-sky-500/20 text-sky-300'
                          : ch.platform === 'mastodon'
                            ? 'bg-violet-500/20 text-violet-300'
                            : ch.platform === 'x'
                              ? 'bg-slate-800 text-slate-200'
                              : 'bg-pink-500/20 text-pink-300'
                      }`}
                    >
                      {ch.platform === 'bluesky'
                        ? 'BSKY'
                        : ch.platform === 'mastodon'
                          ? 'MASTO'
                          : ch.platform === 'x'
                            ? 'X'
                            : 'IG'}
                    </span>
                    <span className="truncate text-xs font-semibold text-white">{ch.label}</span>
                    <span className="truncate text-[11px] text-slate-500">@{ch.handle}</span>
                  </label>
                  <input
                    type="text"
                    value={ch.rssBridgeUrl ?? ''}
                    onChange={(e) =>
                      patchTransit({
                        channels: ts.channels.map((c) =>
                          c.id === ch.id ? { ...c, rssBridgeUrl: e.target.value } : c
                        ),
                      })
                    }
                    placeholder={
                      lang === 'de'
                        ? 'Optional: RSS-Bridge / Nitter-Feed-URL für diesen Kanal'
                        : 'Optional: RSS-Bridge / Nitter feed URL for this channel'
                    }
                    className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-slate-200 md:col-span-7"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      patchTransit({ channels: ts.channels.filter((c) => c.id !== ch.id) })
                    }
                    className="flex items-center justify-center rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400 md:col-span-1"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>

            {/* Strict ÖPNV Filter & Optional API Credentials */}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div className="space-y-2 rounded-2xl border border-slate-800/80 bg-slate-950/60 p-3.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">
                    {lang === 'de' ? 'Mindest-Relevanz-Score' : 'Minimum Relevance Score'}
                  </span>
                  <span className="font-mono font-bold text-cyan-300">{ts.filter.minRelevanceScore}</span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={80}
                  step={5}
                  value={ts.filter.minRelevanceScore}
                  onChange={(e) => patchFilter({ minRelevanceScore: Number(e.target.value) })}
                  className="w-full"
                />
                <div className="grid grid-cols-1 gap-2 pt-1">
                  <input
                    type="text"
                    value={ts.filter.includeKeywords.join(', ')}
                    onChange={(e) =>
                      patchFilter({
                        includeKeywords: e.target.value
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean),
                      })
                    }
                    placeholder={
                      lang === 'de'
                        ? 'Favoriten-Linien / Stichwörter (z. B. S41, U2, M10)'
                        : 'Priority lines / keywords (e.g. S41, U2, M10)'
                    }
                    className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={ts.filter.excludeKeywords.join(', ')}
                    onChange={(e) =>
                      patchFilter({
                        excludeKeywords: e.target.value
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean),
                      })
                    }
                    placeholder={
                      lang === 'de'
                        ? 'Ausschluss-Wörter (z. B. gewinnspiel, werbung, karriere)'
                        : 'Exclude words (e.g. giveaway, promotion, hiring)'
                    }
                    className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
              </div>

              <div className="space-y-2 rounded-2xl border border-slate-800/80 bg-slate-950/60 p-3.5">
                <div className="text-xs font-semibold text-white">
                  {lang === 'de' ? 'Optionale Zugänge / RSS-Bridge' : 'Optional API Tokens / RSS Bridge'}
                </div>
                <input
                  type="password"
                  value={ts.xBearerToken ?? ''}
                  onChange={(e) => patchTransit({ xBearerToken: e.target.value })}
                  placeholder={lang === 'de' ? 'Optional: X API v2 Bearer Token' : 'Optional: X API v2 Bearer Token'}
                  className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
                />
                <input
                  type="password"
                  value={ts.instagramAccessToken ?? ''}
                  onChange={(e) => patchTransit({ instagramAccessToken: e.target.value })}
                  placeholder={lang === 'de' ? 'Optional: Instagram Graph Access Token' : 'Optional: Instagram Graph Access Token'}
                  className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
                />
                <input
                  type="text"
                  value={ts.nitterInstanceUrl ?? ''}
                  onChange={(e) => patchTransit({ nitterInstanceUrl: e.target.value })}
                  placeholder={lang === 'de' ? 'Optional: Nitter / RSS-Bridge URL (z. B. http://192.168.1.50:8080)' : 'Optional: Nitter / RSS-Bridge base URL'}
                  className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
                />
              </div>
            </div>

            {/* Interactive ÖPNV Relevance Filter Tester */}
            <div className="space-y-2 rounded-2xl border border-slate-800/80 bg-slate-950/60 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-white">
                  {lang === 'de' ? 'ÖPNV-Filter live testen' : 'Test Transit Relevance Filter'}
                </span>
                <div className="flex gap-1.5 text-[10px]">
                  <button
                    type="button"
                    onClick={() =>
                      setFilterTestText(
                        'S41/S42 Ringbahn: Störung wegen Weichenstörung am Ostkreuz, Verspätungen und einzelne Ausfälle.'
                      )
                    }
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-300 hover:border-cyan-500/40"
                  >
                    {lang === 'de' ? 'Beispiel: Störung' : 'Sample: Disruption'}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setFilterTestText('Großes Gewinnspiel! Gewinne jetzt 2 Merch-Pakete — folge uns auf Instagram!')
                    }
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-0.5 text-slate-300 hover:border-rose-500/40"
                  >
                    {lang === 'de' ? 'Beispiel: Werbung' : 'Sample: Promo'}
                  </button>
                </div>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={filterTestText}
                  onChange={(e) => setFilterTestText(e.target.value)}
                  placeholder={lang === 'de' ? 'Beliebigen Post-Text testen…' : 'Paste any post text to test…'}
                  className="flex-1 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-white"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!filterTestText.trim()) return;
                    const res = await testTransitFilterApi(filterTestText, ts.filter);
                    if (res.ok) setFilterTestResult(res.result);
                  }}
                  className="rounded-xl bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
                >
                  {lang === 'de' ? 'Prüfen' : 'Test'}
                </button>
              </div>
              {filterTestResult && (
                <div
                  className={`rounded-xl border px-3 py-2 text-xs ${
                    filterTestResult.relevant
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                      : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                  }`}
                >
                  <strong>
                    {filterTestResult.relevant
                      ? lang === 'de'
                        ? '✓ Relevant (wird angezeigt)'
                        : '✓ Relevant (shown)'
                      : lang === 'de'
                        ? '✕ Gefiltert (verworfen)'
                        : '✕ Filtered out'}
                  </strong>{' '}
                  · Score: {filterTestResult.relevanceScore}
                  {filterTestResult.lines.length > 0 && ` · Linien: ${filterTestResult.lines.join(', ')}`}
                  {filterTestResult.excludedBy && ` · Exclude: "${filterTestResult.excludedBy}"`}
                </div>
              )}
            </div>
          </section>
        );
      })()}

      {/* ── 4. Pinned Web Services & Homelab Presets ─────────────────────────── */}
      {activeSettingsTab === 'services' && (
      <section className="np-card space-y-4 rounded-2xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white">Pinned Web Services & Homelab Presets</h2>
            <p className="text-xs text-slate-400">Pin dashboards directly or use a quick homelab preset below.</p>
          </div>
          <button
            type="button"
            onClick={() => addCustomService()}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
          >
            <Plus className="h-3.5 w-3.5" /> Add Service
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {HOMELAB_PRESETS.map((p) => (
            <button
              key={p.name}
              type="button"
              onClick={() => addCustomService(p)}
              className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-300 hover:border-cyan-500/40 hover:text-cyan-200"
            >
              + {p.name}
            </button>
          ))}
        </div>

        {form.customServices.map((svc, idx) => (
          <div key={svc.id} className="grid grid-cols-1 gap-2 md:grid-cols-12">
            <input
              type="text"
              value={svc.name}
              onChange={(e) => {
                const next = [...form.customServices];
                next[idx] = { ...svc, name: e.target.value };
                setForm({ ...form, customServices: next });
              }}
              placeholder="Name"
              className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-white md:col-span-3"
            />
            <input
              type="text"
              value={svc.url}
              onChange={(e) => {
                const next = [...form.customServices];
                next[idx] = { ...svc, url: e.target.value };
                setForm({ ...form, customServices: next });
              }}
              placeholder="http://..."
              className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-200 md:col-span-5"
            />
            <select
              value={svc.kind}
              onChange={(e) => {
                const next = [...form.customServices];
                next[idx] = { ...svc, kind: e.target.value as ServiceKind };
                setForm({ ...form, customServices: next });
              }}
              className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 md:col-span-3"
            >
              <option value="dashboard">Dashboard</option>
              <option value="smarthome">Smart Home</option>
              <option value="monitoring">Monitoring</option>
              <option value="storage">Storage</option>
              <option value="media">Media</option>
              <option value="network">Network</option>
              <option value="webservice">Web Service</option>
            </select>
            <button
              type="button"
              onClick={() => setForm({ ...form, customServices: form.customServices.filter((s) => s.id !== svc.id) })}
              className="flex items-center justify-center rounded-lg text-slate-500 hover:bg-rose-500/10 hover:text-rose-400 md:col-span-1"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
        {form.customServices.length === 0 && (
          <p className="text-xs text-slate-500">No pinned services yet. Click a preset above or add manually.</p>
        )}
      </section>
      )}

      {/* ── 5b. RTSP Cameras & Access Control ──────────────────────────────── */}
      {activeSettingsTab === 'services' && (() => {
        const camSettings = form.cameras ?? {
          enabled: true,
          ffmpegPath: '',
          cameras: [],
        };
        const patchCamSettings = (patch: Partial<typeof camSettings>) =>
          setForm({ ...form, cameras: { ...camSettings, ...patch } });
        const updateCam = (id: string, patch: Partial<CameraConfig>) =>
          patchCamSettings({
            cameras: camSettings.cameras.map((c) => (c.id === id ? { ...c, ...patch } : c)),
          });
        const addCam = () => {
          const created: CameraConfig = {
            id: `cam-${Date.now().toString(36)}`,
            name: lang === 'de' ? `Kamera ${camSettings.cameras.length + 1}` : `Camera ${camSettings.cameras.length + 1}`,
            room: '',
            enabled: true,
            mainStreamUrl: 'rtsp://192.168.178.22:8554/main',
            subStreamUrl: 'rtsp://192.168.178.22:8554/sub',
            defaultQuality: 'sub',
            accessMode: 'admin_only',
            allowedProfileIds: [],
            showOnOverview: false,
            showInKiosk: false,
            allowRecording: true,
            segmentSeconds: 600,
          };
          patchCamSettings({ cameras: [...camSettings.cameras, created] });
        };

        return (
          <section className="np-card space-y-4 rounded-2xl p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
                  <Video className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-white">
                    {lang === 'de'
                      ? 'Kameras & RTSP-Webcams (Zugriffssteuerung)'
                      : 'Cameras & RTSP Webcams (Access Control)'}
                  </h2>
                  <p className="text-xs text-slate-400">
                    {lang === 'de'
                      ? 'Steuere zentral im Admin-Bereich, wer auf welche lokale RTSP-Kamera (Sub-/Hauptstream, Schnappschuss & verlustfreie Aufnahme) zugreifen darf.'
                      : 'Centrally control who can view or record local RTSP cameras (sub/main stream, snapshots & lossless recording).'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-200">
                  <input
                    type="checkbox"
                    checked={camSettings.enabled}
                    onChange={(e) => patchCamSettings({ enabled: e.target.checked })}
                    className="h-4 w-4 accent-cyan-500"
                  />
                  <span>{lang === 'de' ? 'Kameras aktiv' : 'Cameras enabled'}</span>
                </label>
                <button
                  type="button"
                  onClick={addCam}
                  className="inline-flex items-center gap-1 rounded-xl bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>{lang === 'de' ? 'Kamera hinzufügen' : 'Add Camera'}</span>
                </button>
              </div>
            </div>

            <div className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-[11px] text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <span>
                {lang === 'de'
                  ? 'Sicherheitshinweis: Lokale RTSP-Streams ohne Passwort sind im Heimnetz unverschlüsselt. OneHome verbirgt die RTSP-URLs vor normalen Profilen und prüft den eingestellten Zugriffsmodus serverseitig.'
                  : 'Security notice: Unauthenticated LAN RTSP streams are unencrypted. OneHome hides raw RTSP URLs from non-admin profiles and enforces access server-side.'}
              </span>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-400">
                {lang === 'de'
                  ? 'Optionaler ffmpeg-Pfad (leer lassen für automatische Erkennung)'
                  : 'Optional ffmpeg binary path (leave empty for auto-detect)'}
              </label>
              <input
                type="text"
                value={camSettings.ffmpegPath ?? ''}
                onChange={(e) => patchCamSettings({ ffmpegPath: e.target.value })}
                placeholder="C:\ffmpeg\bin\ffmpeg.exe"
                className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-200"
              />
            </div>

            <div className="space-y-4">
              {camSettings.cameras.map((cam) => {
                const testKey = `cam-${cam.id}`;
                const tRes = testResults[testKey];
                return (
                  <div
                    key={cam.id}
                    className="space-y-3 rounded-2xl border border-slate-800 bg-slate-950/60 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-white">
                          <input
                            type="checkbox"
                            checked={cam.enabled}
                            onChange={(e) => updateCam(cam.id, { enabled: e.target.checked })}
                            className="h-4 w-4 accent-cyan-500"
                          />
                          <span>{lang === 'de' ? 'Aktiv' : 'Enabled'}</span>
                        </label>
                        <input
                          type="text"
                          value={cam.name}
                          onChange={(e) => updateCam(cam.id, { name: e.target.value })}
                          placeholder="Name"
                          className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white"
                        />
                        <input
                          type="text"
                          value={cam.room ?? ''}
                          onChange={(e) => updateCam(cam.id, { room: e.target.value })}
                          placeholder={lang === 'de' ? 'Raum / Ort' : 'Room / Location'}
                          className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-xs text-slate-200"
                        />
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            const res = await testCameraConnectionApi(
                              cam.subStreamUrl || cam.mainStreamUrl,
                              camSettings.ffmpegPath
                            );
                            setTestResults((p) => ({
                              ...p,
                              [testKey]: { ok: res.ok, message: res.message },
                            }));
                          }}
                          className="rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/25"
                        >
                          {lang === 'de' ? 'Verbindung testen' : 'Test Connection'}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            patchCamSettings({
                              cameras: camSettings.cameras.filter((c) => c.id !== cam.id),
                            })
                          }
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[10px] font-semibold text-slate-400 uppercase">
                          {lang === 'de' ? 'Hauptstream (1080p / Aufnahme)' : 'Main Stream (1080p / Recording)'}
                        </label>
                        <input
                          type="text"
                          value={cam.mainStreamUrl}
                          onChange={(e) => updateCam(cam.id, { mainStreamUrl: e.target.value })}
                          placeholder="rtsp://192.168.178.22:8554/main"
                          className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[10px] font-semibold text-slate-400 uppercase">
                          {lang === 'de' ? 'Substream (640×360 / Vorschau)' : 'Substream (640×360 / Preview)'}
                        </label>
                        <input
                          type="text"
                          value={cam.subStreamUrl ?? ''}
                          onChange={(e) => updateCam(cam.id, { subStreamUrl: e.target.value })}
                          placeholder="rtsp://192.168.178.22:8554/sub"
                          className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
                        />
                      </div>
                    </div>

                    {/* Access Control & Options */}
                    <div className="grid grid-cols-1 gap-3 border-t border-slate-800/70 pt-3 md:grid-cols-3">
                      <div>
                        <label className="mb-1 flex items-center gap-1 text-[10px] font-semibold text-amber-300 uppercase">
                          <Shield className="h-3 w-3" />
                          <span>{lang === 'de' ? 'Zugriffssteuerung' : 'Access Control'}</span>
                        </label>
                        <select
                          value={cam.accessMode}
                          onChange={(e) =>
                            updateCam(cam.id, { accessMode: e.target.value as CameraAccessMode })
                          }
                          className="w-full rounded-lg border border-amber-500/40 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-amber-200"
                        >
                          <option value="admin_only">
                            {lang === 'de' ? 'Nur Admin (gesperrt für Familie)' : 'Admin only'}
                          </option>
                          <option value="selected_profiles">
                            {lang === 'de' ? 'Nur ausgewählte Familienprofile' : 'Selected profiles only'}
                          </option>
                          <option value="all_family">
                            {lang === 'de' ? 'Alle Familienmitglieder' : 'All family members'}
                          </option>
                        </select>
                      </div>

                      <div>
                        <label className="mb-1 block text-[10px] font-semibold text-slate-400 uppercase">
                          {lang === 'de' ? 'Standard-Stream' : 'Default Stream'}
                        </label>
                        <select
                          value={cam.defaultQuality}
                          onChange={(e) =>
                            updateCam(cam.id, { defaultQuality: e.target.value as CameraStreamQuality })
                          }
                          className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
                        >
                          <option value="sub">Substream (640×360, sparsam)</option>
                          <option value="main">Hauptstream (1920×1080 HD)</option>
                        </select>
                      </div>

                      <div>
                        <label className="mb-1 block text-[10px] font-semibold text-slate-400 uppercase">
                          {lang === 'de' ? 'Aufnahme-Segment (Sek.)' : 'Recording Segment (sec)'}
                        </label>
                        <input
                          type="number"
                          min={30}
                          max={3600}
                          value={cam.segmentSeconds ?? 600}
                          onChange={(e) =>
                            updateCam(cam.id, {
                              segmentSeconds: Math.max(30, Number(e.target.value) || 600),
                            })
                          }
                          className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white"
                        />
                      </div>
                    </div>

                    {cam.accessMode === 'selected_profiles' && (
                      <div className="space-y-1.5 rounded-xl border border-slate-800 bg-slate-900/60 p-2.5">
                        <div className="text-[10px] font-semibold text-slate-400 uppercase">
                          {lang === 'de' ? 'Freigegebene Profile:' : 'Allowed Profiles:'}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {profiles.map((p) => {
                            const allowed = cam.allowedProfileIds.includes(p.id);
                            return (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => {
                                  const next = allowed
                                    ? cam.allowedProfileIds.filter((id) => id !== p.id)
                                    : [...cam.allowedProfileIds, p.id];
                                  updateCam(cam.id, { allowedProfileIds: next });
                                }}
                                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                                  allowed
                                    ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                                }`}
                              >
                                {p.displayName || p.name} {allowed ? '✓' : ''}
                                {!p.hasPin && (lang === 'de' ? ' (ohne PIN)' : ' (no PIN)')}
                              </button>
                            );
                          })}
                        </div>
                        {profiles.some((p) => !p.hasPin && cam.allowedProfileIds.includes(p.id)) && (
                          <p className="text-[11px] text-amber-300">
                            {lang === 'de'
                              ? 'Ein Profil ohne PIN kann jeder im Heimnetz wählen und damit diese Kamera sehen.'
                              : 'Anyone on the home network can pick a profile without a PIN and watch this camera.'}
                          </p>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-4 pt-1 text-xs text-slate-300">
                      <label className="inline-flex cursor-pointer items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={cam.showOnOverview}
                          onChange={(e) => updateCam(cam.id, { showOnOverview: e.target.checked })}
                          className="accent-cyan-500"
                        />
                        <span>{lang === 'de' ? 'Auf Übersicht anzeigen' : 'Show on Overview'}</span>
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={cam.allowRecording}
                          onChange={(e) => updateCam(cam.id, { allowRecording: e.target.checked })}
                          className="accent-rose-500"
                        />
                        <span>{lang === 'de' ? 'Aufzeichnen im Admin erlauben (-c copy)' : 'Allow Admin Recording (-c copy)'}</span>
                      </label>
                    </div>

                    {/* Motion Detection & Automatic Screenshots */}
                    {(() => {
                      const md = cam.motionDetection ?? {
                        enabled: false,
                        sensitivity: 60,
                        cooldownSec: 15,
                        checkIntervalSec: 2,
                        maxSnapshots: 50,
                      };
                      const patchMotion = (patch: Partial<typeof md>) =>
                        updateCam(cam.id, { motionDetection: { ...md, ...patch } });
                      return (
                        <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-white">
                              <input
                                type="checkbox"
                                checked={md.enabled}
                                onChange={(e) => patchMotion({ enabled: e.target.checked })}
                                className="accent-emerald-500"
                              />
                              <span>
                                {lang === 'de'
                                  ? 'Bewegungserkennung (Motion Detection) & Auto-Screenshots'
                                  : 'Motion Detection & Auto-Screenshots'}
                              </span>
                            </label>
                            <span className="text-[10px] text-slate-400">
                              {lang === 'de'
                                ? 'Nutzt denselben geteilten Stream (keine 2. RTSP-Verbindung)'
                                : 'Reuses single shared stream (no extra RTSP session)'}
                            </span>
                          </div>

                          {md.enabled && (
                            <div className="grid grid-cols-1 gap-2.5 pt-1 sm:grid-cols-4">
                              <div>
                                <label className="mb-1 flex items-center justify-between text-[10px] font-semibold text-slate-400 uppercase">
                                  <span>{lang === 'de' ? 'Empfindlichkeit' : 'Sensitivity'}</span>
                                  <span className="font-mono text-cyan-300">{md.sensitivity}%</span>
                                </label>
                                <input
                                  type="range"
                                  min={10}
                                  max={100}
                                  step={5}
                                  value={md.sensitivity}
                                  onChange={(e) => patchMotion({ sensitivity: Number(e.target.value) })}
                                  className="w-full accent-emerald-400"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-[10px] font-semibold text-slate-400 uppercase">
                                  {lang === 'de' ? 'Cooldown (Sek.)' : 'Cooldown (sec)'}
                                </label>
                                <input
                                  type="number"
                                  min={3}
                                  max={300}
                                  value={md.cooldownSec}
                                  onChange={(e) =>
                                    patchMotion({ cooldownSec: Math.max(3, Number(e.target.value) || 15) })
                                  }
                                  className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 font-mono text-xs text-white"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-[10px] font-semibold text-slate-400 uppercase">
                                  {lang === 'de' ? 'Intervall (Sek.)' : 'Interval (sec)'}
                                </label>
                                <input
                                  type="number"
                                  min={1}
                                  max={30}
                                  value={md.checkIntervalSec}
                                  onChange={(e) =>
                                    patchMotion({ checkIntervalSec: Math.max(1, Number(e.target.value) || 2) })
                                  }
                                  className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 font-mono text-xs text-white"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-[10px] font-semibold text-slate-400 uppercase">
                                  {lang === 'de' ? 'Max. Screenshots' : 'Max Screenshots'}
                                </label>
                                <input
                                  type="number"
                                  min={5}
                                  max={500}
                                  value={md.maxSnapshots}
                                  onChange={(e) =>
                                    patchMotion({ maxSnapshots: Math.max(5, Number(e.target.value) || 50) })
                                  }
                                  className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 font-mono text-xs text-white"
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {tRes && (
                      <div
                        className={`flex items-center gap-1.5 text-xs ${
                          tRes.ok ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {tRes.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                        <span>{tRes.message}</span>
                      </div>
                    )}
                  </div>
                );
              })}

              {camSettings.cameras.length === 0 && (
                <p className="text-xs text-slate-500">
                  {lang === 'de' ? 'Noch keine Kameras konfiguriert.' : 'No cameras configured yet.'}
                </p>
              )}
            </div>
          </section>
        );
      })()}
    </div>
  );
}
