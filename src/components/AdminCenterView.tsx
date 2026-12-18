import { AdminPinUnlock } from './AdminPinUnlock';
import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Calendar,
  Eraser,
  LayoutGrid,
  Lock,
  LogOut,
  Network,
  Plug,
  Power,
  RefreshCw,
  Shield,
  ShieldCheck,
  Unlock,
  Users,
} from 'lucide-react';
import type {
  AutomationRule,
  CalendarSource,
  ColorMode,
  DesignPreset,
  DeviceCategory,
  FamilyProfile,
  IntegrationSettings,
  NavLayout,
  NetworkSnapshot,
  ServiceKind,
  TodoList,
} from '@shared/types';
import { useI18n } from '../i18n';
import { NetworkDevicesView } from './NetworkDevicesView';
import { ServicesDashboardsView } from './ServicesDashboardsView';
import { AutomationsView } from './AutomationsView';
import { AdminLogsView } from './AdminLogsView';
import { SettingsView } from './SettingsView';
import { FamilyProfilesView } from './FamilyProfilesView';
import { CamerasView } from './CamerasView';
import { RewardsAdminView } from './RewardsAdminView';

import { ADMIN_TAB_GROUPS, resolveAdminTarget, type AdminSection, type AdminTab } from '../adminSections';

export type { AdminSection } from '../adminSections';

interface AdminCenterViewProps {
  isAdmin: boolean;
  adminPwdConfigured: boolean;
  section: AdminSection;
  onSelectSection: (section: AdminSection) => void;
  onUnlock: (password: string, pin?: string) => Promise<{ ok: boolean; error?: string }>;
  onLock: () => void;
  profiles: FamilyProfile[];
  activeProfile: FamilyProfile | null;
  adminProfiles: FamilyProfile[];
  calendarSources: CalendarSource[];
  todoLists: TodoList[];
  onTodoListsChanged?: (next: TodoList[]) => void;
  onProfilesChanged: (profiles: FamilyProfile[]) => void;
  onSwitchToProfile: (profileId: string | '') => void;
  snapshot: NetworkSnapshot;
  settings: IntegrationSettings | null;
  hiddenServiceIds: string[];
  smartHomeRooms: Array<{ room: string; count: number }>;
  allSmartHomeRooms?: Array<{ room: string; count: number }>;
  onScan: () => Promise<void>;
  onSyncCalendars: () => Promise<void>;
  onWakeOnLan: (id: string) => Promise<void>;
  onToggleTrust: (id: string) => Promise<void>;
  onUpdateDevice: (
    id: string,
    patch: { category?: DeviceCategory; customName?: string; reset?: boolean }
  ) => Promise<void>;
  onToggleHiddenDeviceCategory: (cat: DeviceCategory) => Promise<void>;
  onToggleServiceVisibility: (id: string) => void;
  onPinService: (svc: { name: string; url: string; kind: ServiceKind }) => Promise<void>;
  onOpenInApp: (url: string, title: string) => void;
  onSaveRules: (rules: AutomationRule[]) => Promise<void>;
  onRunRule: (id: string) => Promise<void>;
  onSaveSettings: (next: IntegrationSettings) => Promise<void>;
  onBringSettingsChanged: (bring: IntegrationSettings['bring'], connected: boolean) => void;
  onUpdateAppearance: (patch: {
    designPreset?: DesignPreset;
    colorMode?: ColorMode;
    navLayout?: NavLayout;
  }) => Promise<void>;
  onEnterSleepMode?: () => void;
  onOpenRestartDialog?: (mode?: 'choose' | 'confirm-server') => void;
}

export function AdminCenterView({
  isAdmin,
  adminPwdConfigured,
  section,
  onSelectSection,
  onUnlock,
  onLock,
  profiles,
  activeProfile,
  adminProfiles,
  calendarSources,
  todoLists,
  onTodoListsChanged,
  onProfilesChanged,
  onSwitchToProfile,
  snapshot,
  settings,
  hiddenServiceIds,
  smartHomeRooms,
  allSmartHomeRooms = [],
  onScan,
  onSyncCalendars,
  onWakeOnLan,
  onToggleTrust,
  onUpdateDevice,
  onToggleHiddenDeviceCategory,
  onToggleServiceVisibility,
  onPinService,
  onOpenInApp,
  onSaveRules,
  onRunRule,
  onSaveSettings,
  onBringSettingsChanged,
  onUpdateAppearance,
  onEnterSleepMode,
  onOpenRestartDialog,
}: AdminCenterViewProps) {
  const { lang, t } = useI18n();
  const [pwd, setPwd] = useState('');
  const [pwdConfirm, setPwdConfirm] = useState('');
  const [pwdError, setPwdError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [syncingCal, setSyncingCal] = useState(false);

  const profileBlocked = Boolean(activeProfile && !activeProfile.permissions.canAccessAdmin);

  const handleSubmitUnlock = async () => {
    if (!adminPwdConfigured) {
      if (pwd.trim().length < 4) {
        setPwdError(t('admin.auth.tooShort'));
        return;
      }
      if (pwd !== pwdConfirm) {
        setPwdError(t('admin.auth.mismatch'));
        return;
      }
    }
    setSubmitting(true);
    setPwdError('');
    try {
      const res = await onUnlock(pwd);
      if (!res.ok) {
        setPwdError(res.error || (lang === 'de' ? 'Falsches Passwort' : 'Invalid password'));
        return;
      }
      setPwd('');
      setPwdConfirm('');
    } finally {
      setSubmitting(false);
    }
  };


  // Parent role may manage Rewards & Treasure Chests directly without full Admin unlock
  const isParentOnlyRewards = !isAdmin && activeProfile?.role === 'parent';

  if (isParentOnlyRewards) {
    return (
      <div className="space-y-6">
        <RewardsAdminView
          profiles={profiles}
          todoLists={todoLists}
          onTodoListsChanged={onTodoListsChanged}
        />
      </div>
    );
  }

  // ── Locked Admin Gate View ─────────────────────────────────────────────────────────────
  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-lg space-y-6 py-4">
        <div className="np-card rounded-3xl border border-amber-500/30 p-5 sm:p-7">
          <div className="flex flex-wrap items-start gap-4">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400">
              <Shield className="h-6 w-6" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-xl font-bold text-white">
                {lang === 'de' ? 'Admin-Zentrale' : 'Admin Center'}
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                {adminPwdConfigured
                  ? lang === 'de'
                    ? 'Gib das Administrator-Passwort ein, um fortzufahren.'
                    : 'Enter the administrator password to continue.'
                  : lang === 'de'
                    ? 'Lege ein Administrator-Passwort fest, um fortzufahren.'
                    : 'Create an administrator password to continue.'}
              </p>
            </div>
          </div>

          {profileBlocked ? (
            <div className="mt-6 rounded-2xl border border-rose-500/35 bg-rose-500/10 p-4">
              <div className="flex items-start gap-2.5 text-sm text-rose-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <div className="space-y-3">
                  <p>
                    {lang === 'de'
                      ? `Das aktuell aktive Profil „${activeProfile?.displayName || activeProfile?.name}“ hat keine Berechtigung für den Admin-Bereich.`
                      : `The active profile "${activeProfile?.displayName || activeProfile?.name}" does not have permission to access the Admin Center.`}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {adminProfiles.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => onSwitchToProfile(p.id)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                      >
                        <Users className="h-3.5 w-3.5" />
                        <span>
                          {lang === 'de' ? `Zu ${p.displayName || p.name} wechseln` : `Switch to ${p.displayName || p.name}`}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="mt-6 max-w-md space-y-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-400 uppercase">
                  {t('admin.auth.password')}
                </label>
                <input
                  type="password"
                  autoFocus
                  value={pwd}
                  onChange={(e) => {
                    setPwd(e.target.value);
                    setPwdError('');
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && void handleSubmitUnlock()}
                  placeholder={t('admin.auth.placeholder')}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-amber-500/60 focus:outline-none"
                />
              </div>

              {!adminPwdConfigured && (
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-400 uppercase">
                    {t('admin.auth.confirmPassword')}
                  </label>
                  <input
                    type="password"
                    value={pwdConfirm}
                    onChange={(e) => {
                      setPwdConfirm(e.target.value);
                      setPwdError('');
                    }}
                    onKeyDown={(e) => e.key === 'Enter' && void handleSubmitUnlock()}
                    placeholder={t('admin.auth.placeholder')}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-amber-500/60 focus:outline-none"
                  />
                </div>
              )}

              {pwdError && <p className="text-xs font-medium text-rose-400">{pwdError}</p>}

              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSubmitUnlock()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-500 px-5 py-2.5 text-xs font-bold text-slate-950 shadow-lg shadow-amber-500/15 transition hover:bg-amber-400 disabled:opacity-60"
              >
                <Unlock className="h-4 w-4" />
                <span>{adminPwdConfigured ? t('admin.auth.unlock') : t('admin.auth.createAndUnlock')}</span>
              </button>
              {adminPwdConfigured && <AdminPinUnlock lang={lang} onUnlock={onUnlock} />}
            </div>
          )}
        </div>
      </div>
    );
  }

  // ── Unlocked Admin Center ──────────────────────────────────────────────────────────────

  const target = resolveAdminTarget(section);
  const activeAutomations = snapshot.automations.filter((r) => r.enabled).length;

  const tabs: Array<{ id: AdminTab; label: string; icon: typeof LayoutGrid; badge?: number }> = [
    { id: 'users', label: lang === 'de' ? 'Benutzer & Rollen' : 'Users & Roles', icon: Users, badge: profiles.filter((p) => p.role !== 'member').length },
    { id: 'integrations', label: lang === 'de' ? 'APIs & Integrationen' : 'APIs & Integrations', icon: Plug },
    { id: 'network', label: lang === 'de' ? 'Netzwerk' : 'Network', icon: Network },
    { id: 'maintenance', label: lang === 'de' ? 'Aufräumen' : 'Clean up', icon: Eraser },
    { id: 'security', label: lang === 'de' ? 'Sicherheit & Zugang' : 'Security & Access', icon: Lock },
  ];

  return (
    <div className="space-y-5">
      {/* Admincenter: fünf Bereiche, System und Rechte; Persönliches liegt in „Mein Profil“ */}
      <div className="np-card rounded-3xl border border-amber-500/30 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-white">
                  {lang === 'de' ? 'Admin-Zentrale' : 'Admin Center'}
                </h2>
                <span className="rounded-full border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                  {lang === 'de' ? 'Entsperrt' : 'Unlocked'}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                {lang === 'de'
                  ? 'Benutzer, Integrationen, Netzwerk, Aufräumen und Sicherheit. Persönliches steht in „Mein Profil“.'
                  : 'Users, integrations, network, clean-up and security. Personal options live in “My profile”.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void onScan()}
              disabled={snapshot.scan.running}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${snapshot.scan.running ? 'animate-spin' : ''}`} />
              <span>{snapshot.scan.running ? t('action.scanning') : t('action.scan')}</span>
            </button>
            <button
              type="button"
              disabled={syncingCal}
              onClick={async () => {
                setSyncingCal(true);
                try {
                  await onSyncCalendars();
                } finally {
                  setSyncingCal(false);
                }
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/40 hover:text-white disabled:opacity-60"
            >
              <Calendar className={`h-3.5 w-3.5 text-cyan-400 ${syncingCal ? 'animate-spin' : ''}`} />
              <span>{lang === 'de' ? 'Kalender sync' : 'Sync Calendars'}</span>
            </button>
            {onOpenRestartDialog && (
              <button
                type="button"
                onClick={() => onOpenRestartDialog('choose')}
                data-testid="admin-restart-btn"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25"
              >
                <Power className="h-3.5 w-3.5" />
                <span>{lang === 'de' ? 'Neustart' : 'Restart'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onLock}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>{lang === 'de' ? 'Admin abmelden' : 'Logout Admin'}</span>
            </button>
          </div>
        </div>

        <div
          role="tablist"
          aria-label="Admin Sections"
          className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-slate-800/80 pt-3.5"
        >
          {tabs.map((item) => {
            const Icon = item.icon;
            const active = target.tab === item.id;
            return (
              <button
                key={item.id}
                role="tab"
                aria-selected={active}
                data-testid={`admin-tab-${item.id}`}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
                  active
                    ? 'border-amber-400/60 bg-amber-500/20 text-amber-200 shadow-sm'
                    : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:border-slate-700 hover:text-slate-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
                {item.badge !== undefined && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                      active ? 'bg-amber-500/25 text-amber-200' : 'bg-slate-900 text-slate-400'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Benutzer: Rollen, PINs sowie Admin- und Elternprofile; Kinderprofile pflegt das Profilmenü */}
      {target.tab === 'users' && (
        <div className="space-y-5">
          <FamilyProfilesView
            scope="staff"
            profiles={profiles}
            activeProfile={activeProfile}
            calendarSources={calendarSources}
            todoLists={todoLists}
            onProfilesChanged={onProfilesChanged}
            onTodoListsChanged={onTodoListsChanged}
            onRequestSelectProfile={onSwitchToProfile}
          />
          <p className="text-xs text-slate-400" data-testid="children-hint">
            {lang === 'de'
              ? 'Kinderprofile (Basisdaten, Module, Räume, Kameras) pflegen Admin und Eltern über das Profilfoto › „Kinderprofile verwalten“.'
              : 'Child profiles (basics, modules, rooms, cameras) are managed by admin and parents via the profile photo › “Manage child profiles”.'}
          </p>
        </div>
      )}

      {/* Integrationen: Anbindungen, Tokens und URLs */}
      {target.tab === 'integrations' && (
        <div className="space-y-5">
          <SettingsView
            smartHomeRooms={smartHomeRooms}
            allSmartHomeRooms={allSmartHomeRooms}
            smartHomeEntities={snapshot.smartHome}
            smartHomeScenes={snapshot.hueScenes}
            profiles={profiles}
            onSaveSettings={onSaveSettings}
            onBringSettingsChanged={onBringSettingsChanged}
            onUpdateAppearance={onUpdateAppearance}
            onEnterSleepMode={onEnterSleepMode}
            onOpenRestartDialog={onOpenRestartDialog}
            groups={ADMIN_TAB_GROUPS.integrations}
            openGroup={target.group}
            groupBadges={{
              cameras: settings?.cameras?.cameras?.length ?? 0,
              devices: snapshot.stats.totalDevices,
              services: snapshot.services.length,
              automations: activeAutomations,
            }}
            groupExtras={{
              cameras: (
                <CamerasView
                  isAdmin={true}
                  activeProfile={activeProfile}
                  onOpenAdminSettings={() => onSelectSection('cameras')}
                />
              ),
              devices: (
                <NetworkDevicesView
                  devices={snapshot.devices}
                  scanSubnet={snapshot.scan.subnet}
                  scanLocalIp={snapshot.scan.localIp}
                  hiddenCategories={settings?.dashboardPrefs?.hiddenDeviceCategories ?? []}
                  onWakeOnLan={onWakeOnLan}
                  onToggleTrust={onToggleTrust}
                  onUpdateDevice={onUpdateDevice}
                  onToggleHiddenCategory={onToggleHiddenDeviceCategory}
                />
              ),
              services: (
                <ServicesDashboardsView
                  services={snapshot.services}
                  hiddenServiceIds={hiddenServiceIds}
                  isAdmin={true}
                  onToggleServiceVisibility={onToggleServiceVisibility}
                  onPinService={onPinService}
                  onOpenInApp={onOpenInApp}
                />
              ),
              automations: (
                <AutomationsView
                  rules={snapshot.automations}
                  logs={snapshot.automationLogs}
                  smartHome={snapshot.smartHome}
                  devices={snapshot.devices}
                  onSaveRules={onSaveRules}
                  onRunRule={onRunRule}
                />
              ),
              logs: <AdminLogsView />,
            }}
          />
        </div>
      )}

      {/* Netzwerk: Geräteerkennung, Netzwerkgeräte, Dienste und Automationen */}
      {target.tab === 'network' && (
        <div className="space-y-5">
          {/* Quick KPIs */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <button
              type="button"
              onClick={() => onSelectSection('devices')}
              className="np-card rounded-2xl p-4 text-left transition hover:border-emerald-500/40"
            >
              <div className="text-[11px] font-medium text-slate-400">
                {lang === 'de' ? 'Netzwerkgeräte' : 'Network Devices'}
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-white tabular-nums">
                  {snapshot.stats.onlineDevices}
                </span>
                <span className="text-xs text-slate-400">
                  / {snapshot.stats.totalDevices} online
                </span>
              </div>
              {snapshot.scan.subnet && (
                <div className="mt-1 font-mono text-[10px] text-slate-500">{snapshot.scan.subnet}</div>
              )}
            </button>

            <button
              type="button"
              onClick={() => onSelectSection('services')}
              className="np-card rounded-2xl p-4 text-left transition hover:border-indigo-500/40"
            >
              <div className="text-[11px] font-medium text-slate-400">
                {lang === 'de' ? 'Dienste & Dashboards' : 'Services & Dashboards'}
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-white tabular-nums">
                  {snapshot.services.length}
                </span>
                <span className="text-xs text-slate-400">
                  ({hiddenServiceIds.length} {lang === 'de' ? 'ausgeblendet' : 'hidden'})
                </span>
              </div>
              <div className="mt-1 text-[10px] text-slate-500">
                {lang === 'de' ? 'LAN-Proxy aktiv' : 'LAN proxy active'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => onSelectSection('automations')}
              className="np-card rounded-2xl p-4 text-left transition hover:border-amber-500/40"
            >
              <div className="text-[11px] font-medium text-slate-400">
                {lang === 'de' ? 'Automationen' : 'Automations'}
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-white tabular-nums">
                  {snapshot.automations.filter((r) => r.enabled).length}
                </span>
                <span className="text-xs text-slate-400">
                  / {snapshot.automations.length} {lang === 'de' ? 'aktiv' : 'active'}
                </span>
              </div>
              <div className="mt-1 text-[10px] text-slate-500">
                {snapshot.automationLogs.length} {lang === 'de' ? 'Einträge' : 'log entries'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => onSelectSection('logs')}
              className="np-card rounded-2xl p-4 text-left transition hover:border-violet-500/40"
            >
              <div className="text-[11px] font-medium text-slate-400">
                {lang === 'de' ? 'Systemstatus' : 'System Status'}
              </div>
              <div className="mt-1 flex items-center gap-2">
                <Activity className="h-5 w-5 text-emerald-400" />
                <span className="text-lg font-bold text-white">
                  {snapshot.scan.warnings.length === 0
                    ? lang === 'de'
                      ? 'Alles OK'
                      : 'Healthy'
                    : `${snapshot.scan.warnings.length} ${lang === 'de' ? 'Hinweise' : 'Warnings'}`}
                </span>
              </div>
              <div className="mt-1 text-[10px] text-slate-500">
                {snapshot.stats.smartHomeCount} Smart-Home-Entitäten
              </div>
            </button>
          </div>

          {snapshot.scan.warnings.length > 0 && (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4">
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-amber-200">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{lang === 'de' ? 'Aktuelle Scan- & Systemhinweise' : 'Recent Scan & System Warnings'}</span>
              </div>
              <ul className="space-y-1 text-xs text-amber-200/90">
                {snapshot.scan.warnings.map((w, i) => (
                  <li key={i}>• {w}</li>
                ))}
              </ul>
            </div>
          )}

          <SettingsView
            smartHomeRooms={smartHomeRooms}
            allSmartHomeRooms={allSmartHomeRooms}
            smartHomeEntities={snapshot.smartHome}
            smartHomeScenes={snapshot.hueScenes}
            profiles={profiles}
            onSaveSettings={onSaveSettings}
            onBringSettingsChanged={onBringSettingsChanged}
            onUpdateAppearance={onUpdateAppearance}
            onEnterSleepMode={onEnterSleepMode}
            onOpenRestartDialog={onOpenRestartDialog}
            groups={ADMIN_TAB_GROUPS.network}
            openGroup={target.group}
            groupBadges={{
              cameras: settings?.cameras?.cameras?.length ?? 0,
              devices: snapshot.stats.totalDevices,
              services: snapshot.services.length,
              automations: activeAutomations,
            }}
            groupExtras={{
              cameras: (
                <CamerasView
                  isAdmin={true}
                  activeProfile={activeProfile}
                  onOpenAdminSettings={() => onSelectSection('cameras')}
                />
              ),
              devices: (
                <NetworkDevicesView
                  devices={snapshot.devices}
                  scanSubnet={snapshot.scan.subnet}
                  scanLocalIp={snapshot.scan.localIp}
                  hiddenCategories={settings?.dashboardPrefs?.hiddenDeviceCategories ?? []}
                  onWakeOnLan={onWakeOnLan}
                  onToggleTrust={onToggleTrust}
                  onUpdateDevice={onUpdateDevice}
                  onToggleHiddenCategory={onToggleHiddenDeviceCategory}
                />
              ),
              services: (
                <ServicesDashboardsView
                  services={snapshot.services}
                  hiddenServiceIds={hiddenServiceIds}
                  isAdmin={true}
                  onToggleServiceVisibility={onToggleServiceVisibility}
                  onPinService={onPinService}
                  onOpenInApp={onOpenInApp}
                />
              ),
              automations: (
                <AutomationsView
                  rules={snapshot.automations}
                  logs={snapshot.automationLogs}
                  smartHome={snapshot.smartHome}
                  devices={snapshot.devices}
                  onSaveRules={onSaveRules}
                  onRunRule={onRunRule}
                />
              ),
              logs: <AdminLogsView />,
            }}
          />
        </div>
      )}

      {/* Aufräumen: Bereinigen, Zurücksetzen, Backup und Logs */}
      {target.tab === 'maintenance' && (
        <div className="space-y-5">
          <SettingsView
            smartHomeRooms={smartHomeRooms}
            allSmartHomeRooms={allSmartHomeRooms}
            smartHomeEntities={snapshot.smartHome}
            smartHomeScenes={snapshot.hueScenes}
            profiles={profiles}
            onSaveSettings={onSaveSettings}
            onBringSettingsChanged={onBringSettingsChanged}
            onUpdateAppearance={onUpdateAppearance}
            onEnterSleepMode={onEnterSleepMode}
            onOpenRestartDialog={onOpenRestartDialog}
            groups={ADMIN_TAB_GROUPS.maintenance}
            openGroup={target.group}
            groupBadges={{
              cameras: settings?.cameras?.cameras?.length ?? 0,
              devices: snapshot.stats.totalDevices,
              services: snapshot.services.length,
              automations: activeAutomations,
            }}
            groupExtras={{
              cameras: (
                <CamerasView
                  isAdmin={true}
                  activeProfile={activeProfile}
                  onOpenAdminSettings={() => onSelectSection('cameras')}
                />
              ),
              devices: (
                <NetworkDevicesView
                  devices={snapshot.devices}
                  scanSubnet={snapshot.scan.subnet}
                  scanLocalIp={snapshot.scan.localIp}
                  hiddenCategories={settings?.dashboardPrefs?.hiddenDeviceCategories ?? []}
                  onWakeOnLan={onWakeOnLan}
                  onToggleTrust={onToggleTrust}
                  onUpdateDevice={onUpdateDevice}
                  onToggleHiddenCategory={onToggleHiddenDeviceCategory}
                />
              ),
              services: (
                <ServicesDashboardsView
                  services={snapshot.services}
                  hiddenServiceIds={hiddenServiceIds}
                  isAdmin={true}
                  onToggleServiceVisibility={onToggleServiceVisibility}
                  onPinService={onPinService}
                  onOpenInApp={onOpenInApp}
                />
              ),
              automations: (
                <AutomationsView
                  rules={snapshot.automations}
                  logs={snapshot.automationLogs}
                  smartHome={snapshot.smartHome}
                  devices={snapshot.devices}
                  onSaveRules={onSaveRules}
                  onRunRule={onRunRule}
                />
              ),
              logs: <AdminLogsView />,
            }}
          />
        </div>
      )}

      {/* Sicherheit: Admin-Passwort, Admin-PIN und automatischer Logout */}
      {target.tab === 'security' && (
        <div className="space-y-5">
          <SettingsView
            smartHomeRooms={smartHomeRooms}
            allSmartHomeRooms={allSmartHomeRooms}
            smartHomeEntities={snapshot.smartHome}
            smartHomeScenes={snapshot.hueScenes}
            profiles={profiles}
            onSaveSettings={onSaveSettings}
            onBringSettingsChanged={onBringSettingsChanged}
            onUpdateAppearance={onUpdateAppearance}
            onEnterSleepMode={onEnterSleepMode}
            onOpenRestartDialog={onOpenRestartDialog}
            groups={ADMIN_TAB_GROUPS.security}
            openGroup={target.group}
            groupBadges={{
              cameras: settings?.cameras?.cameras?.length ?? 0,
              devices: snapshot.stats.totalDevices,
              services: snapshot.services.length,
              automations: activeAutomations,
            }}
            groupExtras={{
              cameras: (
                <CamerasView
                  isAdmin={true}
                  activeProfile={activeProfile}
                  onOpenAdminSettings={() => onSelectSection('cameras')}
                />
              ),
              devices: (
                <NetworkDevicesView
                  devices={snapshot.devices}
                  scanSubnet={snapshot.scan.subnet}
                  scanLocalIp={snapshot.scan.localIp}
                  hiddenCategories={settings?.dashboardPrefs?.hiddenDeviceCategories ?? []}
                  onWakeOnLan={onWakeOnLan}
                  onToggleTrust={onToggleTrust}
                  onUpdateDevice={onUpdateDevice}
                  onToggleHiddenCategory={onToggleHiddenDeviceCategory}
                />
              ),
              services: (
                <ServicesDashboardsView
                  services={snapshot.services}
                  hiddenServiceIds={hiddenServiceIds}
                  isAdmin={true}
                  onToggleServiceVisibility={onToggleServiceVisibility}
                  onPinService={onPinService}
                  onOpenInApp={onOpenInApp}
                />
              ),
              automations: (
                <AutomationsView
                  rules={snapshot.automations}
                  logs={snapshot.automationLogs}
                  smartHome={snapshot.smartHome}
                  devices={snapshot.devices}
                  onSaveRules={onSaveRules}
                  onRunRule={onRunRule}
                />
              ),
              logs: <AdminLogsView />,
            }}
          />
        </div>
      )}
    </div>
  );
}
