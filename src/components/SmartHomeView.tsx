import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BatteryLow,
  Blinds,
  Check,
  ChevronDown,
  Cpu,
  Flame,
  Home,
  LayoutGrid,
  Lightbulb,
  Lock,
  Palette,
  Power,
  Radio,
  Search,
  SlidersHorizontal,
  Sparkles,
  Speaker,
  Sun,
  Thermometer,
  ToggleLeft,
  Video,
  WifiOff,
  Wrench,
  Zap,
} from 'lucide-react';
import type {
  FamilyProfile,
  HueScene,
  SmartHomeActionRequest,
  SmartHomeDomain,
  SmartHomeEntity,
  TelemetryPoint,
} from '@shared/types';
import { Sparkline } from './Sparkline';
import { HuePairingWidget } from './HuePairingWidget';
import { ThermostatDial } from './ThermostatDial';
import { HeatingControl } from './HeatingControl';
import { CommitSlider } from './CommitSlider';
import { LightColorControls } from './LightColorControls';
import { DeviceValueBadges } from './DeviceValueBadges';
import {
  CONTINUOUS_ACTIONS,
  createControlStore,
  groupBrightness,
  patchFor,
  sceneLights,
} from '../smartHomeControls';
import { climateState } from '../climate';
import { readableDeviceName } from '@shared/deviceName';
import { deviceBatteries, unreachableDevices } from '@shared/deviceHealth';
import { CamerasView } from './CamerasView';
import { ScenePopover } from './ScenePopover';
import { resolveRooms } from '@shared/roomName';
import { useI18n } from '../i18n';
import { useLayoutConfig } from '../context/LayoutConfigContext';
import { ToolbarDrawerPortal, useToolbarDrawer } from '../context/ToolbarDrawerContext';
import { PagedGrid } from './shells/PagedGrid';

export type SmartHomeDrillView =
  | { kind: 'overview' }
  | { kind: 'hue' }
  | { kind: 'heating' }
  | { kind: 'cameras' }
  | { kind: 'system'; source: string }
  | { kind: 'room'; room: string }
  | { kind: 'maintenance' }
  | { kind: 'all' };

interface SmartHomeViewProps {
  entities: SmartHomeEntity[];
  hueScenes?: HueScene[];
  /** Admin center: system room -> shown room (settings.dashboardPrefs.roomNameAliases) */
  roomAliases?: Record<string, string>;
  /** Admin center: devices without a room -> room (settings.roomlessDeviceRooms) */
  roomlessRooms?: Record<string, string>;
  history: TelemetryPoint[];
  initialDrill?: SmartHomeDrillView | null;
  isAdmin?: boolean;
  activeProfile?: FamilyProfile | null;
  accessibleCamerasCount?: number;
  onOpenCameraAdminSettings?: () => void;
  /** The senders resolve to false if nothing was changed; the control then shows the server value again. */
  onAction: (id: string, action: SmartHomeActionRequest) => void | Promise<boolean | void>;
  onRoomLights: (room: string, state: 'on' | 'off', brightness?: number) => void | Promise<boolean | void>;
  onActivateScene?: (sceneId: string, groupId?: string) => void;
  onSceneBrightness?: (sceneId: string, brightness: number) => void | Promise<boolean | void>;
  onBatteryReplaced?: (entityId: string, replaced: boolean) => void | Promise<void>;
}

const isRecent = (at: unknown) => typeof at === 'string' && Date.now() - Date.parse(at) < 24 * 60 * 60 * 1000;

const SYSTEM_LABELS: Record<string, string> = {
  hue: 'Philips Hue',
  bosch: 'Bosch Smart Home',
  home_assistant: 'Home Assistant',
  shelly: 'Shelly',
  tasmota: 'Tasmota',
  esphome: 'ESPHome',
  zigbee2mqtt: 'Zigbee2MQTT',
  matter: 'Matter / HAP',
  mdns: 'LAN mDNS',
  ssdp: 'LAN SSDP',
};

function domainLabel(domain: string, lang: 'de' | 'en'): string {
  const map: Record<string, { de: string; en: string }> = {
    ALL: { de: 'Alle', en: 'All' },
    light: { de: 'Lichter', en: 'Lights' },
    climate: { de: 'Heizung & Klima', en: 'Climate' },
    switch: { de: 'Schalter', en: 'Switches' },
    cover: { de: 'Rollläden', en: 'Covers' },
    lock: { de: 'Schlösser', en: 'Locks' },
    media_player: { de: 'Medien', en: 'Media' },
    sensor: { de: 'Sensoren', en: 'Sensors' },
    binary_sensor: { de: 'Kontakte', en: 'Contacts' },
    energy: { de: 'Energie', en: 'Energy' },
    hub: { de: 'Bridges / Hubs', en: 'Bridges / Hubs' },
  };
  return map[domain]?.[lang] ?? domain;
}

function DomainIcon({ domain, className = 'h-4 w-4' }: { domain: SmartHomeDomain; className?: string }) {
  switch (domain) {
    case 'light':
      return <Lightbulb className={`${className} text-amber-400`} />;
    case 'switch':
      return <ToggleLeft className={`${className} text-emerald-400`} />;
    case 'climate':
      return <Flame className={`${className} text-orange-400`} />;
    case 'energy':
      return <Zap className={`${className} text-yellow-400`} />;
    case 'sensor':
      return <Thermometer className={`${className} text-cyan-400`} />;
    case 'cover':
      return <Blinds className={`${className} text-indigo-400`} />;
    case 'lock':
      return <Lock className={`${className} text-rose-400`} />;
    case 'media_player':
      return <Speaker className={`${className} text-violet-400`} />;
    case 'binary_sensor':
      return <Activity className={`${className} text-sky-400`} />;
    default:
      return <Radio className={`${className} text-slate-400`} />;
  }
}

export function SmartHomeView({
  entities: serverEntities,
  hueScenes: serverScenes = [],
  roomAliases,
  roomlessRooms,
  history,
  initialDrill,
  isAdmin = false,
  activeProfile = null,
  accessibleCamerasCount = 0,
  onOpenCameraAdminSettings,
  onAction,
  onRoomLights,
  onActivateScene,
  onSceneBrightness,
  onBatteryReplaced,
}: SmartHomeViewProps) {
  const { lang } = useI18n();
  const { drawer: layoutDrawer } = useLayoutConfig();
  const toolbarDrawer = useToolbarDrawer();
  const isCardTabs = Boolean(toolbarDrawer?.isCardTabs);
  // What is shown: the server snapshot with the changes that are still on their way
  const [controls] = useState(() => createControlStore());
  const controlVersion = useSyncExternalStore(controls.subscribe, controls.getVersion);
  // Admin aliases, Hue/Bosch spellings of one room and roomless devices: one room list for the whole view
  const placed = useMemo(
    () => resolveRooms(serverEntities, serverScenes, { aliases: roomAliases, roomless: roomlessRooms }),
    [serverEntities, serverScenes, roomAliases, roomlessRooms]
  );
  const hueScenes = placed.scenes;
  const entities = useMemo(() => controls.apply(placed.entities), [controls, placed.entities, controlVersion]);
  useEffect(() => () => controls.commitAll(), [controls]);
  const [drill, setDrill] = useState<SmartHomeDrillView>(() => initialDrill ?? { kind: 'overview' });
  const [search, setSearch] = useState('');
  const [selectedDomain, setSelectedDomain] = useState<string>('ALL');
  const [selectedSource, setSelectedSource] = useState<string>('ALL');
  const [onlyControllable, setOnlyControllable] = useState(true);
  const [expandedLightIds, setExpandedLightIds] = useState<Record<string, boolean>>({});
  const [openRooms, setOpenRooms] = useState<Record<string, boolean>>({});
  const [activatedSceneId, setActivatedSceneId] = useState<string | null>(null);
  const [roomSceneId, setRoomSceneId] = useState<Record<string, string>>({});
  const [showHuePair, setShowHuePair] = useState(false);
  const [maintSection, setMaintSection] = useState<'all' | 'energy' | 'battery' | 'offline'>('all');
  const [showAllBatteries, setShowAllBatteries] = useState(false);
  const [kwhPriceCents, setKwhPriceCents] = useState(34);

  useEffect(() => {
    if (drill.kind === 'cameras' && accessibleCamerasCount === 0) {
      setDrill({ kind: 'overview' });
    }
  }, [drill.kind, accessibleCamerasCount]);

  useEffect(() => {
    if (!initialDrill) return;
    setDrill(initialDrill);
    if (initialDrill.kind === 'system') {
      setSelectedSource(initialDrill.source);
      setOnlyControllable(false);
    }
  }, [initialDrill]);

  const toggleLightDetails = (id: string) => {
    setExpandedLightIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  // ── Optimistic controls ──────────────────────────────────────────────────
  const act = (entity: SmartHomeEntity, request: SmartHomeActionRequest) => {
    let req = request;
    // An explicit on/off can be replaced by a newer tap; "toggle" cannot
    if (req.action === 'toggle' && (entity.domain === 'light' || entity.domain === 'switch')) {
      if (entity.state === 'on' || entity.state === 'off') {
        req = { action: entity.state === 'on' ? 'turn_off' : 'turn_on' };
      }
    }
    const kind =
      req.action === 'turn_on' || req.action === 'turn_off'
        ? 'power'
        : req.action === 'toggle'
          ? `toggle:${controls.getVersion()}`
          : req.action;
    controls.change({
      slot: `${entity.id}:${kind}`,
      lane: entity.id,
      patches: [patchFor(entity, req)],
      immediate: !CONTINUOUS_ACTIONS.has(req.action),
      send: async () => (await onAction(entity.id, req)) !== false,
    });
  };
  const actById = (id: string, request: SmartHomeActionRequest) => {
    const entity = entities.find((e) => e.id === id);
    if (entity) act(entity, request);
  };
  const commit = (id: string, action: SmartHomeActionRequest['action']) => controls.commit(`${id}:${action}`);

  const lightsOfRoom = (room: string) =>
    entities.filter((e) => e.controllable && e.domain === 'light' && (room === 'ALL' || e.room === room));

  const setRoomPower = (room: string, state: 'on' | 'off') => {
    controls.change({
      slot: `room:${room}:power`,
      lane: `room:${room}`,
      patches: lightsOfRoom(room).map((l) => ({ id: l.id, state })),
      immediate: true,
      send: async () => (await onRoomLights(room, state)) !== false,
    });
  };

  const dimRoom = (room: string, brightness: number) => {
    controls.change({
      slot: `room:${room}:brightness`,
      lane: `room:${room}`,
      patches: lightsOfRoom(room).map((l) => ({ id: l.id, state: 'on', numericValue: brightness })),
      send: async () => (await onRoomLights(room, 'on', brightness)) !== false,
    });
  };

  const lightsOfScene = (scene: HueScene) => sceneLights(entities, scene.lights).filter((l) => l.controllable);

  const dimScene = (scene: HueScene, brightness: number) => {
    controls.change({
      slot: `scene:${scene.id}:brightness`,
      lane: `scene:${scene.id}`,
      patches: lightsOfScene(scene).map((l) => ({ id: l.id, state: 'on', numericValue: brightness })),
      send: async () => (await onSceneBrightness?.(scene.id, brightness)) !== false,
    });
  };

  const triggerScene = (sceneId: string, groupId?: string) => {
    const scene = hueScenes.find((s) => s.id === sceneId);
    // The scene sets these lamps anew, so nothing held for them may cover it
    if (scene) controls.release(lightsOfScene(scene).map((l) => l.id));
    onActivateScene?.(sceneId, groupId);
    setActivatedSceneId(sceneId);
    setTimeout(() => setActivatedSceneId((cur) => (cur === sceneId ? null : cur)), 1600);
  };

  // ── Aggregated KPIs ────────────────────────────────────────────────────────
  const summaryStats = useMemo(() => {
    const lights = entities.filter((e) => e.domain === 'light' && e.controllable);
    const lightsOn = lights.filter((e) => e.state === 'on').length;
    const temps = entities
      .filter((e) => e.unit === '°C' && typeof e.numericValue === 'number' && Number.isFinite(e.numericValue))
      .map((e) => e.numericValue as number);
    const avgTemp = temps.length > 0 ? Number((temps.reduce((a, b) => a + b, 0) / temps.length).toFixed(1)) : null;
    const controllableCount = entities.filter((e) => e.controllable).length;
    return {
      totalLights: lights.length,
      lightsOn,
      avgTemp,
      controllableCount,
    };
  }, [entities]);

  // ── Maintenance Analysis ───────────────────────────────────────────────────
  const maintenanceData = useMemo(() => {
    type Bucket = {
      room: string;
      batteries: Array<{ entity: SmartHomeEntity; batteryPct: number; isLow: boolean }>;
      unreachable: SmartHomeEntity[];
    };
    const byRoom = new Map<string, Bucket>();
    const bucketOf = (entity: SmartHomeEntity): Bucket => {
      const room = entity.room || (lang === 'de' ? 'Allgemein' : 'General');
      const bucket = byRoom.get(room) ?? { room, batteries: [], unreachable: [] };
      byRoom.set(room, bucket);
      return bucket;
    };

    // Both lists hold one entry per physical device, not per reading
    let totalIssues = 0;
    let totalBatteryCount = 0;
    let totalOfflineCount = 0;
    for (const { entity, batteryPct } of deviceBatteries(entities)) {
      const isLow = batteryPct <= 30;
      bucketOf(entity).batteries.push({ entity, batteryPct, isLow });
      totalBatteryCount += 1;
      if (isLow) totalIssues += 1;
    }
    for (const entity of unreachableDevices(entities)) {
      bucketOf(entity).unreachable.push(entity);
      totalOfflineCount += 1;
      totalIssues += 1;
    }

    const rooms = Array.from(byRoom.values())
      .sort((a, b) => a.room.localeCompare(b.room))
      .map((r) => ({
        ...r,
        batteries: r.batteries.sort((a, b) => a.batteryPct - b.batteryPct),
        unreachable: r.unreachable.sort((a, b) => a.name.localeCompare(b.name)),
      }));

    return { rooms, totalIssues, totalBatteryCount, totalOfflineCount };
  }, [entities, lang]);

  // ── Energy Analysis ────────────────────────────────────────────────────────
  const energyData = useMemo(() => {
    interface EnergyItem {
      entity: SmartHomeEntity;
      powerW?: number;
      energyKwh?: number;
      voltageV?: number;
      currentA?: number;
      isSolar: boolean;
    }

    const items: EnergyItem[] = [];
    let totalDrawW = 0;
    let totalSolarW = 0;
    let totalKwh = 0;

    for (const e of entities) {
      let powerW: number | undefined;
      let energyKwh: number | undefined;
      let voltageV: number | undefined;
      let currentA: number | undefined;

      if (e.unit === 'W' && typeof e.numericValue === 'number') powerW = e.numericValue;
      if (e.unit === 'kWh' && typeof e.numericValue === 'number') energyKwh = e.numericValue;
      if (e.unit === 'V' && typeof e.numericValue === 'number') voltageV = e.numericValue;
      if (e.unit === 'A' && typeof e.numericValue === 'number') currentA = e.numericValue;

      if (typeof e.attributes.power === 'number') powerW ??= e.attributes.power;
      if (typeof e.attributes.powerW === 'number') powerW ??= e.attributes.powerW;
      if (typeof e.attributes.currentPower === 'number') powerW ??= e.attributes.currentPower;
      if (typeof e.attributes.energy === 'number') energyKwh ??= e.attributes.energy;
      if (typeof e.attributes.energyKwh === 'number') energyKwh ??= e.attributes.energyKwh;
      if (typeof e.attributes.totalEnergy === 'number') energyKwh ??= e.attributes.totalEnergy;
      if (typeof e.attributes.voltage === 'number') voltageV ??= e.attributes.voltage;
      if (typeof e.attributes.current === 'number') currentA ??= e.attributes.current;

      const isSolar = /solar|pv|inverter|balkon|einspeis/i.test(`${e.name} ${e.entityId ?? ''}`);

      if (
        e.domain === 'energy' ||
        powerW !== undefined ||
        energyKwh !== undefined ||
        voltageV !== undefined
      ) {
        items.push({ entity: e, powerW, energyKwh, voltageV, currentA, isSolar });
        if (powerW !== undefined) {
          if (isSolar) totalSolarW += powerW;
          else totalDrawW += powerW;
        }
        if (energyKwh !== undefined) totalKwh += energyKwh;
      }
    }

    const byRoom = new Map<string, EnergyItem[]>();
    for (const it of items) {
      const rm = it.entity.room || (lang === 'de' ? 'Allgemein' : 'General');
      const arr = byRoom.get(rm) ?? [];
      arr.push(it);
      byRoom.set(rm, arr);
    }
    const grouped = Array.from(byRoom.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([room, list]) => ({
        room,
        items: list.sort((a, b) => (b.powerW ?? 0) - (a.powerW ?? 0)),
        roomPowerW: Number(list.reduce((s, x) => s + (x.isSolar ? 0 : (x.powerW ?? 0)), 0).toFixed(1)),
        roomKwh: Number(list.reduce((s, x) => s + (x.energyKwh ?? 0), 0).toFixed(2)),
      }));

    const topConsumers = items
      .filter((x) => !x.isSolar && (x.powerW ?? 0) > 0)
      .sort((a, b) => (b.powerW ?? 0) - (a.powerW ?? 0))
      .slice(0, 6);

    return {
      totalDrawW: Number(totalDrawW.toFixed(1)),
      totalSolarW: Number(totalSolarW.toFixed(1)),
      netW: Number((totalSolarW - totalDrawW).toFixed(1)),
      totalKwh: Number(totalKwh.toFixed(2)),
      count: items.length,
      grouped,
      topConsumers,
    };
  }, [entities, lang]);

  const hasHueLights = useMemo(
    () => entities.some((e) => e.source === 'hue' && e.domain === 'light'),
    [entities]
  );
  const detectedHueHub = useMemo(
    () => entities.find((e) => e.source === 'hue' && e.domain === 'hub'),
    [entities]
  );

  const systemGroups = useMemo(() => {
    const map = new Map<string, SmartHomeEntity[]>();
    for (const e of entities) {
      const list = map.get(e.source) ?? [];
      list.push(e);
      map.set(e.source, list);
    }
    return Array.from(map.entries()).sort((a, b) => b[1].length - a[1].length);
  }, [entities]);

  // ── Room Tiles (Rooms with controllable devices first, clean summary) ──────
  const roomTiles = useMemo(() => {
    const map = new Map<string, SmartHomeEntity[]>();
    for (const e of entities) {
      const room = e.room || (lang === 'de' ? 'Allgemein' : 'General');
      const list = map.get(room) ?? [];
      list.push(e);
      map.set(room, list);
    }
    return Array.from(map.entries())
      .map(([room, list]) => {
        const lights = list.filter((e) => e.domain === 'light' && e.controllable);
        const lightsOn = lights.filter((e) => e.state === 'on');
        const avgBrightness =
          lightsOn.length > 0
            ? Math.round(
                lightsOn.reduce((sum, l) => sum + (typeof l.numericValue === 'number' ? l.numericValue : 100), 0) /
                  lightsOn.length
              )
            : 0;
        const climates = list.filter((e) => e.domain === 'climate' && e.controllable);
        const measured = climates.map((c) => climateState(c).currentTemp).find((t) => t !== undefined);
        const sensor = list.find((e) => e.domain !== 'climate' && e.unit === '°C' && typeof e.numericValue === 'number');
        const controllableCount = list.filter((e) => e.controllable).length;
        const activeCount = list.filter(
          (e) => e.controllable && (e.state === 'on' || e.state === 'open' || e.state === 'heat')
        ).length;
        return {
          room,
          count: list.length,
          controllableCount,
          lightsCount: lights.length,
          lightsOnCount: lightsOn.length,
          avgBrightness,
          climates,
          tempValue: measured ?? sensor?.numericValue,
          activeCount,
        };
      })
      .sort((a, b) => {
        // Rooms with lights/controllable devices first, then alphabetical
        const aScore = a.lightsCount > 0 ? 2 : a.controllableCount > 0 ? 1 : 0;
        const bScore = b.lightsCount > 0 ? 2 : b.controllableCount > 0 ? 1 : 0;
        if (bScore !== aScore) return bScore - aScore;
        return a.room.localeCompare(b.room);
      });
  }, [entities, lang]);

  const domains = useMemo(
    () => ['ALL', ...Array.from(new Set(entities.map((e) => e.domain))).sort()],
    [entities]
  );

  const controllableLights = entities.filter((e) => e.controllable && e.domain === 'light');
  const thermostats = entities
    .filter((e) => e.controllable && e.domain === 'climate')
    .sort((a, b) => a.room.localeCompare(b.room));
  // Scenes without a room are listed last under "All Rooms"
  const hueRooms = Array.from(
    new Set([...controllableLights.map((l) => l.room), ...hueScenes.map((s) => s.room ?? '')])
  ).sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)));

  const powerSeries = history.map((h) => h.powerDrawW);
  const tempSeries = history.map((h) => h.indoorTempC).filter((v): v is number => typeof v === 'number');

  // ── Shared Clean Entity Cards (Compact, Progressive Disclosure) ────────────
  const renderLightCard = (entity: SmartHomeEntity) => {
    const isUnreachable = entity.attributes.reachable === false;
    const isOn = entity.state === 'on';
    const brightness = entity.numericValue ?? (isOn ? 100 : 0);
    const hasColorExtras = Boolean(entity.attributes.supportsColorTemp || entity.attributes.supportsColor);
    const expanded = Boolean(expandedLightIds[entity.id]);

    return (
      <div
        key={entity.id}
        className={`np-card rounded-2xl p-3.5 transition ${
          isOn ? 'border-amber-500/40 bg-amber-500/[0.04]' : ''
        }`}
      >
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                isOn
                  ? 'border-amber-400/40 bg-amber-500/15 text-amber-300'
                  : 'border-slate-800 bg-slate-950 text-slate-500'
              }`}
            >
              <Lightbulb className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-white">{entity.name}</div>
              <div className="flex items-center gap-1.5 truncate text-[11px] text-slate-400">
                <span>
                  {isOn ? `${brightness}%` : lang === 'de' ? 'Aus' : 'Off'} ·{' '}
                  {SYSTEM_LABELS[entity.source] ?? entity.source}
                </span>
                {isUnreachable && (
                  <span
                    className="inline-flex items-center gap-0.5 text-rose-400"
                    title={lang === 'de' ? 'Lampe momentan nicht erreichbar (evtl. stromlos)' : 'Light currently unreachable'}
                  >
                    · <WifiOff className="h-3 w-3" /> {lang === 'de' ? 'Offline' : 'Offline'}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {hasColorExtras && (
              <button
                type="button"
                onClick={() => toggleLightDetails(entity.id)}
                title={lang === 'de' ? 'Farbe & Farbtemperatur' : 'Color & Temperature'}
                aria-expanded={expanded}
                className={`flex h-[44px] w-[44px] items-center justify-center rounded-lg border transition ${
                  expanded
                    ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                }`}
              >
                <Palette className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => act(entity, { action: 'toggle' })}
              className={`inline-flex min-h-[44px] items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                isOn
                  ? 'border-amber-400/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                  : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Power className="h-3.5 w-3.5" />
              <span>{isOn ? (lang === 'de' ? 'An' : 'On') : lang === 'de' ? 'Aus' : 'Off'}</span>
            </button>
          </div>
        </div>

        {/* Always-handy slim brightness slider */}
        <div className="mt-3 flex items-center gap-2.5">
          <Sun className="h-3.5 w-3.5 shrink-0 text-slate-500" />
          <CommitSlider
            label={`${lang === 'de' ? 'Helligkeit' : 'Brightness'} ${entity.name}`}
            min={0}
            max={100}
            value={brightness}
            onChange={(value) => act(entity, { action: 'set_brightness', value })}
            onCommit={() => commit(entity.id, 'set_brightness')}
            className="accent-amber-400"
          />
          <span className="w-9 text-right font-mono text-[11px] text-slate-300 tabular-nums">
            {brightness}%
          </span>
        </div>

        {/* Controls follow the lamp's capabilities: colour wheel, white spectrum slider; opened with the palette button */}
        {expanded && hasColorExtras && (
          <div className="mt-3 border-t border-slate-800/80 pt-3">
            <LightColorControls
              entity={entity}
              lang={lang === 'de' ? 'de' : 'en'}
              onChange={(request) => act(entity, request)}
              onCommit={(action) => commit(entity.id, action)}
            />
          </div>
        )}      </div>
    );
  };

  const renderControllableOtherCard = (entity: SmartHomeEntity) => {
    const isActive = entity.state === 'on' || entity.state === 'open' || entity.state === 'heat';
    return (
      <div
        key={entity.id}
        className={`np-card rounded-2xl p-3.5 transition ${isActive ? 'border-emerald-500/40' : ''}`}
      >
        <div className="flex items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-800 bg-slate-950">
              <DomainIcon domain={entity.domain} />
            </div>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-white">{entity.name}</div>
              <div className="truncate text-[11px] text-slate-400">
                {entity.room} · {SYSTEM_LABELS[entity.source] ?? entity.source}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => act(entity, { action: 'toggle' })}
            className={`inline-flex shrink-0 items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              isActive
                ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
                : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Power className="h-3.5 w-3.5" />
            <span className="uppercase">{entity.state}</span>
          </button>
        </div>

        {entity.domain === 'cover' && (
          <div className="mt-3 flex items-center gap-2.5">
            <Blinds className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
            <CommitSlider
              label={`${lang === 'de' ? 'Position' : 'Position'} ${entity.name}`}
              min={0}
              max={100}
              value={entity.numericValue ?? 0}
              onChange={(value) => act(entity, { action: 'set_position', value })}
              onCommit={() => commit(entity.id, 'set_position')}
              className="accent-indigo-400"
            />
            <span className="w-9 text-right font-mono text-[11px] text-slate-300 tabular-nums">
              {entity.numericValue ?? 0}%
            </span>
          </div>
        )}
        <DeviceValueBadges entity={entity} className="mt-2" />
      </div>
    );
  };

  const renderSensorChip = (entity: SmartHomeEntity) => (
    <div
      key={entity.id}
      className="flex items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-950/60 px-3 py-2"
    >
      <div className="flex min-w-0 items-center gap-2">
        <DomainIcon domain={entity.domain} className="h-3.5 w-3.5 shrink-0" />
        <div className="min-w-0">
          <div className="truncate text-xs font-medium text-slate-200">{entity.name}</div>
          <div className="truncate text-[10px] text-slate-500">
            {drill.kind === 'room' ? SYSTEM_LABELS[entity.source] ?? entity.source : entity.room}
          </div>
        </div>
      </div>
      <span className="shrink-0 rounded-lg bg-slate-900 px-2 py-0.5 font-mono text-xs font-semibold text-cyan-300 tabular-nums">
        {entity.state}
        {entity.unit ? ` ${entity.unit}` : ''}
      </span>
    </div>
  );

  const renderHubCard = (entity: SmartHomeEntity) => {
    const isOnline = String(entity.state ?? '').toLowerCase() === 'online';
    const managedCount =
      typeof entity.attributes.managedDevices === 'number'
        ? entity.attributes.managedDevices
        : entities.filter((e) => e.source === entity.source && e.domain !== 'hub').length;
    return (
      <div
        key={entity.id}
        className={`np-card flex items-center justify-between gap-3 rounded-2xl p-4 transition ${
          isOnline ? 'border-cyan-500/30' : 'border-rose-500/35'
        }`}
      >
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-800 bg-slate-950">
            {entity.source === 'hue' ? (
              <Lightbulb className="h-5 w-5 text-amber-400" />
            ) : entity.source === 'bosch' ? (
              <Flame className="h-5 w-5 text-orange-400" />
            ) : (
              <Cpu className="h-5 w-5 text-cyan-400" />
            )}
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-white">{entity.name}</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
              <span>{SYSTEM_LABELS[entity.source] ?? entity.source}</span>
              {entity.deviceIp && <span className="font-mono text-slate-300">{entity.deviceIp}</span>}
              {managedCount > 0 && (
                <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                  {managedCount} {lang === 'de' ? 'Geräte' : 'devices'}
                </span>
              )}
            </div>
          </div>
        </div>
        <span
          className={`shrink-0 rounded-xl border px-2.5 py-1 text-[11px] font-semibold uppercase ${
            isOnline
              ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300'
              : 'border-rose-500/35 bg-rose-500/15 text-rose-300'
          }`}
        >
          {entity.state}
        </span>
      </div>
    );
  };

  const renderClimateCard = (entity: SmartHomeEntity) => (
    <div key={entity.id} className="np-card rounded-2xl p-4">
      <div className="mb-1 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-white">{entity.room}</div>
          <div className="truncate text-[11px] text-slate-400">
            {readableDeviceName(entity.name, entity.room) !== entity.room && `${entity.name} · `}
            {SYSTEM_LABELS[entity.source] ?? entity.source}
          </div>
        </div>
      </div>
      <ThermostatDial entity={entity} onAction={actById} onCommit={(action) => commit(entity.id, action)} />
    </div>
  );

  // "Szenen · N" pill for the header of a room card; the scenes open in a popover (a sheet on narrow screens)
  const renderScenePill = (room: string, roomName: string) => {
    const roomScenes = hueScenes.filter((sc) => (sc.room ?? '') === room);
    if (roomScenes.length === 0) return null;
    return (
      <ScenePopover
        scenes={roomScenes}
        selectedId={roomSceneId[room]}
        roomName={roomName}
        lang={lang === 'de' ? 'de' : 'en'}
        onPick={(sc) => {
          setRoomSceneId((prev) => ({ ...prev, [room]: sc.id }));
          triggerScene(sc.id, sc.groupId);
        }}
      />
    );
  };

  // ── Room light block (overview and light tab) ───────────────────────────
  // One slider per room: it dims the lamps of the chosen scene, without a scene the whole room
  const renderRoomLights = (room: string) => {
    const lights = lightsOfRoom(room);
    const scenes = hueScenes.filter((sc) => (sc.room ?? '') === room);
    const selected = scenes.find((sc) => sc.id === roomSceneId[room]);
    const sceneTargets = selected && onSceneBrightness ? lightsOfScene(selected) : [];
    const targets = sceneTargets.length > 0 ? sceneTargets : lights;
    const anyOn = lights.some((l) => l.state === 'on') || sceneTargets.some((l) => l.state === 'on');
    const brightness = groupBrightness(targets);
    const roomName = room || (lang === 'de' ? 'Alle Räume' : 'All Rooms');
    const dim = (value: number) =>
      selected && sceneTargets.length > 0 ? dimScene(selected, value) : dimRoom(room, value);
    const release = () =>
      controls.commit(
        selected && sceneTargets.length > 0 ? `scene:${selected.id}:brightness` : `room:${room}:brightness`
      );

    return (
      <div className="space-y-2">
        {(lights.length > 0 || sceneTargets.length > 0) && (
          <div className="flex min-h-[44px] items-center gap-2">
            {lights.length > 0 && (
              <button
                type="button"
                aria-pressed={anyOn}
                aria-label={
                  lang === 'de'
                    ? `Raumlicht ${roomName} ${anyOn ? 'ausschalten' : 'einschalten'}`
                    : `Turn ${anyOn ? 'off' : 'on'} lights in ${roomName}`
                }
                onClick={() => {
                  // Switched as a whole room, so the slider belongs to the room again
                  setRoomSceneId((prev) => ({ ...prev, [room]: '' }));
                  setRoomPower(room, anyOn ? 'off' : 'on');
                }}
                className={`flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-xl border transition ${
                  anyOn
                    ? 'border-amber-400/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                    : 'border-slate-700 bg-slate-900 text-slate-400 hover:bg-slate-800'
                }`}
              >
                <Power className="h-4 w-4" />
              </button>
            )}
            {anyOn ? (
              <>
                <CommitSlider
                  label={`${lang === 'de' ? 'Helligkeit Raum' : 'Room brightness'} ${roomName}`}
                  min={5}
                  max={100}
                  value={brightness}
                  onChange={dim}
                  onCommit={release}
                  className="accent-amber-400"
                />
                <span className="w-9 shrink-0 text-right font-mono text-[11px] text-amber-200 tabular-nums">
                  {brightness}%
                </span>
              </>
            ) : (
              <span className="text-xs text-slate-400">{lang === 'de' ? 'Licht aus' : 'Lights off'}</span>
            )}
          </div>
        )}
      </div>
    );
  };

  /** Folded part of a room card: single lamps (on/off) and whatever else can be switched there. */
  const renderRoomMore = (key: string, lamps: SmartHomeEntity[], others: SmartHomeEntity[], detailed = false) => {
    if (lamps.length === 0 && others.length === 0) return null;
    const open = Boolean(openRooms[key]);
    return (
      <div className="space-y-2 border-t border-slate-800/70 pt-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpenRooms((prev) => ({ ...prev, [key]: !prev[key] }))}
          className="flex min-h-[44px] w-full items-center justify-between gap-2 text-xs font-medium text-slate-400 hover:text-white"
        >
          <span>
            {lamps.length > 0
              ? lang === 'de'
                ? 'Einzelne Lampen'
                : 'Single lamps'
              : lang === 'de'
                ? 'Weitere Geräte'
                : 'More devices'}
          </span>
          <ChevronDown className={`h-4 w-4 transition ${open ? 'rotate-180' : ''}`} />
        </button>
        {open && (
          <>
            {lamps.length > 0 && (
              <div className={detailed ? 'space-y-2' : 'flex flex-wrap gap-1.5'}>
                {lamps.map((lamp) => {
                  const canColor = lamp.attributes.supportsColor === true || lamp.attributes.supportsColorTemp === true;
                  const chip = (
                    <button
                      type="button"
                      aria-pressed={lamp.state === 'on'}
                      onClick={() => act(lamp, { action: 'toggle' })}
                      className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium ${
                        lamp.state === 'on'
                          ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                          : 'border-slate-800 bg-slate-950 text-slate-400'
                      }`}
                    >
                      {lamp.attributes.reachable === false ? (
                        <WifiOff className="h-3.5 w-3.5 text-rose-400" />
                      ) : (
                        <Lightbulb className="h-3.5 w-3.5" />
                      )}
                      <span>{lamp.name}</span>
                    </button>
                  );
                  if (!detailed) return <span key={lamp.id}>{chip}</span>;
                  // Light tab: exactly the controls the lamp reports (dimmer, colour wheel, white spectrum)
                  const lampBrightness = lamp.numericValue ?? (lamp.state === 'on' ? 100 : 0);
                  return (
                    <div key={lamp.id} data-testid={`lamp-${lamp.id}`} className="space-y-2 rounded-xl border border-slate-800/80 bg-slate-950/40 p-2">
                      {chip}
                      {typeof lamp.numericValue === 'number' && (
                        <div className="flex min-h-[44px] items-center gap-2.5">
                          <Sun className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                          <CommitSlider
                            label={`${lang === 'de' ? 'Helligkeit' : 'Brightness'} ${lamp.name}`}
                            min={0}
                            max={100}
                            value={lampBrightness}
                            onChange={(value) => act(lamp, { action: 'set_brightness', value })}
                            onCommit={() => commit(lamp.id, 'set_brightness')}
                            className="accent-amber-400"
                          />
                          <span className="w-9 text-right font-mono text-[11px] text-slate-300 tabular-nums">{lampBrightness}%</span>
                        </div>
                      )}
                      {canColor && (
                        <LightColorControls
                          entity={lamp}
                          lang={lang === 'de' ? 'de' : 'en'}
                          onChange={(request) => act(lamp, request)}
                          onCommit={(action) => commit(lamp.id, action)}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {others.map(renderControllableOtherCard)}
          </>
        )}
      </div>
    );
  };

  // Helper to render any list of entities cleanly grouped by Lights / Climate / Other Controls / Hubs / Compact Sensors
  const renderGroupedEntities = (list: SmartHomeEntity[]) => {
    const lights = list.filter((e) => e.controllable && e.domain === 'light');
    const climates = list.filter((e) => e.controllable && e.domain === 'climate');
    const otherControllable = list.filter(
      (e) => e.controllable && e.domain !== 'light' && e.domain !== 'climate'
    );
    const hubs = list.filter((e) => !e.controllable && e.domain === 'hub');
    const sensors = list.filter((e) => !e.controllable && e.domain !== 'hub');

    if (list.length === 0) {
      return (
        <div className="rounded-2xl border border-dashed border-slate-800 p-10 text-center text-sm text-slate-400">
          {lang === 'de'
            ? 'Keine Geräte für den aktuellen Filter gefunden.'
            : 'No devices match the current filter.'}
        </div>
      );
    }

    return (
      <div className="space-y-6">
        {hubs.length > 0 && (
          <section className="space-y-2.5">
            <h3 className="flex items-center gap-2 text-xs font-semibold tracking-wider text-indigo-300 uppercase">
              <Cpu className="h-3.5 w-3.5" />
              <span>
                {lang === 'de' ? 'Bridges, Hubs & Controller' : 'Bridges, Hubs & Controllers'} ({hubs.length})
              </span>
            </h3>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {hubs.map(renderHubCard)}
            </div>
          </section>
        )}

        {lights.length > 0 && (
          <section className="space-y-2.5">
            <h3 className="flex items-center gap-2 text-xs font-semibold tracking-wider text-amber-300 uppercase">
              <Lightbulb className="h-3.5 w-3.5" />
              <span>
                {lang === 'de' ? 'Beleuchtung' : 'Lighting'} ({lights.filter((l) => l.state === 'on').length}/
                {lights.length})
              </span>
            </h3>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {lights.map(renderLightCard)}
            </div>
          </section>
        )}

        {climates.length > 0 && (
          <section className="space-y-2.5">
            <h3 className="flex items-center gap-2 text-xs font-semibold tracking-wider text-orange-300 uppercase">
              <Flame className="h-3.5 w-3.5" />
              <span>
                {lang === 'de' ? 'Heizung & Klima' : 'Climate & Heating'} ({climates.length})
              </span>
            </h3>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {climates.map(renderClimateCard)}
            </div>
          </section>
        )}

        {otherControllable.length > 0 && (
          <section className="space-y-2.5">
            <h3 className="flex items-center gap-2 text-xs font-semibold tracking-wider text-emerald-300 uppercase">
              <ToggleLeft className="h-3.5 w-3.5" />
              <span>
                {lang === 'de' ? 'Schalter, Rollläden & Geräte' : 'Switches, Covers & Devices'} (
                {otherControllable.length})
              </span>
            </h3>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {otherControllable.map(renderControllableOtherCard)}
            </div>
          </section>
        )}

        {sensors.length > 0 && (
          <section className="space-y-2.5">
            <h3 className="flex items-center gap-2 text-xs font-semibold tracking-wider text-cyan-300 uppercase">
              <Thermometer className="h-3.5 w-3.5" />
              <span>
                {lang === 'de' ? 'Sensoren & Messwerte' : 'Sensors & Telemetry'} ({sensors.length})
              </span>
            </h3>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {sensors.map(renderSensorChip)}
            </div>
          </section>
        )}
      </div>
    );
  };

  const PASSIVE_DOMAINS = new Set(['hub', 'sensor', 'binary_sensor', 'energy']);

  // Filtered entities for Devices/System view
  const filteredDevices = useMemo(() => {
    const q = search.trim().toLowerCase();
    const enforceControllable = onlyControllable && !PASSIVE_DOMAINS.has(selectedDomain);
    return entities.filter((e) => {
      if (accessibleCamerasCount === 0 && e.domain === 'camera') return false;
      if (enforceControllable && !e.controllable) return false;
      if (drill.kind === 'system' && e.source !== drill.source) return false;
      if (drill.kind === 'all' && selectedSource !== 'ALL' && e.source !== selectedSource) return false;
      if (selectedDomain !== 'ALL' && e.domain !== selectedDomain) return false;
      if (q && !`${e.name} ${e.room} ${e.source} ${e.deviceIp ?? ''}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [entities, drill, onlyControllable, selectedSource, selectedDomain, search]);

  const activeTopTab: 'rooms' | 'hue' | 'heating' | 'cameras' | 'devices' | 'maintenance' =
    drill.kind === 'hue' || drill.kind === 'heating'
      ? drill.kind
      : drill.kind === 'cameras'
        ? 'cameras'
        : drill.kind === 'maintenance'
          ? 'maintenance'
          : drill.kind === 'all' || drill.kind === 'system'
            ? 'devices'
            : 'rooms';

  const isPagedSmartHomeRooms = isCardTabs && !layoutDrawer && drill.kind === 'overview' && roomTiles.length > 0;

  return (
    <div className={isPagedSmartHomeRooms ? 'oh-paged-view' : 'space-y-3'}>
      {/* In card-tabs wandern globale Licht-Aktionen & Verbundene Systeme in das Rechts-Drawer */}
      {isCardTabs && (
        <ToolbarDrawerPortal title={lang === 'de' ? 'Smart Home & Systeme' : 'Smart Home & Systems'}>
          {summaryStats.totalLights > 0 && (
            <div className="oh-toolbar-drawer-section">
              <div className="oh-toolbar-drawer-label">{lang === 'de' ? 'Schnellaktionen' : 'Quick Actions'}</div>
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setRoomPower('ALL', 'off');
                    toolbarDrawer?.close();
                  }}
                  className="oh-shell-touch inline-flex w-full items-center justify-center gap-2 rounded-xl border border-rose-500/45 bg-rose-500/15 px-3 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25"
                >
                  <Power className="h-4 w-4" />
                  <span>{lang === 'de' ? 'Alle Lampen ausschalten' : 'Turn off all lights'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRoomPower('ALL', 'on');
                    toolbarDrawer?.close();
                  }}
                  className="oh-shell-touch inline-flex w-full items-center justify-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/20"
                >
                  <Lightbulb className="h-4 w-4" />
                  <span>{lang === 'de' ? 'Alle Lampen einschalten' : 'Turn on all lights'}</span>
                </button>
              </div>
            </div>
          )}

          {systemGroups.length > 0 && (
            <div className="oh-toolbar-drawer-section">
              <div className="oh-toolbar-drawer-label">{lang === 'de' ? 'Verbundene Systeme' : 'Connected Systems'}</div>
              <div className="flex flex-wrap gap-2">
                {systemGroups.map(([source, list]) => (
                  <button
                    key={source}
                    type="button"
                    onClick={() => {
                      setSelectedDomain('ALL');
                      setSelectedSource(source);
                      setOnlyControllable(false);
                      setSearch('');
                      setDrill({ kind: 'system', source });
                      toolbarDrawer?.close();
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-cyan-500/40 hover:text-white"
                  >
                    {source === 'hue' ? (
                      <Lightbulb className="h-3.5 w-3.5 text-amber-400" />
                    ) : source === 'bosch' ? (
                      <Flame className="h-3.5 w-3.5 text-orange-400" />
                    ) : (
                      <Cpu className="h-3.5 w-3.5 text-cyan-400" />
                    )}
                    <span>{SYSTEM_LABELS[source] ?? source}</span>
                    <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
                      {list.length}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </ToolbarDrawerPortal>
      )}

      {/* ── UNIFIED PERSISTENT HEADER: Sub-Tabs + Compact Live Status Strip ── */}
      <div className="np-card min-w-0 max-w-full rounded-2xl p-1.5 sm:p-2">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-1.5 sm:gap-2">
          {/* Smart Home tabs (always visible, never disappear on drill-down) */}
          <div className="flex min-w-0 flex-wrap items-center gap-1" role="tablist" aria-label="Smart Home Views">
            <button
              type="button"
              role="tab"
              aria-selected={activeTopTab === 'rooms'}
              onClick={() => setDrill({ kind: 'overview' })}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-2.5 py-1.5 sm:px-3 text-xs font-semibold transition ${
                activeTopTab === 'rooms'
                  ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                  : 'border-transparent text-slate-400 hover:bg-slate-900/70 hover:text-white'
              }`}
            >
              <Home className="hidden h-3.5 w-3.5 sm:block" />
              <span>{lang === 'de' ? 'Übersicht' : 'Overview'}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTopTab === 'hue'}
              onClick={() => setDrill({ kind: 'hue' })}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-2.5 py-1.5 sm:px-3 text-xs font-semibold transition ${
                activeTopTab === 'hue'
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                  : 'border-transparent text-slate-400 hover:bg-slate-900/70 hover:text-white'
              }`}
            >
              <Lightbulb className="hidden h-3.5 w-3.5 sm:block" />
              <span>{lang === 'de' ? 'Licht & Szenen' : 'Lights & Scenes'}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTopTab === 'heating'}
              onClick={() => setDrill({ kind: 'heating' })}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-2.5 py-1.5 sm:px-3 text-xs font-semibold transition ${
                activeTopTab === 'heating'
                  ? 'border-orange-500/50 bg-orange-500/15 text-orange-200'
                  : 'border-transparent text-slate-400 hover:bg-slate-900/70 hover:text-white'
              }`}
            >
              <Flame className="hidden h-3.5 w-3.5 sm:block" />
              <span>{lang === 'de' ? 'Heizung & Klima' : 'Heating & Climate'}</span>
            </button>

            {accessibleCamerasCount > 0 && (
              <button
                type="button"
                role="tab"
                aria-selected={activeTopTab === 'cameras'}
                onClick={() => setDrill({ kind: 'cameras' })}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-2.5 py-1.5 sm:px-3 text-xs font-semibold transition ${
                  activeTopTab === 'cameras'
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                    : 'border-transparent text-slate-400 hover:bg-slate-900/70 hover:text-white'
                }`}
              >
                <Video className="h-3.5 w-3.5" />
                <span>{lang === 'de' ? 'Kameras' : 'Cameras'}</span>
              </button>
            )}

            <button
              type="button"
              role="tab"
              aria-selected={activeTopTab === 'devices'}
              onClick={() => {
                setSelectedSource('ALL');
                setDrill({ kind: 'all' });
              }}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-2.5 py-1.5 sm:px-3 text-xs font-semibold transition ${
                activeTopTab === 'devices'
                  ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                  : 'border-transparent text-slate-400 hover:bg-slate-900/70 hover:text-white'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span>{lang === 'de' ? 'Geräte' : 'Devices'}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTopTab === 'maintenance'}
              onClick={() => setDrill({ kind: 'maintenance' })}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-2.5 py-1.5 sm:px-3 text-xs font-semibold transition ${
                activeTopTab === 'maintenance'
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                  : 'border-transparent text-slate-400 hover:bg-slate-900/70 hover:text-white'
              }`}
            >
              <Wrench className="h-3.5 w-3.5" />
              <span>{lang === 'de' ? 'Energie & Wartung' : 'Energy & Health'}</span>
            </button>
          </div>

          {/* Compact Live Status Pills + Clear "Turn off all lights" Button (in Card Board kompakt, damit 1-zeilig auf 1366px) */}
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
            {summaryStats.totalLights > 0 && (
              <>
                <div className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950/70 px-2.5 py-1.5">
                  <Lightbulb
                    className={`h-3.5 w-3.5 ${summaryStats.lightsOn > 0 ? 'text-amber-400' : 'text-slate-500'}`}
                  />
                  <span className="font-mono text-[11px] text-slate-200 tabular-nums">
                    {summaryStats.lightsOn}/{summaryStats.totalLights}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setRoomPower('ALL', 'off')}
                  title={lang === 'de' ? 'Alle Lampen ausschalten' : 'Turn off all lights'}
                  className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition active:scale-95 ${
                    summaryStats.lightsOn > 0
                      ? 'border-rose-500/45 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
                      : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-rose-500/40 hover:text-rose-200'
                  }`}
                >
                  <Power className="h-3.5 w-3.5 shrink-0" />
                  <span className="hidden 2xl:inline">
                    {lang === 'de' ? 'Alle Lampen ausschalten' : 'Turn off all lights'}
                  </span>
                  <span className="2xl:hidden">
                    {lang === 'de' ? 'Alle aus' : 'All off'}
                  </span>
                </button>
                {summaryStats.lightsOn === 0 && (
                  <button
                    type="button"
                    onClick={() => setRoomPower('ALL', 'on')}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/20"
                  >
                    <Lightbulb className="h-3.5 w-3.5 shrink-0" />
                    <span>{lang === 'de' ? 'Alle an' : 'All on'}</span>
                  </button>
                )}
              </>
            )}

            {summaryStats.avgTemp !== null && (
              <div className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 font-mono text-[11px] text-cyan-300 tabular-nums">
                <Thermometer className="h-3.5 w-3.5 shrink-0" />
                <span>Ø {summaryStats.avgTemp} °C</span>
              </div>
            )}

            {energyData.count > 0 && (
              <button
                type="button"
                onClick={() => {
                  setMaintSection('energy');
                  setDrill({ kind: 'maintenance' });
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 font-mono text-[11px] text-amber-300 tabular-nums hover:border-amber-500/40"
              >
                <Zap className="h-3.5 w-3.5 shrink-0" />
                <span>{energyData.totalDrawW} W</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── VIEW 1: ROOMS OVERVIEW (Clean, calm, room-first layout) ───────────── */}
      {drill.kind === 'overview' && (
        <div className={isPagedSmartHomeRooms ? 'oh-paged-view' : 'space-y-6'}>
          {!hasHueLights && isAdmin && (
            <div className="np-card rounded-2xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-xs">
                  <Lightbulb className="h-4 w-4 text-amber-400" />
                  <span className="text-slate-200">
                    {detectedHueHub
                      ? lang === 'de'
                        ? `Philips Hue Bridge erkannt (${detectedHueHub.deviceIp}). Zum Koppeln Link-Taste drücken.`
                        : `Philips Hue Bridge detected (${detectedHueHub.deviceIp}). Pair with the Link button.`
                      : lang === 'de'
                        ? 'Philips Hue Bridge im Heimnetz automatisch suchen & koppeln.'
                        : 'Auto-discover and pair a Philips Hue Bridge on your LAN.'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowHuePair((v) => !v)}
                  className="rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
                >
                  {showHuePair
                    ? lang === 'de'
                      ? 'Ausblenden'
                      : 'Hide'
                    : lang === 'de'
                      ? 'Hue koppeln'
                      : 'Pair Hue Bridge'}
                </button>
              </div>
              {showHuePair && (
                <div className="mt-3">
                  <HuePairingWidget
                    compact
                    bridgeIp={detectedHueHub?.deviceIp ?? ''}
                    apiKey=""
                    enabled={true}
                    onPaired={() => setShowHuePair(false)}
                  />
                </div>
              )}
            </div>
          )}

          {roomTiles.length === 0 ? (
            <div className="np-card rounded-3xl border border-dashed border-slate-800 p-10 text-center text-sm text-slate-400">
              {lang === 'de'
                ? 'Noch keine Smart-Home-Geräte verbunden. Konfiguriere Philips Hue, Bosch Smart Home oder Home Assistant in der Admin-Zentrale.'
                : 'No Smart Home devices connected yet. Configure Philips Hue, Bosch Smart Home, or Home Assistant in the Admin Center.'}
            </div>
          ) : (
            <PagedGrid
              items={roomTiles}
              getKey={(rt) => rt.room}
              enabled={isPagedSmartHomeRooms}
              minItemWidth={360}
              itemHeight={252}
              gap={10}
              minColumns={1}
              maxColumns={3}
              fallbackPerPage={6}
              fallbackColumns={3}
              fallbackGridClassName="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3"
              resetKey={drill.kind}
              lang={lang === 'de' ? 'de' : 'en'}
              ariaLabel={lang === 'de' ? 'Smart-Home-Räume' : 'Smart home rooms'}
              testId="smarthome-paged-grid"
              renderItem={(rt) => {
                const anyLightOn = rt.lightsOnCount > 0;
                const others = entities.filter(
                  (e) =>
                    (e.room || (lang === 'de' ? 'Allgemein' : 'General')) === rt.room &&
                    e.controllable &&
                    e.domain !== 'light' &&
                    e.domain !== 'climate'
                );
                const moreKey = `overview:${rt.room}`;
                const moreOpen = Boolean(openRooms[moreKey]);
                return (
                  <div
                    className={`np-card flex h-full min-w-0 max-w-full flex-col rounded-2xl p-2.5 ${
                      anyLightOn ? 'border-amber-500/35 bg-amber-500/[0.03]' : ''
                    }`}
                  >
                    <div
                      className={`flex min-w-0 flex-1 flex-col ${moreOpen ? 'overflow-y-auto' : 'overflow-hidden'}`}
                      data-testid="room-card-body"
                    >
                      <div className="flex min-h-[44px] min-w-0 items-center justify-between gap-1.5">
                        <div className="flex min-w-0 items-center gap-2">
                          <div
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                              anyLightOn
                                ? 'border-amber-400/40 bg-amber-500/15 text-amber-300'
                                : 'border-slate-800 bg-slate-950 text-cyan-400'
                            }`}
                          >
                            <Home className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <h3 className="truncate text-sm font-bold text-white" title={rt.room}>
                              {rt.room}
                            </h3>
                            <p className="truncate text-[11px] text-slate-400 tabular-nums">
                              {rt.lightsCount > 0
                                ? lang === 'de'
                                  ? `${rt.lightsOnCount} von ${rt.lightsCount} Lichtern an`
                                  : `${rt.lightsOnCount}/${rt.lightsCount} lights on`
                                : lang === 'de'
                                  ? `${rt.controllableCount} steuerbar · ${rt.count} gesamt`
                                  : `${rt.controllableCount} controllable · ${rt.count} total`}
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          {others.length > 0 && (
                            <button
                              type="button"
                              aria-expanded={moreOpen}
                              aria-label={
                                lang === 'de'
                                  ? `${others.length} weitere Geräte in ${rt.room}`
                                  : `${others.length} more devices in ${rt.room}`
                              }
                              title={lang === 'de' ? 'Weitere Geräte' : 'More devices'}
                              onClick={() => setOpenRooms((prev) => ({ ...prev, [moreKey]: !prev[moreKey] }))}
                              className={`inline-flex min-h-[44px] items-center gap-1 rounded-xl border px-2 text-[11px] font-semibold transition ${
                                moreOpen
                                  ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                                  : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-600'
                              }`}
                            >
                              <span>+{others.length}</span>
                              <ChevronDown className={`h-3.5 w-3.5 transition ${moreOpen ? 'rotate-180' : ''}`} />
                            </button>
                          )}
                          {renderScenePill(rt.room, rt.room)}
                          {typeof rt.tempValue === 'number' && (
                            <span className="rounded-lg border border-slate-800 bg-slate-950 px-1.5 py-1 font-mono text-xs font-semibold text-cyan-300 tabular-nums">
                              {rt.tempValue.toFixed(1)}°C
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Light: power, one brightness slider, scenes */}
                      {rt.lightsCount > 0 && (
                        <div className="mt-1.5 min-w-0 border-t border-slate-800/70 pt-1.5">{renderRoomLights(rt.room)}</div>
                      )}

                      {/* Heating and optional expanded extras sit at the bottom, so cards in one row line up */}
                      <div className="mt-auto min-w-0">
                        {rt.climates.length > 0 && (
                          <div className="mt-1.5 space-y-1.5 border-t border-slate-800/70 pt-1.5">
                            {rt.climates.map((climate) => (
                              <HeatingControl key={climate.id} entity={climate} onAction={actById} />
                            ))}
                          </div>
                        )}

                        {others.length > 0 && moreOpen && (
                          <div className="mt-1.5 space-y-1.5 border-t border-slate-800/70 pt-1.5">
                            {others.map(renderControllableOtherCard)}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              }}
            />
          )}

          {/* Compact Connected Systems Bar (in card-tabs im Rechts-Drawer) */}
          {systemGroups.length > 0 && !isCardTabs && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                {lang === 'de' ? 'Verbundene Systeme:' : 'Connected Systems:'}
              </span>
              {systemGroups.map(([source, list]) => (
                <button
                  key={source}
                  type="button"
                  onClick={() => {
                    setSelectedDomain('ALL');
                    setSelectedSource(source);
                    setOnlyControllable(false);
                    setSearch('');
                    setDrill({ kind: 'system', source });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-cyan-500/40 hover:text-white"
                >
                  {source === 'hue' ? (
                    <Lightbulb className="h-3.5 w-3.5 text-amber-400" />
                  ) : source === 'bosch' ? (
                    <Flame className="h-3.5 w-3.5 text-orange-400" />
                  ) : (
                    <Cpu className="h-3.5 w-3.5 text-cyan-400" />
                  )}
                  <span>{SYSTEM_LABELS[source] ?? source}</span>
                  <span className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
                    {list.length}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── VIEW 2: DEDICATED ROOM DETAIL (Grouped & Scoped to One Room) ──────── */}
      {drill.kind === 'room' && (() => {
        const roomEntities = entities.filter(
          (e) => (e.room || (lang === 'de' ? 'Allgemein' : 'General')) === drill.room
        );
        const roomLights = roomEntities.filter((e) => e.controllable && e.domain === 'light');
        const roomLightsOn = roomLights.filter((e) => e.state === 'on').length;
        const roomScenes = hueScenes.filter(
          (sc) => !sc.room || sc.room.toLowerCase() === drill.room.toLowerCase()
        );

        return (
          <div className="space-y-5">
            {/* Room Header Bar */}
            <div className="np-card space-y-3 rounded-2xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setDrill({ kind: 'overview' })}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>{lang === 'de' ? 'Alle Räume' : 'All Rooms'}</span>
                  </button>
                  <div>
                    <h2 className="text-base font-bold text-white">{drill.room}</h2>
                    <p className="text-xs text-slate-400">
                      {roomEntities.filter((e) => e.controllable).length}{' '}
                      {lang === 'de' ? 'steuerbare Geräte' : 'controllable'} · {roomEntities.length}{' '}
                      {lang === 'de' ? 'gesamt' : 'total'}
                    </p>
                  </div>
                </div>

                {roomLights.length > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setRoomPower(drill.room, 'on')}
                      className="rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
                    >
                      {lang === 'de' ? 'Alle Lichter an' : 'All Lights On'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRoomPower(drill.room, 'off')}
                      disabled={roomLightsOn === 0}
                      className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-slate-800 disabled:opacity-50"
                    >
                      {lang === 'de' ? 'Alle aus' : 'All Off'}
                    </button>
                  </div>
                )}
              </div>

              {/* Matching Scenes for this Room */}
              {roomScenes.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-800/70 pt-3">
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-300">
                    <Sparkles className="h-3.5 w-3.5" />
                    {lang === 'de' ? 'Szenen:' : 'Scenes:'}
                  </span>
                  {roomScenes.slice(0, 10).map((sc) => (
                    <button
                      key={sc.id}
                      type="button"
                      onClick={() => triggerScene(sc.id, sc.groupId)}
                      className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-xs font-medium transition ${
                        activatedSceneId === sc.id
                          ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200'
                          : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-amber-500/40 hover:text-amber-200'
                      }`}
                    >
                      {activatedSceneId === sc.id && <Check className="h-3 w-3" />}
                      <span>{sc.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {renderGroupedEntities(roomEntities)}
          </div>
        );
      })()}

      {/* ── VIEW 3: LIGHT & SCENES (one compact card per room) ────────────────── */}
      {drill.kind === 'hue' &&
        (hueRooms.length === 0 ? (
          <div className="np-card rounded-2xl border border-dashed border-slate-800 p-10 text-center text-sm text-slate-400">
            {lang === 'de' ? 'Keine Lampen oder Szenen gefunden.' : 'No lamps or scenes found.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {hueRooms.map((room) => {
              const lights = controllableLights.filter((l) => l.room === room);
              const lightsOn = lights.filter((l) => l.state === 'on').length;
              const title = room || (lang === 'de' ? 'Alle Räume' : 'All Rooms');
              return (
                <section key={room} aria-label={title} className="np-card min-w-0 space-y-2 rounded-2xl p-3">
                  <div className="flex min-h-[44px] items-center justify-between gap-2">
                    <h3 className="truncate text-sm font-bold text-white">{title}</h3>
                    <div className="flex shrink-0 items-center gap-2">
                      {lights.length > 0 && (
                        <span className="text-[11px] text-slate-400 tabular-nums">
                          {lang === 'de' ? `${lightsOn} von ${lights.length} an` : `${lightsOn}/${lights.length} on`}
                        </span>
                      )}
                      {renderScenePill(room, title)}
                    </div>
                  </div>
                  {renderRoomLights(room)}
                  {renderRoomMore(`light:${room}`, lights, [], true)}
                </section>
              );
            })}
          </div>
        ))}

      {/* ── VIEW 3a: HEATING (all thermostats) ─────────────────────────────────── */}
      {drill.kind === 'heating' &&
        (thermostats.length === 0 ? (
          <div className="np-card rounded-2xl border border-dashed border-slate-800 p-10 text-center text-sm text-slate-400">
            {lang === 'de' ? 'Keine Thermostate verbunden.' : 'No thermostats connected.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {thermostats.map(renderClimateCard)}
          </div>
        ))}

      {/* ── VIEW 3b: CAMERAS (Only shown when cameras are authorized for active user/admin) */}
      {drill.kind === 'cameras' && (
        <CamerasView
          isAdmin={isAdmin}
          activeProfile={activeProfile}
          onOpenAdminSettings={onOpenCameraAdminSettings}
        />
      )}

      {/* ── VIEW 4: ALL DEVICES / SYSTEM FILTER VIEW ──────────────────────────── */}
      {(drill.kind === 'all' || drill.kind === 'system') && (
        <div className="space-y-5">
          <div className="np-card space-y-3 rounded-2xl p-4">
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={
                    lang === 'de'
                      ? 'Gerät, Raum oder IP suchen…'
                      : 'Search device, room, or IP…'
                  }
                  className="w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pr-3 pl-9 text-xs text-slate-100 focus:border-cyan-500/50 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setOnlyControllable((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                    onlyControllable
                      ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>
                    {onlyControllable
                      ? lang === 'de'
                        ? `Steuerbar (${summaryStats.controllableCount})`
                        : `Controllable (${summaryStats.controllableCount})`
                      : lang === 'de'
                        ? `Alle inkl. Sensoren (${entities.length})`
                        : `All incl. Sensors (${entities.length})`}
                  </span>
                </button>

                {systemGroups.length > 1 && (
                  <select
                    value={drill.kind === 'system' ? drill.source : selectedSource}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSelectedSource(val);
                      setDrill(val === 'ALL' ? { kind: 'all' } : { kind: 'system', source: val });
                    }}
                    className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-200"
                  >
                    <option value="ALL">
                      {lang === 'de' ? 'Alle Systeme' : 'All Systems'}
                    </option>
                    {systemGroups.map(([src, list]) => (
                      <option key={src} value={src}>
                        {SYSTEM_LABELS[src] ?? src} ({list.length})
                      </option>
                    ))}
                  </select>
                )}
                {summaryStats.totalLights > 0 && (
                  <button
                    type="button"
                    onClick={() => setRoomPower('ALL', 'off')}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-500/45 bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25 active:scale-95"
                  >
                    <Power className="h-3.5 w-3.5" />
                    <span>{lang === 'de' ? 'Alle Lampen ausschalten' : 'Turn off all lights'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Clean Category Pills */}
            <div className="flex flex-wrap gap-1.5">
              {domains.map((d) => {
                const count =
                  d === 'ALL'
                    ? entities.length
                    : entities.filter((e) => e.domain === d).length;
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      setSelectedDomain(d);
                      if (PASSIVE_DOMAINS.has(d)) setOnlyControllable(false);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                      selectedDomain === d
                        ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                        : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                    }`}
                  >
                    <span>{domainLabel(d, lang)}</span>
                    <span className="font-mono text-[10px] opacity-75 tabular-nums">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {renderGroupedEntities(filteredDevices)}
        </div>
      )}

      {/* ── VIEW 5: ENERGY & MAINTENANCE (Dedicated, out of main room clutter) ── */}
      {drill.kind === 'maintenance' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'all', label: lang === 'de' ? 'Gesamtübersicht' : 'All' },
                  { id: 'energy', label: `${lang === 'de' ? 'Energie' : 'Energy'} (${energyData.count})` },
                  {
                    id: 'battery',
                    label: `${lang === 'de' ? 'Batterien' : 'Batteries'} (${maintenanceData.totalBatteryCount})`,
                  },
                  {
                    id: 'offline',
                    label: `${lang === 'de' ? 'Offline' : 'Offline'} (${maintenanceData.totalOfflineCount})`,
                  },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setMaintSection(f.id)}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                    maintSection === f.id
                      ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {(maintSection === 'all' || maintSection === 'battery') && (
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={showAllBatteries}
                  onChange={(e) => setShowAllBatteries(e.target.checked)}
                  className="accent-cyan-400"
                />
                <span>{lang === 'de' ? 'Alle Batteriestände anzeigen' : 'Show all battery levels'}</span>
              </label>
            )}
          </div>

          {(maintSection === 'all' || maintSection === 'energy') && (
            <section className="np-card space-y-4 rounded-3xl p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Zap className="h-4 w-4 text-emerald-400" />
                  <h3 className="text-sm font-semibold text-white">
                    {lang === 'de' ? 'Energiestände & Stromverbrauch' : 'Energy & Power Levels'}
                  </h3>
                </div>
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <span>{lang === 'de' ? 'Strompreis:' : 'Rate:'}</span>
                  <input
                    type="number"
                    min={5}
                    max={120}
                    value={kwhPriceCents}
                    onChange={(e) => setKwhPriceCents(Math.max(1, Number(e.target.value) || 34))}
                    className="w-16 rounded-lg border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-xs text-white"
                  />
                  <span>ct/kWh</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5">
                  <div className="text-[11px] text-slate-400">
                    {lang === 'de' ? 'Aktueller Verbrauch' : 'Live Power Draw'}
                  </div>
                  <div className="mt-1 font-mono text-2xl font-bold text-amber-300 tabular-nums">
                    {energyData.totalDrawW} <span className="text-xs font-normal text-slate-400">W</span>
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5">
                  <div className="text-[11px] text-slate-400">
                    {lang === 'de' ? 'Solar / Einspeisung' : 'Solar / Generation'}
                  </div>
                  <div className="mt-1 font-mono text-2xl font-bold text-emerald-400 tabular-nums">
                    {energyData.totalSolarW} <span className="text-xs font-normal text-slate-400">W</span>
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5">
                  <div className="text-[11px] text-slate-400">
                    {lang === 'de' ? 'Netto-Bilanz' : 'Net Balance'}
                  </div>
                  <div
                    className={`mt-1 font-mono text-2xl font-bold tabular-nums ${
                      energyData.netW >= 0 ? 'text-emerald-300' : 'text-cyan-300'
                    }`}
                  >
                    {energyData.netW >= 0 ? `+${energyData.netW}` : energyData.netW}{' '}
                    <span className="text-xs font-normal text-slate-400">W</span>
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5">
                  <div className="text-[11px] text-slate-400">
                    {lang === 'de' ? 'Erfasste Energie' : 'Metered Energy'}
                  </div>
                  <div className="mt-1 font-mono text-2xl font-bold text-white tabular-nums">
                    {energyData.totalKwh} <span className="text-xs font-normal text-slate-400">kWh</span>
                  </div>
                </div>
                <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5">
                  <div className="text-[11px] text-slate-400">
                    {lang === 'de' ? 'Hochrechnung / Tag' : 'Est. Daily Cost'}
                  </div>
                  <div className="mt-1 font-mono text-2xl font-bold text-cyan-300 tabular-nums">
                    {((energyData.totalDrawW / 1000) * 24 * (kwhPriceCents / 100)).toFixed(2)}{' '}
                    <span className="text-xs font-normal text-slate-400">€</span>
                  </div>
                </div>
              </div>

              {(powerSeries.length > 1 || tempSeries.length > 1) && (
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  {powerSeries.length > 1 && (
                    <div className="rounded-2xl border border-slate-800/80 bg-slate-950/60 p-3.5">
                      <Sparkline
                        values={powerSeries}
                        stroke="#f59e0b"
                        unit="W"
                        label={lang === 'de' ? 'Leistungsverlauf' : 'Power Draw History'}
                      />
                    </div>
                  )}
                  {tempSeries.length > 1 && (
                    <div className="rounded-2xl border border-slate-800/80 bg-slate-950/60 p-3.5">
                      <Sparkline
                        values={tempSeries}
                        stroke="#22d3ee"
                        unit="°C"
                        label={lang === 'de' ? 'Innentemperatur-Verlauf' : 'Indoor Temperature History'}
                      />
                    </div>
                  )}
                </div>
              )}

              {energyData.topConsumers.length > 0 && (
                <div className="space-y-2 rounded-2xl border border-slate-800/80 bg-slate-950/60 p-4">
                  <div className="text-[11px] font-semibold tracking-wider text-amber-300 uppercase">
                    {lang === 'de' ? 'Top-Verbraucher aktuell' : 'Top Live Consumers'}
                  </div>
                  {energyData.topConsumers.map((it) => {
                    const maxW = Math.max(1, energyData.topConsumers[0].powerW ?? 1);
                    const pct = Math.min(100, Math.round(((it.powerW ?? 0) / maxW) * 100));
                    return (
                      <div key={`top-${it.entity.id}`} className="space-y-1 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="truncate font-medium text-slate-200">
                            {it.entity.name}{' '}
                            <span className="text-[10px] text-slate-500">· {it.entity.room}</span>
                          </span>
                          <span className="font-mono font-semibold text-amber-300 tabular-nums">
                            {it.powerW} W
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-amber-500 to-orange-400"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {energyData.grouped.length > 0 && (
                <div className="space-y-3">
                  {energyData.grouped.map((grp) => (
                    <div
                      key={`en-${grp.room}`}
                      className="rounded-2xl border border-slate-800/80 bg-slate-950/50 p-3.5"
                    >
                      <div className="mb-2 flex items-center justify-between text-xs">
                        <span className="font-semibold text-cyan-300">{grp.room}</span>
                        <span className="font-mono text-slate-300 tabular-nums">
                          {grp.roomPowerW} W{grp.roomKwh > 0 ? ` · ${grp.roomKwh} kWh` : ''}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {grp.items.map((it) => (
                          <div
                            key={`en-item-${it.entity.id}`}
                            className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="truncate font-medium text-slate-100">{it.entity.name}</div>
                              <div className="text-[10px] text-slate-500 uppercase">
                                {SYSTEM_LABELS[it.entity.source] ?? it.entity.source}
                              </div>
                            </div>
                            <div className="shrink-0 text-right font-mono tabular-nums">
                              {it.powerW !== undefined && (
                                <div
                                  className={`font-semibold ${it.isSolar ? 'text-emerald-400' : 'text-amber-300'}`}
                                >
                                  {it.powerW} W
                                </div>
                              )}
                              {it.energyKwh !== undefined && (
                                <div className="text-[10px] text-emerald-300">{it.energyKwh} kWh</div>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {(maintSection === 'all' || maintSection === 'battery' || maintSection === 'offline') &&
            (maintenanceData.rooms.length === 0 ? (
              <div className="np-card rounded-3xl p-8 text-center">
                <div className="mx-auto mb-2.5 flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
                  <Wrench className="h-5 w-5" />
                </div>
                <h3 className="text-sm font-semibold text-white">
                  {lang === 'de' ? 'Alles im grünen Bereich' : 'All devices healthy'}
                </h3>
                <p className="mt-1 text-xs text-slate-400">
                  {lang === 'de'
                    ? 'Keine niedrigen Batteriestände und keine nicht erreichbaren Geräte gefunden.'
                    : 'No low-battery warnings or unreachable devices detected.'}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {maintenanceData.rooms.map((rm) => {
                  const shownBatts =
                    maintSection === 'offline'
                      ? []
                      : showAllBatteries
                        ? rm.batteries
                        : rm.batteries.filter(
                            // A just replaced battery stays in sight, so it can be undone
                            (b) => b.isLow || isRecent(b.entity.attributes.batteryReplacedAt)
                          );
                  const shownOffline = maintSection === 'battery' ? [] : rm.unreachable;
                  if (shownBatts.length === 0 && shownOffline.length === 0) return null;

                  return (
                    <section key={rm.room} className="np-card space-y-3 rounded-3xl p-5">
                      <div className="flex items-center justify-between border-b border-slate-800/80 pb-2.5">
                        <div className="flex items-center gap-2">
                          <Home className="h-4 w-4 text-cyan-400" />
                          <h3 className="text-sm font-semibold text-white">{rm.room}</h3>
                        </div>
                        <div className="flex items-center gap-2 text-[11px]">
                          {shownBatts.length > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 px-2 py-0.5 text-amber-300">
                              <BatteryLow className="h-3 w-3" /> {shownBatts.length}
                            </span>
                          )}
                          {shownOffline.length > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-lg bg-rose-500/15 px-2 py-0.5 text-rose-300">
                              <WifiOff className="h-3 w-3" /> {shownOffline.length}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                        {shownBatts.map(({ entity, batteryPct, isLow }) => (
                          <div
                            key={`batt-${entity.id}`}
                            className={`rounded-2xl border p-3 ${
                              batteryPct <= 15
                                ? 'border-rose-500/35 bg-rose-500/[0.06]'
                                : isLow
                                  ? 'border-amber-500/30 bg-amber-500/[0.06]'
                                  : 'border-slate-800 bg-slate-950/60'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-xs font-semibold text-white">
                                {entity.name}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 font-mono text-xs font-bold tabular-nums ${
                                  batteryPct <= 15
                                    ? 'text-rose-400'
                                    : isLow
                                      ? 'text-amber-300'
                                      : 'text-emerald-400'
                                }`}
                              >
                                <BatteryLow className="h-3.5 w-3.5" /> {batteryPct}%
                              </span>
                            </div>
                            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                              <div
                                className={`h-full rounded-full ${
                                  batteryPct <= 15
                                    ? 'bg-rose-500'
                                    : isLow
                                      ? 'bg-amber-400'
                                      : 'bg-emerald-400'
                                }`}
                                style={{ width: `${Math.max(4, Math.min(100, batteryPct))}%` }}
                              />
                            </div>
                            {onBatteryReplaced && typeof entity.attributes.batteryReplacedAt === 'string' ? (
                              <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-400">
                                <span>
                                  {lang === 'de' ? 'Gewechselt am' : 'Replaced on'}{' '}
                                  {new Date(entity.attributes.batteryReplacedAt).toLocaleDateString(
                                    lang === 'de' ? 'de-DE' : 'en-GB'
                                  )}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void onBatteryReplaced(entity.id, false)}
                                  className="min-h-[44px] rounded-xl px-2 font-medium text-slate-300 underline hover:text-white"
                                >
                                  {lang === 'de' ? 'Rückgängig' : 'Undo'}
                                </button>
                              </div>
                            ) : (
                              onBatteryReplaced &&
                              batteryPct < 100 && (
                                <button
                                  type="button"
                                  onClick={() => void onBatteryReplaced(entity.id, true)}
                                  className="mt-2 min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-900 text-xs font-semibold text-slate-200 hover:border-emerald-500/50"
                                >
                                  {lang === 'de' ? 'Batterie gewechselt' : 'Battery replaced'}
                                </button>
                              )
                            )}
                          </div>
                        ))}

                        {shownOffline.map((entity) => (
                          <div
                            key={`off-${entity.id}`}
                            className="rounded-2xl border border-rose-500/30 bg-rose-500/[0.06] p-3"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-xs font-semibold text-white">
                                {entity.name}
                              </span>
                              <span className="inline-flex items-center gap-1 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300">
                                <WifiOff className="h-3 w-3" />{' '}
                                {lang === 'de' ? 'Offline' : 'Unreachable'}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  );
                })}
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
