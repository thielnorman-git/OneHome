import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BatteryLow,
  Blinds,
  ChevronRight,
  Cpu,
  Flame,
  Home,
  Lightbulb,
  Lock,
  Palette,
  Power,
  Radio,
  Search,
  Sparkles,
  Speaker,
  Thermometer,
  ToggleLeft,
  WifiOff,
  Wrench,
  Zap,
} from 'lucide-react';
import type {
  HueScene,
  SmartHomeActionRequest,
  SmartHomeDomain,
  SmartHomeEntity,
  TelemetryPoint,
} from '@shared/types';
import { Sparkline } from './Sparkline';
import { HuePairingWidget } from './HuePairingWidget';
import { ThermostatDial } from './ThermostatDial';
import { useI18n } from '../i18n';

export type SmartHomeDrillView =
  | { kind: 'overview' }
  | { kind: 'system'; source: string }
  | { kind: 'room'; room: string }
  | { kind: 'maintenance' }
  | { kind: 'all' };

interface SmartHomeViewProps {
  entities: SmartHomeEntity[];
  hueScenes?: HueScene[];
  history: TelemetryPoint[];
  initialDrill?: SmartHomeDrillView | null;
  onAction: (id: string, action: SmartHomeActionRequest) => void;
  onRoomLights: (room: string, state: 'on' | 'off') => void;
  onActivateScene?: (sceneId: string, groupId?: string) => void;
}

const COLOR_SWATCHES = ['#ff7b3b', '#ffd4a3', '#22d3ee', '#818cf8', '#f472b6', '#34d399'];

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

function DomainIcon({ domain }: { domain: SmartHomeDomain }) {
  switch (domain) {
    case 'light':
      return <Lightbulb className="h-4 w-4 text-amber-400" />;
    case 'switch':
      return <ToggleLeft className="h-4 w-4 text-emerald-400" />;
    case 'climate':
      return <Flame className="h-4 w-4 text-orange-400" />;
    case 'energy':
      return <Zap className="h-4 w-4 text-yellow-400" />;
    case 'sensor':
      return <Thermometer className="h-4 w-4 text-cyan-400" />;
    case 'cover':
      return <Blinds className="h-4 w-4 text-indigo-400" />;
    case 'lock':
      return <Lock className="h-4 w-4 text-rose-400" />;
    case 'media_player':
      return <Speaker className="h-4 w-4 text-violet-400" />;
    case 'binary_sensor':
      return <Activity className="h-4 w-4 text-sky-400" />;
    default:
      return <Radio className="h-4 w-4 text-slate-400" />;
  }
}

export function SmartHomeView({
  entities,
  hueScenes = [],
  history,
  initialDrill,
  onAction,
  onRoomLights,
  onActivateScene,
}: SmartHomeViewProps) {
  const { lang } = useI18n();
  const [drill, setDrill] = useState<SmartHomeDrillView>(() => initialDrill ?? { kind: 'overview' });
  const [search, setSearch] = useState('');
  const [selectedDomain, setSelectedDomain] = useState<string>('ALL');
  const [showHuePair, setShowHuePair] = useState(false);
  const [maintSection, setMaintSection] = useState<'all' | 'energy' | 'battery' | 'offline'>('all');
  const [showAllBatteries, setShowAllBatteries] = useState(true);
  const [kwhPriceCents, setKwhPriceCents] = useState(34);

  useEffect(() => {
    if (initialDrill) setDrill(initialDrill);
  }, [initialDrill]);

  // Maintenance analysis: low battery (%) & unreachable devices grouped & sorted by room
  const maintenanceData = useMemo(() => {
    const getBatteryPct = (e: SmartHomeEntity): number | null => {
      for (const k of ['battery', 'batteryLevel', 'battery_level', 'batteryPct']) {
        const val = e.attributes[k];
        if (typeof val === 'number' && Number.isFinite(val)) return Math.round(val);
        if (typeof val === 'string' && /^\d+(\.\d+)?%?$/.test(val.trim())) {
          return Math.round(parseFloat(val));
        }
      }
      if (e.unit === '%' && /batt/i.test(e.name) && typeof e.numericValue === 'number') {
        return Math.round(e.numericValue);
      }
      if (e.attributes.lowBattery === true) return 10;
      return null;
    };

    const isUnreachable = (e: SmartHomeEntity): boolean => {
      const st = String(e.state ?? '').toLowerCase();
      if (st === 'unavailable' || st === 'offline' || st === 'unreachable' || st === 'unknown') return true;
      if (e.attributes.reachable === false || e.attributes.available === false) return true;
      if (String(e.attributes.communicationQuality ?? '').toUpperCase() === 'BAD') return true;
      return false;
    };

    const byRoom = new Map<
      string,
      {
        room: string;
        batteries: Array<{ entity: SmartHomeEntity; batteryPct: number; isLow: boolean }>;
        unreachable: SmartHomeEntity[];
      }
    >();

    let totalIssues = 0;
    let totalBatteryCount = 0;
    let totalOfflineCount = 0;
    for (const e of entities) {
      const batteryPct = getBatteryPct(e);
      const offline = isUnreachable(e);
      const isLow = batteryPct !== null && batteryPct <= 30;
      if (batteryPct === null && !offline) continue;

      const room = e.room || (lang === 'de' ? 'Allgemein' : 'General');
      const bucket = byRoom.get(room) ?? { room, batteries: [], unreachable: [] };
      if (batteryPct !== null) {
        bucket.batteries.push({ entity: e, batteryPct, isLow });
        totalBatteryCount += 1;
        if (isLow) totalIssues += 1;
      }
      if (offline) {
        bucket.unreachable.push(e);
        totalOfflineCount += 1;
        totalIssues += 1;
      }
      byRoom.set(room, bucket);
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

  // Energy & power overview for Maintenance tab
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

  // Group by System (Philips Hue, Bosch Smart Home, Home Assistant, etc.)
  const systemGroups = useMemo(() => {
    const map = new Map<string, SmartHomeEntity[]>();
    for (const e of entities) {
      const list = map.get(e.source) ?? [];
      list.push(e);
      map.set(e.source, list);
    }
    return Array.from(map.entries()).sort((a, b) => b[1].length - a[1].length);
  }, [entities]);

  // Group by Room for clickable Room Tiles
  const roomTiles = useMemo(() => {
    const map = new Map<string, SmartHomeEntity[]>();
    for (const e of entities) {
      const list = map.get(e.room) ?? [];
      list.push(e);
      map.set(e.room, list);
    }
    return Array.from(map.entries())
      .map(([room, list]) => {
        const lights = list.filter((e) => e.domain === 'light');
        const lightsOn = lights.filter((e) => e.state === 'on').length;
        const temp = list.find((e) => e.unit === '°C' && typeof e.numericValue === 'number');
        const activeCount = list.filter(
          (e) => e.state === 'on' || e.state === 'open' || e.state === 'heat'
        ).length;
        return { room, count: list.length, lightsCount: lights.length, lightsOn, temp, activeCount };
      })
      .sort((a, b) => a.room.localeCompare(b.room));
  }, [entities]);

  const domains = useMemo(
    () => ['ALL', ...Array.from(new Set(entities.map((e) => e.domain))).sort()],
    [entities]
  );

  // Filtered entities for dedicated Device View
  const filteredDevices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entities.filter((e) => {
      if (drill.kind === 'system' && e.source !== drill.source) return false;
      if (drill.kind === 'room' && e.room !== drill.room) return false;
      if (selectedDomain !== 'ALL' && e.domain !== selectedDomain) return false;
      if (q && !`${e.name} ${e.room} ${e.source} ${e.deviceIp ?? ''}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [entities, drill, selectedDomain, search]);

  const tempSeries = history.map((h) => h.indoorTempC).filter((v): v is number => typeof v === 'number');
  const co2Series = history.map((h) => h.co2Ppm).filter((v): v is number => typeof v === 'number');
  const powerSeries = history.map((h) => h.powerDrawW);

  // ── MAINTENANCE TAB (Low Battery % & Unreachable Devices by Room) ──────────
  if (drill.kind === 'maintenance') {
    return (
      <div className="space-y-5">
        <div className="np-card flex flex-wrap items-center justify-between gap-3 rounded-3xl p-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setDrill({ kind: 'overview' })}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {lang === 'de' ? 'Übersicht' : 'Overview'}
            </button>
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-white">
                <Wrench className="h-4 w-4 text-amber-400" />
                <span>{lang === 'de' ? 'Wartung & Gerätezustand' : 'Maintenance & Device Health'}</span>
              </h2>
              <p className="text-xs text-slate-400">
                {lang === 'de'
                  ? 'Energiestände, niedrige Batteriestände (≤ 30%) und nicht erreichbare Geräte nach Raum sortiert'
                  : 'Energy & power levels, low batteries (≤ 30%), and unreachable devices grouped by room'}
              </p>
            </div>
          </div>
          <span
            className={`rounded-xl px-3 py-1 text-xs font-semibold ${
              maintenanceData.totalIssues > 0
                ? 'bg-amber-500/15 text-amber-300'
                : 'bg-emerald-500/15 text-emerald-300'
            }`}
          >
            {maintenanceData.totalIssues}{' '}
            {lang === 'de' ? 'Meldung(en)' : 'issue(s)'}
          </span>
        </div>

        {/* Maintenance Sub-Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'all', label: lang === 'de' ? 'Gesamtübersicht' : 'All' },
                { id: 'energy', label: `${lang === 'de' ? 'Energiestände' : 'Energy'} (${energyData.count})` },
                { id: 'battery', label: `${lang === 'de' ? 'Batterien' : 'Batteries'} (${maintenanceData.totalBatteryCount})` },
                { id: 'offline', label: `${lang === 'de' ? 'Nicht erreichbar' : 'Offline'} (${maintenanceData.totalOfflineCount})` },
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

        {/* Energy & Power Levels Section (Energiestände) */}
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
              <div className="text-[11px] text-slate-400">{lang === 'de' ? 'Aktueller Verbrauch' : 'Live Power Draw'}</div>
              <div className="mt-1 font-mono text-2xl font-bold text-amber-300 tabular-nums">
                {energyData.totalDrawW} <span className="text-xs font-normal text-slate-400">W</span>
              </div>
            </div>
            <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5">
              <div className="text-[11px] text-slate-400">{lang === 'de' ? 'Solar / Einspeisung' : 'Solar / Generation'}</div>
              <div className="mt-1 font-mono text-2xl font-bold text-emerald-400 tabular-nums">
                {energyData.totalSolarW} <span className="text-xs font-normal text-slate-400">W</span>
              </div>
            </div>
            <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5">
              <div className="text-[11px] text-slate-400">{lang === 'de' ? 'Netto-Bilanz' : 'Net Balance'}</div>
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
              <div className="text-[11px] text-slate-400">{lang === 'de' ? 'Erfasste Energie' : 'Metered Energy'}</div>
              <div className="mt-1 font-mono text-2xl font-bold text-white tabular-nums">
                {energyData.totalKwh} <span className="text-xs font-normal text-slate-400">kWh</span>
              </div>
            </div>
            <div className="rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5">
              <div className="text-[11px] text-slate-400">{lang === 'de' ? 'Hochrechnung / Tag' : 'Est. Daily Cost'}</div>
              <div className="mt-1 font-mono text-2xl font-bold text-cyan-300 tabular-nums">
                {((energyData.totalDrawW / 1000) * 24 * (kwhPriceCents / 100)).toFixed(2)}{' '}
                <span className="text-xs font-normal text-slate-400">€</span>
              </div>
            </div>
          </div>

          {powerSeries.length > 1 && (
            <div className="rounded-2xl border border-slate-800/80 bg-slate-950/60 p-3.5">
              <Sparkline
                values={powerSeries}
                stroke="#f59e0b"
                unit="W"
                label={lang === 'de' ? 'Leistungsverlauf (Verbrauch)' : 'Live Power Draw History'}
              />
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
                      <span className="font-mono font-semibold text-amber-300 tabular-nums">{it.powerW} W</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                      <div className="h-full rounded-full bg-gradient-to-r from-amber-500 to-orange-400" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {energyData.grouped.length > 0 ? (
            <div className="space-y-3">
              {energyData.grouped.map((grp) => (
                <div key={`en-${grp.room}`} className="rounded-2xl border border-slate-800/80 bg-slate-950/50 p-3.5">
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
                            <div className={`font-semibold ${it.isSolar ? 'text-emerald-400' : 'text-amber-300'}`}>
                              {it.powerW} W
                            </div>
                          )}
                          {it.energyKwh !== undefined && (
                            <div className="text-[10px] text-emerald-300">{it.energyKwh} kWh</div>
                          )}
                          {it.voltageV !== undefined && (
                            <div className="text-[10px] text-slate-400">{it.voltageV} V</div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="rounded-2xl border border-dashed border-slate-800 p-4 text-center text-xs text-slate-500">
              {lang === 'de'
                ? 'Keine Energie- oder Leistungssensoren (W / kWh) in den verbundenen Smart-Home-Geräten erkannt.'
                : 'No energy or power meters (W / kWh) reported by connected smart home devices yet.'}
            </p>
          )}
        </section>
        )}

        {/* Batteries (%) & Unreachable Devices Grouped by Room */}
        {(maintSection === 'all' || maintSection === 'battery' || maintSection === 'offline') && (
        maintenanceData.rooms.length === 0 ? (
          <div className="np-card rounded-3xl p-10 text-center">
            <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
              <Wrench className="h-6 w-6" />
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
                    : rm.batteries.filter((b) => b.isLow);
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

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {shownBatts.map(({ entity, batteryPct, isLow }) => (
                      <div
                        key={`batt-${entity.id}`}
                        className={`rounded-2xl border p-3.5 ${
                          batteryPct <= 15
                            ? 'border-rose-500/35 bg-rose-500/[0.06]'
                            : isLow
                              ? 'border-amber-500/30 bg-amber-500/[0.06]'
                              : 'border-slate-800 bg-slate-950/60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-white">{entity.name}</span>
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
                        <div className="mt-1.5 text-[10px] text-slate-400 uppercase">
                          {SYSTEM_LABELS[entity.source] ?? entity.source}
                        </div>
                      </div>
                    ))}

                    {shownOffline.map((entity) => (
                      <div
                        key={`off-${entity.id}`}
                        className="rounded-2xl border border-rose-500/30 bg-rose-500/[0.06] p-3.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-white">{entity.name}</span>
                          <span className="inline-flex items-center gap-1 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300">
                            <WifiOff className="h-3 w-3" /> {lang === 'de' ? 'Nicht erreichbar' : 'Unreachable'}
                          </span>
                        </div>
                        <div className="mt-2 flex items-center justify-between text-[10px] text-slate-400">
                          <span className="uppercase">{SYSTEM_LABELS[entity.source] ?? entity.source}</span>
                          <span className="font-mono">{entity.state}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        )
        )}
      </div>
    );
  }

  // ── LEVEL 1: OVERVIEW (Systems + Clickable Room Tiles + Scene Tiles) ────────
  if (drill.kind === 'overview') {
    return (
      <div className="space-y-6">
        {/* Top Smart Home Sub-Navigation Tabs (Übersicht / Alle Geräte / Wartung) */}
        <div className="np-card flex flex-wrap items-center justify-between gap-2 rounded-3xl p-2.5">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setDrill({ kind: 'overview' })}
              className="rounded-2xl bg-cyan-500/15 px-3.5 py-1.5 text-xs font-semibold text-cyan-200 ring-1 ring-cyan-500/40"
            >
              {lang === 'de' ? 'Räume & Systeme' : 'Rooms & Systems'}
            </button>
            <button
              type="button"
              onClick={() => setDrill({ kind: 'all' })}
              className="rounded-2xl px-3.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800/80"
            >
              {lang === 'de' ? `Alle Geräte (${entities.length})` : `All Devices (${entities.length})`}
            </button>
            <button
              type="button"
              onClick={() => setDrill({ kind: 'maintenance' })}
              className="inline-flex items-center gap-1.5 rounded-2xl px-3.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800/80"
            >
              <Wrench className="h-3.5 w-3.5 text-amber-400" />
              <span>{lang === 'de' ? 'Wartung' : 'Maintenance'}</span>
              {maintenanceData.totalIssues > 0 && (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                  <AlertTriangle className="h-2.5 w-2.5" /> {maintenanceData.totalIssues}
                </span>
              )}
            </button>
          </div>
        </div>
        {/* Telemetry Sparklines */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="np-card rounded-2xl p-4">
            <Sparkline values={powerSeries} stroke="#f59e0b" unit="W" label="Live Plug Draw" />
          </div>
          <div className="np-card rounded-2xl p-4">
            <Sparkline values={tempSeries} stroke="#22d3ee" unit="°C" label="Indoor Temperature" />
          </div>
          <div className="np-card rounded-2xl p-4">
            <Sparkline values={co2Series} stroke="#10b981" unit="ppm" label="Indoor CO₂" />
          </div>
        </div>

        {/* Inline Hue Pairing Banner when Hue not paired */}
        {!hasHueLights && (
          <div className="np-card rounded-2xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs">
                <Lightbulb className="h-4 w-4 text-amber-400" />
                <span className="text-slate-200">
                  {detectedHueHub
                    ? `Philips Hue Bridge detected at ${detectedHueHub.deviceIp}. Pair with the Link button to import lights & scenes.`
                    : 'Have a Philips Hue Bridge on your LAN? Auto-discover and pair it with one button press.'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowHuePair((v) => !v)}
                className="rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
              >
                {showHuePair ? 'Hide Hue Pairing' : 'Discover & Pair Hue Bridge'}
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

        {/* Section 1: Systems (Philips Hue, Bosch Smart Home, etc.) */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold tracking-wider text-slate-300 uppercase">
              Smart Home Systems
            </h2>
            <button
              type="button"
              onClick={() => setDrill({ kind: 'all' })}
              className="text-xs font-medium text-cyan-400 hover:text-cyan-300"
            >
              All Devices ({entities.length}) →
            </button>
          </div>

          {systemGroups.length === 0 ? (
            <div className="np-card rounded-2xl border border-dashed border-slate-800 p-8 text-center text-sm text-slate-400">
              No smart home systems connected yet. Pair Philips Hue, Bosch Smart Home, or Home Assistant in Admin Settings.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {systemGroups.map(([source, list]) => {
                const activeCount = list.filter(
                  (e) => e.state === 'on' || e.state === 'open' || e.state === 'heat'
                ).length;
                const controllableCount = list.filter((e) => e.controllable).length;
                return (
                  <button
                    key={source}
                    type="button"
                    onClick={() => {
                      setSelectedDomain('ALL');
                      setSearch('');
                      setDrill({ kind: 'system', source });
                    }}
                    className="np-card group flex items-center justify-between rounded-2xl p-5 text-left transition hover:border-cyan-500/50"
                  >
                    <div className="flex items-center gap-3.5">
                      <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-800 bg-slate-950 text-cyan-400">
                        {source === 'hue' ? (
                          <Lightbulb className="h-5 w-5 text-amber-400" />
                        ) : source === 'bosch' ? (
                          <Flame className="h-5 w-5 text-orange-400" />
                        ) : (
                          <Cpu className="h-5 w-5 text-cyan-400" />
                        )}
                      </div>
                      <div>
                        <div className="text-sm font-bold text-white group-hover:text-cyan-200">
                          {SYSTEM_LABELS[source] ?? source.toUpperCase()}
                        </div>
                        <div className="mt-0.5 text-xs text-slate-400 tabular-nums">
                          {list.length} devices · {controllableCount} controllable · {activeCount} active
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 text-slate-500 transition group-hover:translate-x-0.5 group-hover:text-cyan-300" />
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Section 2: Clickable Room Tiles */}
        {roomTiles.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold tracking-wider text-slate-300 uppercase">Rooms</h2>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => onRoomLights('ALL', 'on')}
                  className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25"
                >
                  All Lights ON
                </button>
                <button
                  type="button"
                  onClick={() => onRoomLights('ALL', 'off')}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:bg-slate-700"
                >
                  All Lights OFF
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {roomTiles.map((rt) => (
                <div
                  key={rt.room}
                  onClick={() => {
                    setSelectedDomain('ALL');
                    setSearch('');
                    setDrill({ kind: 'room', room: rt.room });
                  }}
                  className="np-card group cursor-pointer rounded-2xl p-4 transition hover:border-cyan-500/50"
                >
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-2">
                      <Home className="h-4 w-4 text-cyan-400" />
                      <span className="text-sm font-semibold text-white group-hover:text-cyan-200">
                        {rt.room}
                      </span>
                    </div>
                    <span className="rounded-md bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
                      {rt.count}
                    </span>
                  </div>

                  <div className="mt-3 flex items-center justify-between text-xs text-slate-400 tabular-nums">
                    <span>
                      {rt.lightsCount > 0 ? `${rt.lightsOn}/${rt.lightsCount} lights` : `${rt.activeCount} active`}
                    </span>
                    {rt.temp && (
                      <span className="font-mono font-semibold text-cyan-300">
                        {rt.temp.numericValue}°C
                      </span>
                    )}
                  </div>

                  {rt.lightsCount > 0 && (
                    <div className="mt-3 flex gap-1.5" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => onRoomLights(rt.room, 'on')}
                        className="flex-1 rounded-lg border border-amber-500/30 bg-amber-500/10 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/20"
                      >
                        ON
                      </button>
                      <button
                        type="button"
                        onClick={() => onRoomLights(rt.room, 'off')}
                        className="flex-1 rounded-lg border border-slate-700 bg-slate-800 py-1 text-[11px] font-medium text-slate-300 hover:bg-slate-700"
                      >
                        OFF
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Section 3: Clickable Scene Tiles */}
        {hueScenes.length > 0 && (
          <section className="space-y-3">
            <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold tracking-wider text-amber-300 uppercase">
              <Sparkles className="h-4 w-4" /> Scenes
            </h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {hueScenes.slice(0, 15).map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => onActivateScene?.(sc.id, sc.groupId)}
                  className="np-card flex flex-col items-start rounded-2xl p-3.5 text-left transition hover:border-amber-500/50 hover:bg-amber-500/10"
                >
                  <Sparkles className="mb-2 h-4 w-4 text-amber-400" />
                  <span className="w-full truncate text-xs font-semibold text-white">{sc.name}</span>
                  <span className="mt-0.5 text-[10px] text-slate-400">{sc.room || 'All Rooms'}</span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    );
  }

  // ── LEVEL 2: DEDICATED DEVICE VIEW (Per System / Room / All) ────────────────
  const viewTitle =
    drill.kind === 'system'
      ? SYSTEM_LABELS[drill.source] ?? drill.source
      : drill.kind === 'room'
        ? `Room: ${drill.room}`
        : 'All Smart Home Devices';

  return (
    <div className="space-y-5">
      {/* Breadcrumb & Filter Bar */}
      <div className="np-card space-y-3 rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setDrill({ kind: 'overview' })}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Overview
            </button>
            <h2 className="text-base font-bold text-white">{viewTitle}</h2>
            <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-cyan-300 tabular-nums">
              {filteredDevices.length}
            </span>
          </div>

          {/* Quick System Switcher Pills */}
          <div className="flex flex-wrap gap-1.5">
            {systemGroups.map(([src]) => (
              <button
                key={src}
                type="button"
                onClick={() => setDrill({ kind: 'system', source: src })}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                  drill.kind === 'system' && drill.source === src
                    ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                }`}
              >
                {SYSTEM_LABELS[src] ?? src}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter devices by name, room, or IP..."
              className="w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pr-3 pl-9 text-xs text-slate-100"
            />
          </div>
          <select
            value={selectedDomain}
            onChange={(e) => setSelectedDomain(e.target.value)}
            className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-200"
          >
            {domains.map((d) => (
              <option key={d} value={d}>
                Type: {d}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Individual Device Controls Grid */}
      {filteredDevices.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 p-10 text-center text-sm text-slate-400">
          No devices match your filter in this view.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredDevices.map((entity) => {
            const isActive = entity.state === 'on' || entity.state === 'open' || entity.state === 'heat';
            const attrPairs = Object.entries(entity.attributes)
              .filter(([k, v]) => v !== null && v !== '' && !['supportsColor', 'supportsColorTemp', 'hexColor', 'hasCalibration'].includes(k))
              .slice(0, 4);

            return (
              <div
                key={entity.id}
                className={`np-card flex flex-col justify-between rounded-2xl p-4 transition ${
                  isActive ? 'border-emerald-500/40' : ''
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-800 bg-slate-950">
                        <DomainIcon domain={entity.domain} />
                      </div>
                      <div>
                        <h3 className="text-sm font-semibold text-white">{entity.name}</h3>
                        <p className="text-xs text-slate-400">
                          {entity.room} · <span className="uppercase">{entity.source.replace('_', ' ')}</span>
                        </p>
                      </div>
                    </div>

                    {entity.controllable ? (
                      <button
                        type="button"
                        onClick={() => onAction(entity.id, { action: 'toggle' })}
                        className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                          isActive
                            ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
                            : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
                        }`}
                      >
                        <Power className="h-3.5 w-3.5" />
                        <span className="uppercase">{entity.state}</span>
                      </button>
                    ) : (
                      <span className="rounded-xl border border-slate-800 bg-slate-950 px-2.5 py-1 font-mono text-xs text-cyan-300 tabular-nums">
                        {entity.state}
                        {entity.unit ? ` ${entity.unit}` : ''}
                      </span>
                    )}
                  </div>

                  {/* Light Controls (Brightness, Color Temp, RGB/XY Color) */}
                  {entity.controllable && entity.domain === 'light' && (
                    <div className="mt-3 space-y-2.5">
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px] text-slate-400">
                          <span>Brightness</span>
                          <span className="font-mono text-slate-200 tabular-nums">
                            {entity.numericValue ?? (isActive ? 100 : 0)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={entity.numericValue ?? (isActive ? 100 : 0)}
                          onChange={(e) =>
                            onAction(entity.id, { action: 'set_brightness', value: Number(e.target.value) })
                          }
                          className="w-full"
                        />
                      </div>

                      {Boolean(entity.attributes.supportsColorTemp) && (
                        <div className="space-y-1">
                          <div className="flex justify-between text-[11px] text-slate-400">
                            <span>Color Temperature</span>
                            <span className="font-mono text-amber-200 tabular-nums">
                              {typeof entity.attributes.colorTempK === 'number'
                                ? `${entity.attributes.colorTempK}K`
                                : String(entity.attributes.colorTemp ?? '3000K')}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={2000}
                            max={6500}
                            step={100}
                            value={
                              typeof entity.attributes.colorTempK === 'number'
                                ? entity.attributes.colorTempK
                                : 3000
                            }
                            onChange={(e) =>
                              onAction(entity.id, {
                                action: 'set_color_temp',
                                colorTempK: Number(e.target.value),
                              })
                            }
                            className="w-full"
                          />
                        </div>
                      )}

                      {Boolean(entity.attributes.supportsColor) && (
                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                            <Palette className="h-3 w-3 text-cyan-400" /> Color
                          </span>
                          <div className="flex items-center gap-1.5">
                            {COLOR_SWATCHES.map((hex) => (
                              <button
                                key={hex}
                                type="button"
                                onClick={() => onAction(entity.id, { action: 'set_color', hexColor: hex })}
                                className={`h-4 w-4 rounded-full border transition hover:scale-110 ${
                                  entity.attributes.hexColor === hex
                                    ? 'border-white ring-1 ring-white/60'
                                    : 'border-slate-700'
                                }`}
                                style={{ backgroundColor: hex }}
                              />
                            ))}
                            <input
                              type="color"
                              value={
                                typeof entity.attributes.hexColor === 'string'
                                  ? entity.attributes.hexColor
                                  : '#22d3ee'
                              }
                              onChange={(e) =>
                                onAction(entity.id, { action: 'set_color', hexColor: e.target.value })
                              }
                              className="h-5 w-6 cursor-pointer rounded border border-slate-700 bg-slate-900 p-0"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Cover Controls */}
                  {entity.controllable && entity.domain === 'cover' && (
                    <div className="mt-3 space-y-1.5">
                      <div className="flex justify-between text-[11px] text-slate-400">
                        <span>Shutter Position</span>
                        <span className="font-mono text-slate-200 tabular-nums">{entity.numericValue ?? 0}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={entity.numericValue ?? 0}
                        onChange={(e) =>
                          onAction(entity.id, { action: 'set_position', value: Number(e.target.value) })
                        }
                        className="w-full"
                      />
                    </div>
                  )}

                  {/* Climate Controls — Modern Circular Arc Thermostat Dial */}
                  {entity.controllable && entity.domain === 'climate' && (
                    <ThermostatDial entity={entity} onAction={onAction} />
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-3">
                  {entity.deviceIp && (
                    <span className="rounded-md bg-slate-950 px-2 py-0.5 font-mono text-[11px] text-slate-400">
                      {entity.deviceIp}
                    </span>
                  )}
                  {attrPairs.map(([k, v]) => (
                    <span key={k} className="rounded-md bg-slate-800/70 px-2 py-0.5 text-[11px] text-slate-300">
                      {k}: {String(v)}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
