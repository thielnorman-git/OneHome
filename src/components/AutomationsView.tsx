import { useState } from 'react';
import { Bot, Play, Plus, Trash2 } from 'lucide-react';
import type {
  AutomationLogEntry,
  AutomationRule,
  AutomationTriggerType,
  NetworkDevice,
  SmartHomeActionType,
  SmartHomeEntity,
} from '@shared/types';

interface AutomationsViewProps {
  rules: AutomationRule[];
  logs: AutomationLogEntry[];
  smartHome: SmartHomeEntity[];
  devices: NetworkDevice[];
  onSaveRules: (rules: AutomationRule[]) => Promise<void>;
  onRunRule: (id: string) => Promise<void>;
}

const TRIGGER_LABELS: Record<AutomationTriggerType, string> = {
  webuntis_cancelled: 'WebUntis lesson cancelled',
  device_presence_online: 'Device joins LAN (MAC/IP)',
  device_presence_offline: 'Device leaves LAN (MAC/IP)',
  sensor_above: 'Sensor reading above threshold',
  sensor_below: 'Sensor reading below threshold',
  calendar_upcoming: 'Calendar event within X minutes',
};

export function AutomationsView({
  rules,
  logs,
  smartHome,
  devices,
  onSaveRules,
  onRunRule,
}: AutomationsViewProps) {
  const [showNew, setShowNew] = useState(false);
  const [name, setName] = useState('');
  const [triggerType, setTriggerType] = useState<AutomationTriggerType>('webuntis_cancelled');
  const [triggerTarget, setTriggerTarget] = useState('');
  const [threshold, setThreshold] = useState('1000');
  const [actionType, setActionType] = useState<SmartHomeActionType | 'notify'>('turn_off');
  const [actionEntityId, setActionEntityId] = useState('');

  const controllable = smartHome.filter((e) => e.controllable);
  const sensors = smartHome.filter((e) => typeof e.numericValue === 'number');

  const handleCreate = async () => {
    if (!name.trim()) return;
    const rule: AutomationRule = {
      id: `rule-${Date.now()}`,
      name: name.trim(),
      description: TRIGGER_LABELS[triggerType],
      enabled: true,
      triggerType,
      triggerTarget: triggerTarget || undefined,
      threshold: ['sensor_above', 'sensor_below', 'calendar_upcoming'].includes(triggerType)
        ? Number(threshold) || 0
        : undefined,
      actionType,
      actionEntityId: actionType === 'notify' ? undefined : actionEntityId || controllable[0]?.id,
    };
    await onSaveRules([...rules, rule]);
    setName('');
    setShowNew(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/60 p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
            <Bot className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-white">Cross-Domain Smart Automations</h2>
            <p className="text-xs text-slate-400">
              Connect WebUntis cancellations, Google Calendar events, LAN presence, and Smart Home sensors.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setShowNew((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
        >
          <Plus className="h-3.5 w-3.5" /> New Rule
        </button>
      </div>

      {showNew && (
        <div className="rounded-2xl border border-cyan-500/30 bg-slate-900/80 p-5 space-y-4">
          <h3 className="text-sm font-semibold text-white">Create Automation Rule</h3>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Rule name (e.g. Evening Desk Lamp)"
              className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-white"
            />
            <select
              value={triggerType}
              onChange={(e) => setTriggerType(e.target.value as AutomationTriggerType)}
              className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-200"
            >
              {Object.entries(TRIGGER_LABELS).map(([k, lbl]) => (
                <option key={k} value={k}>
                  Trigger: {lbl}
                </option>
              ))}
            </select>

            {(triggerType === 'device_presence_online' || triggerType === 'device_presence_offline') && (
              <select
                value={triggerTarget}
                onChange={(e) => setTriggerTarget(e.target.value)}
                className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-200"
              >
                <option value="">Select LAN device...</option>
                {devices
                  .filter((d) => d.mac)
                  .map((d) => (
                    <option key={d.id} value={d.mac}>
                      {d.hostname || d.ip} ({d.mac})
                    </option>
                  ))}
              </select>
            )}

            {(triggerType === 'sensor_above' || triggerType === 'sensor_below') && (
              <>
                <select
                  value={triggerTarget}
                  onChange={(e) => setTriggerTarget(e.target.value)}
                  className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-200"
                >
                  <option value="">Select sensor...</option>
                  {sensors.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.numericValue}
                      {s.unit})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  value={threshold}
                  onChange={(e) => setThreshold(e.target.value)}
                  placeholder="Threshold"
                  className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-white"
                />
              </>
            )}

            {triggerType === 'calendar_upcoming' && (
              <input
                type="number"
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
                placeholder="Minutes before event (e.g. 15)"
                className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-white"
              />
            )}

            <select
              value={actionType}
              onChange={(e) => setActionType(e.target.value as SmartHomeActionType | 'notify')}
              className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-200"
            >
              <option value="turn_on">Action: Turn On Entity</option>
              <option value="turn_off">Action: Turn Off Entity</option>
              <option value="toggle">Action: Toggle Entity</option>
              <option value="notify">Action: Log / Alert Notification</option>
            </select>

            {actionType !== 'notify' && (
              <select
                value={actionEntityId}
                onChange={(e) => setActionEntityId(e.target.value)}
                className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-200"
              >
                <option value="">Select target smart home entity...</option>
                {controllable.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name} ({e.room})
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNew(false)}
              className="rounded-xl border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleCreate}
              className="rounded-xl bg-cyan-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
            >
              Save Rule
            </button>
          </div>
        </div>
      )}

      {/* Rules Grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {rules.map((rule) => (
          <div
            key={rule.id}
            className={`rounded-2xl border p-4 transition ${
              rule.enabled ? 'border-slate-800 bg-slate-900/70' : 'border-slate-800/50 bg-slate-950/50 opacity-70'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-semibold text-white">{rule.name}</h3>
                  <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-cyan-300">
                    {rule.triggerType}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-400">{rule.description}</p>
                {rule.lastResult && (
                  <p className="mt-2 rounded-lg bg-slate-950 px-2.5 py-1.5 text-[11px] text-emerald-300">
                    {rule.lastResult}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={rule.enabled}
                  onChange={() =>
                    void onSaveRules(
                      rules.map((r) => (r.id === rule.id ? { ...r, enabled: !r.enabled } : r))
                    )
                  }
                  className="h-4 w-4 cursor-pointer accent-cyan-400"
                  title="Enable/disable rule"
                />
                <button
                  type="button"
                  onClick={() => void onRunRule(rule.id)}
                  className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-cyan-300 hover:bg-slate-700"
                  title="Test / Run now"
                >
                  <Play className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void onSaveRules(rules.filter((r) => r.id !== rule.id))}
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400"
                  title="Delete rule"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Execution Log */}
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-5">
        <h3 className="mb-3 text-sm font-semibold text-white">Automation Activity Log</h3>
        {logs.length === 0 ? (
          <p className="text-xs text-slate-500">No automation events logged yet. Click Play on any rule to test it.</p>
        ) : (
          <div className="space-y-2">
            {logs.slice(0, 12).map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3.5 py-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      entry.status === 'triggered' ? 'bg-emerald-400' : 'bg-rose-400'
                    }`}
                  />
                  <span className="font-medium text-white">{entry.ruleName}:</span>
                  <span className="text-slate-300">{entry.message}</span>
                </div>
                <span className="font-mono text-[11px] text-slate-500">
                  {new Date(entry.timestamp).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
