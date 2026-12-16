import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Coins,
  Edit3,
  Flame,
  Gift,
  History,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  FamilyProfile,
  RewardPoolItem,
  RewardRarity,
  StreakRuleConfig,
  TodoList,
  TreasureChestConfig,
} from '@shared/types';
import type { RewardsView } from '@shared/rewardsVisibility';
import {
  adjustMemberPointsApi,
  adjustMemberStreakApi,
  deleteRewardApi,
  fetchRewardsApi,
  fulfillVoucherApi,
  saveRewardsConfigApi,
  seedDefaultFamilyTasksApi,
} from '../api';
import { useI18n } from '../i18n';
import { Dialog } from './ui/Dialog';

interface RewardsAdminViewProps {
  profiles: FamilyProfile[];
  todoLists: TodoList[];
  onTodoListsChanged?: (next: TodoList[]) => void;
  /** Importing template tasks needs the admin session. */
  canSeedTasks?: boolean;
}

const RARITY_OPTIONS: Array<{ value: RewardRarity; de: string; en: string }> = [
  { value: 'common', de: 'Gewöhnlich', en: 'Common' },
  { value: 'rare', de: 'Selten', en: 'Rare' },
  { value: 'epic', de: 'Episch', en: 'Epic' },
  { value: 'legendary', de: 'Legendär', en: 'Legendary' },
];

export function RewardsAdminView({
  profiles,
  todoLists,
  onTodoListsChanged,
  canSeedTasks = true,
}: RewardsAdminViewProps) {
  const { lang } = useI18n();
  const [subTab, setSubTab] = useState<'chests' | 'pool' | 'vouchers' | 'tasks'>('chests');
  const [data, setData] = useState<RewardsView | null>(null);
  const [chests, setChests] = useState<TreasureChestConfig[]>([]);
  const [rewards, setRewards] = useState<RewardPoolItem[]>([]);
  const [streakRule, setStreakRule] = useState<StreakRuleConfig>({
    enabled: true,
    requiredDays: 5,
    bonusChestId: 'chest-streak',
    onlyDailyTasks: true,
  });
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Reward Pool Modal (no backdrop click-to-close!)
  const [editingReward, setEditingReward] = useState<RewardPoolItem | null>(null);
  const [deletingReward, setDeletingReward] = useState<RewardPoolItem | null>(null);

  // Manual Points Adjustment inputs per profile
  const [pointsDelta, setPointsDelta] = useState<Record<string, string>>({});
  const [pointsReason, setPointsReason] = useState<Record<string, string>>({});

  const showMsg = (kind: 'ok' | 'err', text: string) => {
    setBanner({ kind, text });
    window.setTimeout(() => setBanner((p) => (p?.text === text ? null : p)), 4000);
  };

  const load = useCallback(async () => {
    const res = await fetchRewardsApi().catch(() => null);
    if (res?.ok && res.rewards) {
      setData(res.rewards);
      setChests(res.rewards.chests);
      setRewards(res.rewards.rewards);
      setStreakRule(res.rewards.streakRule);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const profileNames = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of profiles) m.set(p.id, p.displayName || p.name);
    return m;
  }, [profiles]);

  const persistConfig = async (
    nextChests = chests,
    nextRewards = rewards,
    nextStreak = streakRule
  ) => {
    setSaving(true);
    try {
      const res = await saveRewardsConfigApi({
        chests: nextChests,
        rewards: nextRewards,
        streakRule: nextStreak,
      });
      if (!res.ok || !res.rewards) {
        showMsg('err', res.error || (lang === 'de' ? 'Speichern fehlgeschlagen.' : 'Save failed.'));
        return;
      }
      setData(res.rewards);
      setChests(res.rewards.chests);
      setRewards(res.rewards.rewards);
      setStreakRule(res.rewards.streakRule);
      showMsg('ok', lang === 'de' ? 'Gespeichert.' : 'Saved.');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenNewReward = () => {
    setEditingReward({
      id: '',
      title: '',
      description: '',
      icon: '🎁',
      rarity: 'common',
      weight: 30,
      chestIds: ['chest-bronze', 'chest-streak'],
      directRedeemEnabled: false,
      directCost: 80,
      stock: null,
      cooldownHours: null,
      active: true,
    });
  };

  const handleSaveRewardModal = async () => {
    if (!editingReward || !editingReward.title.trim()) return;
    const isNew = !editingReward.id;
    const cleaned: RewardPoolItem = {
      ...editingReward,
      id: isNew ? `rew-${Date.now()}` : editingReward.id,
      title: editingReward.title.trim(),
      description: editingReward.description?.trim() || undefined,
      weight: Math.max(1, Math.round(Number(editingReward.weight) || 10)),
      directCost: editingReward.directRedeemEnabled
        ? Math.max(1, Math.round(Number(editingReward.directCost) || 50))
        : editingReward.directCost,
    };
    const nextRewards = isNew
      ? [cleaned, ...rewards]
      : rewards.map((r) => (r.id === cleaned.id ? cleaned : r));
    await persistConfig(chests, nextRewards, streakRule);
    setEditingReward(null);
  };

  const handleDeleteReward = async () => {
    if (!deletingReward) return;
    setSaving(true);
    try {
      const res = await deleteRewardApi(deletingReward.id);
      if (!res.ok || !res.rewards) {
        showMsg('err', res.error || (lang === 'de' ? 'Löschen fehlgeschlagen.' : 'Delete failed.'));
        return;
      }
      // Only the pool: unsaved edits of chests and streak rule stay in the form
      setData(res.rewards);
      setRewards(res.rewards.rewards);
      showMsg('ok', lang === 'de' ? 'Belohnung gelöscht.' : 'Reward deleted.');
    } finally {
      setSaving(false);
      setDeletingReward(null);
    }
  };

  const handleAdjustPoints = async (profileId: string) => {
    const delta = Math.round(Number(pointsDelta[profileId] || 0));
    if (!delta) return;
    const res = await adjustMemberPointsApi({
      profileId,
      delta,
      reason: pointsReason[profileId] || undefined,
    });
    if (!res.ok || !res.rewards) {
      showMsg('err', res.error || 'Error');
      return;
    }
    setData(res.rewards);
    setPointsDelta((prev) => ({ ...prev, [profileId]: '' }));
    setPointsReason((prev) => ({ ...prev, [profileId]: '' }));
    showMsg('ok', lang === 'de' ? 'Punkte angepasst.' : 'Points updated.');
  };

  const handleResetStreak = async (profileId: string) => {
    const res = await adjustMemberStreakApi({ profileId, reset: true });
    if (res.ok && res.rewards) {
      setData(res.rewards);
      showMsg('ok', lang === 'de' ? 'Streak zurückgesetzt.' : 'Streak reset.');
    }
  };

  const handleFulfill = async (voucherId: string) => {
    const res = await fulfillVoucherApi(voucherId);
    if (res.ok && res.rewards) {
      setData(res.rewards);
      showMsg('ok', lang === 'de' ? 'Gutschein abgehakt.' : 'Voucher redeemed.');
    }
  };

  const handleSeedTasks = async () => {
    const res = await seedDefaultFamilyTasksApi(todoLists[0]?.id);
    if (res.ok && res.todoLists) {
      onTodoListsChanged?.(res.todoLists);
      showMsg(
        'ok',
        lang === 'de'
          ? `${res.addedCount ?? 0} Alltags-Aufgaben hinzugefügt.`
          : `Added ${res.addedCount ?? 0} default family tasks.`
      );
    }
  };

  const linkedTasks = useMemo(
    () =>
      todoLists.flatMap((l) =>
        l.items
          .filter((it) => it.linkedChestId || it.unlocksBonusChestId || (it.points ?? 0) > 0)
          .map((it) => ({ listName: l.name, item: it }))
      ),
    [todoLists]
  );

  return (
    <div className="space-y-5">
      {/* Header & Sub-Tabs */}
      <div className="np-card flex flex-wrap items-center justify-between gap-3 rounded-3xl p-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-2xl border border-amber-500/35 bg-amber-500/15 text-amber-300">
            <Gift className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-white">
              {lang === 'de' ? 'Belohnungen & Schatztruhen' : 'Rewards & Treasure Chests'}
            </h2>
            <p className="text-[11px] text-slate-400">
              {lang === 'de'
                ? 'Schatztruhen, 5-Tage-Streak-Regel, Belohnungs-Pool und Gutscheine zentral verwalten.'
                : 'Manage treasure chests, 5-day streak rules, reward pools, and vouchers.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1 rounded-2xl border border-slate-800 bg-slate-950 p-1">
          {(
            [
              { id: 'chests', de: 'Truhen & Streak', en: 'Chests & Streak' },
              { id: 'pool', de: `Belohnungs-Pool (${rewards.length})`, en: `Rewards (${rewards.length})` },
              { id: 'vouchers', de: 'Gutscheine & Verlauf', en: 'Vouchers & Ledger' },
              { id: 'tasks', de: 'Aufgaben-Verknüpfung', en: 'Linked Tasks' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                subTab === t.id
                  ? 'bg-amber-500/20 text-amber-200'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {lang === 'de' ? t.de : t.en}
            </button>
          ))}
        </div>
      </div>

      {banner && (
        <div
          className={`flex items-center justify-between rounded-2xl border px-4 py-2.5 text-xs ${
            banner.kind === 'ok'
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
              : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* ── SUB-TAB 1: CHESTS & 5-DAY STREAK ── */}
      {subTab === 'chests' && (
        <div className="space-y-5">
          {/* Chests Config */}
          <div className="np-card space-y-4 rounded-3xl p-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">
                {lang === 'de' ? 'Schatztruhen-Stufen' : 'Treasure Chest Tiers'}
              </h3>
              <button
                type="button"
                disabled={saving}
                onClick={() => void persistConfig()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{lang === 'de' ? 'Speichern' : 'Save'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {chests.map((c) => (
                <div
                  key={c.id}
                  className="space-y-2.5 rounded-2xl border border-slate-800 bg-slate-950/70 p-4 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-lg">{c.icon || '🎁'}</span>
                      <input
                        type="text"
                        value={c.name}
                        onChange={(e) =>
                          setChests((prev) =>
                            prev.map((x) => (x.id === c.id ? { ...x, name: e.target.value } : x))
                          )
                        }
                        className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 font-semibold text-white"
                      />
                    </div>
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300">
                      <input
                        type="checkbox"
                        checked={c.active}
                        onChange={(e) =>
                          setChests((prev) =>
                            prev.map((x) => (x.id === c.id ? { ...x, active: e.target.checked } : x))
                          )
                        }
                        className="accent-emerald-400"
                      />
                      <span>{lang === 'de' ? 'Aktiv' : 'Active'}</span>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[10px] text-slate-400">
                        {lang === 'de' ? 'Beschreibung' : 'Description'}
                      </label>
                      <input
                        type="text"
                        value={c.description ?? ''}
                        onChange={(e) =>
                          setChests((prev) =>
                            prev.map((x) => (x.id === c.id ? { ...x, description: e.target.value } : x))
                          )
                        }
                        className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-slate-200"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[10px] text-slate-400">
                        {lang === 'de' ? 'Punkte-Kosten' : 'Point cost'}
                      </label>
                      <input
                        type="number"
                        min={0}
                        step={10}
                        value={c.cost}
                        onChange={(e) =>
                          setChests((prev) =>
                            prev.map((x) =>
                              x.id === c.id ? { ...x, cost: Math.max(0, Number(e.target.value) || 0) } : x
                            )
                          )
                        }
                        className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-amber-300"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 5-Day Streak Rule */}
          <div className="np-card space-y-4 rounded-3xl p-5">
            <div className="flex items-center gap-2">
              <Flame className="h-4 w-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">
                {lang === 'de' ? '5-Tage-Wochen-Streak-Regel' : '5-Day Weekly Streak Rule'}
              </h3>
            </div>
            <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
              <label className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5">
                <input
                  type="checkbox"
                  checked={streakRule.enabled}
                  onChange={(e) => setStreakRule({ ...streakRule, enabled: e.target.checked })}
                  className="accent-emerald-400"
                />
                <span>{lang === 'de' ? 'Streak-Bonus aktiv' : 'Streak bonus active'}</span>
              </label>

              <div>
                <label className="mb-1 block text-[10px] text-slate-400">
                  {lang === 'de' ? 'Tage in Folge für Bonus' : 'Consecutive days'}
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={streakRule.requiredDays}
                  onChange={(e) =>
                    setStreakRule({
                      ...streakRule,
                      requiredDays: Math.max(1, Math.min(30, Number(e.target.value) || 5)),
                    })
                  }
                  className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-emerald-300"
                />
              </div>

              <div>
                <label className="mb-1 block text-[10px] text-slate-400">
                  {lang === 'de' ? 'Automatische Bonus-Truhe' : 'Automatic Bonus Chest'}
                </label>
                <select
                  value={streakRule.bonusChestId}
                  onChange={(e) => setStreakRule({ ...streakRule, bonusChestId: e.target.value })}
                  className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-white"
                >
                  {chests.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.icon} {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Per-Member Points & Streak Controls */}
          <div className="np-card space-y-3 rounded-3xl p-5">
            <div className="flex items-center gap-2">
              <Coins className="h-4 w-4 text-amber-400" />
              <h3 className="text-sm font-semibold text-white">
                {lang === 'de' ? 'Kontostand & Streak pro Mitglied' : 'Member Points & Streaks'}
              </h3>
            </div>
            <div className="space-y-2">
              {profiles.map((p) => {
                const acc = data?.accounts[p.id];
                return (
                  <div
                    key={p.id}
                    className="flex flex-col gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 p-3 text-xs lg:flex-row lg:items-center lg:justify-between"
                  >
                    <div className="flex items-center gap-3">
                      <span className="font-semibold text-white">{p.displayName || p.name}</span>
                      <span className="rounded-md bg-amber-500/15 px-2 py-0.5 font-mono text-amber-300">
                        {acc?.points ?? 0} Pkt.
                      </span>
                      <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-emerald-300">
                        🔥 {acc?.currentStreak ?? 0} {lang === 'de' ? 'Tage' : 'days'}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="number"
                        value={pointsDelta[p.id] ?? ''}
                        onChange={(e) => setPointsDelta((prev) => ({ ...prev, [p.id]: e.target.value }))}
                        placeholder="+/- Pkt."
                        className="w-24 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1.5 font-mono text-xs text-white"
                      />
                      <input
                        type="text"
                        value={pointsReason[p.id] ?? ''}
                        onChange={(e) => setPointsReason((prev) => ({ ...prev, [p.id]: e.target.value }))}
                        placeholder={lang === 'de' ? 'Grund…' : 'Reason…'}
                        className="w-40 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1.5 text-xs text-white"
                      />
                      <button
                        type="button"
                        onClick={() => void handleAdjustPoints(p.id)}
                        className="rounded-lg bg-cyan-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/30"
                      >
                        {lang === 'de' ? 'Buchen' : 'Apply'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleResetStreak(p.id)}
                        title={lang === 'de' ? 'Streak zurücksetzen' : 'Reset streak'}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-400 hover:text-rose-300"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>{lang === 'de' ? 'Reset' : 'Reset'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ── SUB-TAB 2: REWARD POOL ── */}
      {subTab === 'pool' && (
        <div className="np-card space-y-4 rounded-3xl p-5">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">
              {lang === 'de' ? 'Belohnungs-Pool' : 'Reward Pool'}
            </h3>
            <button
              type="button"
              onClick={handleOpenNewReward}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{lang === 'de' ? 'Neue Belohnung' : 'New Reward'}</span>
            </button>
          </div>

          <div className="space-y-2">
            {rewards.map((r) => (
              <div
                key={r.id}
                className="flex flex-col gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 p-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-white">
                      {r.icon || '🎁'} {r.title}
                    </span>
                    <span className="rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                      {r.rarity} · w:{r.weight}
                    </span>
                    {r.directRedeemEnabled && (
                      <span className="rounded-md border border-cyan-500/35 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                        {lang === 'de' ? 'Direkt' : 'Direct'}: {r.directCost} Pkt.
                      </span>
                    )}
                    {!r.active && (
                      <span className="rounded-md bg-rose-500/15 px-1.5 py-0.5 text-[10px] text-rose-300">
                        {lang === 'de' ? 'Inaktiv' : 'Inactive'}
                      </span>
                    )}
                  </div>
                  {r.description && <p className="text-[11px] text-slate-400">{r.description}</p>}
                  <div className="flex flex-wrap gap-1 text-[10px] text-slate-400">
                    {r.chestIds.map((cid) => {
                      const c = chests.find((x) => x.id === cid);
                      return (
                        <span key={cid} className="rounded bg-slate-900 px-1.5 py-0.5">
                          {c ? `${c.icon ?? ''} ${c.name}` : cid}
                        </span>
                      );
                    })}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEditingReward({ ...r, chestIds: [...r.chestIds] })}
                    aria-label={lang === 'de' ? `${r.title} bearbeiten` : `Edit ${r.title}`}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 hover:text-white"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeletingReward(r)}
                    aria-label={lang === 'de' ? `${r.title} löschen` : `Delete ${r.title}`}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-500 hover:text-rose-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── SUB-TAB 3: VOUCHERS & LEDGER ── */}
      {subTab === 'vouchers' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="np-card space-y-3 rounded-3xl p-5">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">
                {lang === 'de' ? 'Eingelöste & offene Gutscheine' : 'Member Vouchers'}
              </h3>
            </div>
            {(data?.vouchers ?? []).length === 0 ? (
              <p className="text-xs text-slate-500">
                {lang === 'de' ? 'Noch keine Gutscheine vorhanden.' : 'No vouchers yet.'}
              </p>
            ) : (
              <div className="max-h-[380px] space-y-2 overflow-y-auto pr-1">
                {(data?.vouchers ?? []).map((v) => (
                  <div
                    key={v.id}
                    className="flex items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 p-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-white">
                        {v.icon || '🎟️'} {v.title}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {profileNames.get(v.profileId) || v.profileId}
                        {v.chestName ? ` · ${v.chestName}` : ''} ·{' '}
                        {new Date(v.wonAt).toLocaleDateString(lang === 'de' ? 'de-DE' : 'en-US')}
                      </div>
                    </div>
                    {v.redeemed ? (
                      <span className="rounded-full bg-slate-800 px-2.5 py-1 text-[10px] text-slate-400">
                        {lang === 'de' ? '✓ Abgehakt' : '✓ Redeemed'}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleFulfill(v.id)}
                        className="shrink-0 rounded-xl bg-emerald-500 px-3 py-1.5 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400"
                      >
                        {lang === 'de' ? '✓ Eingelöst' : '✓ Fulfill'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="np-card space-y-3 rounded-3xl p-5">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-cyan-400" />
              <h3 className="text-sm font-semibold text-white">
                {lang === 'de' ? 'Letzte Punkte-Buchungen' : 'Recent Points Ledger'}
              </h3>
            </div>
            <div className="max-h-[380px] space-y-1.5 overflow-y-auto pr-1">
              {(data?.ledger ?? []).slice(0, 40).map((e) => (
                <div
                  key={e.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-950/60 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate text-slate-200">
                      <span className="font-semibold text-cyan-300">
                        {profileNames.get(e.profileId) || e.profileId}:
                      </span>{' '}
                      {e.reason}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 font-mono font-semibold tabular-nums ${
                      e.delta > 0 ? 'text-emerald-400' : e.delta < 0 ? 'text-rose-400' : 'text-slate-400'
                    }`}
                  >
                    {e.delta > 0 ? `+${e.delta}` : e.delta}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ── SUB-TAB 4: LINKED TASKS & TEMPLATES ── */}
      {subTab === 'tasks' && (
        <div className="np-card space-y-4 rounded-3xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-cyan-400" />
              <h3 className="text-sm font-semibold text-white">
                {lang === 'de' ? 'Aufgaben mit Punkten & Truhen-Verknüpfung' : 'Tasks with Points & Chest Links'}
              </h3>
            </div>
            {canSeedTasks && (
              <button
                type="button"
                onClick={() => void handleSeedTasks()}
                className="rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
              >
                {lang === 'de' ? '+ Alltags-Aufgaben ergänzen' : '+ Add Everyday Family Tasks'}
              </button>
            )}
          </div>
          <div className="space-y-1.5">
            {linkedTasks.map(({ listName, item }) => {
              const target = chests.find((c) => c.id === item.linkedChestId);
              const bonus = chests.find((c) => c.id === item.unlocksBonusChestId);
              return (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
                >
                  <div>
                    <span className="font-medium text-white">{item.title}</span>
                    <span className="ml-2 text-[10px] text-slate-500">· {listName}</span>
                  </div>
                  <div className="flex items-center gap-2 font-mono text-[11px]">
                    <span className="text-amber-300">+{item.points ?? 0} Pkt.</span>
                    {target && <span className="text-slate-400">→ {target.name}</span>}
                    {bonus && <span className="text-emerald-300">🎁 {bonus.name}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Delete confirmation (no backdrop close) ── */}
      {deletingReward && (
        <Dialog
          open={true}
          onClose={() => setDeletingReward(null)}
          role="alertdialog"
          ariaLabelledBy="reward-delete-title"
          panelClassName="w-full max-w-sm space-y-3 rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl"
        >
            <h3 id="reward-delete-title" className="text-sm font-bold text-white">
              {lang === 'de' ? 'Belohnung löschen?' : 'Delete reward?'}
            </h3>
            <p className="text-xs text-slate-300">
              <span className="font-semibold">
                {deletingReward.icon || '🎁'} {deletingReward.title}
              </span>{' '}
              {lang === 'de'
                ? 'wird aus dem Pool entfernt. Bereits gewonnene Gutscheine bleiben erhalten.'
                : 'will be removed from the pool. Vouchers already won are kept.'}
            </p>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                autoFocus
                onClick={() => setDeletingReward(null)}
                className="min-h-[44px] rounded-xl border border-slate-700 px-4 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                {lang === 'de' ? 'Abbrechen' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleDeleteReward()}
                className="min-h-[44px] rounded-xl bg-rose-500 px-4 text-xs font-semibold text-white hover:bg-rose-400 disabled:opacity-45"
              >
                {lang === 'de' ? 'Endgültig löschen' : 'Delete'}
              </button>
            </div>
        </Dialog>
      )}

      {/* ── Reward Editor Modal (Backdrop Click-to-Close strictly disabled!) ── */}
      {editingReward && (
        <Dialog
          open={true}
          onClose={() => setEditingReward(null)}
          ariaLabel={
            editingReward.id
              ? lang === 'de'
                ? 'Belohnung bearbeiten'
                : 'Edit Reward'
              : lang === 'de'
                ? 'Neue Belohnung'
                : 'New Reward'
          }
          panelClassName="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl"
        >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">
                {editingReward.id
                  ? lang === 'de'
                    ? 'Belohnung bearbeiten'
                    : 'Edit Reward'
                  : lang === 'de'
                    ? 'Neue Belohnung'
                    : 'New Reward'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingReward(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-4 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Icon</label>
                  <input
                    type="text"
                    value={editingReward.icon ?? ''}
                    onChange={(e) => setEditingReward({ ...editingReward, icon: e.target.value })}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-center text-base"
                  />
                </div>
                <div className="col-span-3">
                  <label className="mb-1 block text-[11px] text-slate-400">
                    {lang === 'de' ? 'Titel' : 'Title'}
                  </label>
                  <input
                    type="text"
                    value={editingReward.title}
                    onChange={(e) => setEditingReward({ ...editingReward, title: e.target.value })}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-slate-400">
                  {lang === 'de' ? 'Beschreibung' : 'Description'}
                </label>
                <input
                  type="text"
                  value={editingReward.description ?? ''}
                  onChange={(e) => setEditingReward({ ...editingReward, description: e.target.value })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">
                    {lang === 'de' ? 'Seltenheit' : 'Rarity'}
                  </label>
                  <select
                    value={editingReward.rarity}
                    onChange={(e) =>
                      setEditingReward({ ...editingReward, rarity: e.target.value as RewardRarity })
                    }
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-white"
                  >
                    {RARITY_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {lang === 'de' ? o.de : o.en}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">
                    {lang === 'de' ? 'Gewichtung (1–100)' : 'Weight (1–100)'}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={editingReward.weight}
                    onChange={(e) =>
                      setEditingReward({ ...editingReward, weight: Math.max(1, Number(e.target.value) || 10) })
                    }
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-white"
                  />
                </div>
              </div>

              {/* Multi-Checkbox Chest Assignment */}
              <div>
                <label className="mb-1.5 block text-[11px] font-medium text-slate-300">
                  {lang === 'de' ? 'Zugewiesene Schatztruhen' : 'Assigned Treasure Chests'}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {chests.map((c) => {
                    const checked = editingReward.chestIds.includes(c.id);
                    return (
                      <label
                        key={c.id}
                        className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 ${
                          checked
                            ? 'border-amber-500/50 bg-amber-500/10 text-amber-200'
                            : 'border-slate-800 bg-slate-950 text-slate-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setEditingReward({
                              ...editingReward,
                              chestIds: e.target.checked
                                ? [...editingReward.chestIds, c.id]
                                : editingReward.chestIds.filter((id) => id !== c.id),
                            })
                          }
                          className="accent-amber-400"
                        />
                        <span className="truncate">
                          {c.icon} {c.name}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Direct Redeem Option */}
              <div className="grid grid-cols-2 items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={Boolean(editingReward.directRedeemEnabled)}
                    onChange={(e) =>
                      setEditingReward({ ...editingReward, directRedeemEnabled: e.target.checked })
                    }
                    className="accent-cyan-400"
                  />
                  <span>{lang === 'de' ? 'Direkt-Shop aktiv' : 'Direct shop enabled'}</span>
                </label>
                <input
                  type="number"
                  min={1}
                  step={10}
                  disabled={!editingReward.directRedeemEnabled}
                  value={editingReward.directCost ?? 80}
                  onChange={(e) =>
                    setEditingReward({
                      ...editingReward,
                      directCost: Math.max(1, Number(e.target.value) || 50),
                    })
                  }
                  placeholder="Pkt."
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-cyan-300 disabled:opacity-40"
                />
              </div>

              {/* Optional Stock & Cooldown */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">
                    {lang === 'de' ? 'Bestand (leer = unbegrenzt)' : 'Stock (empty = unlimited)'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={editingReward.stock ?? ''}
                    onChange={(e) =>
                      setEditingReward({
                        ...editingReward,
                        stock: e.target.value === '' ? null : Math.max(0, Number(e.target.value)),
                      })
                    }
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">
                    {lang === 'de' ? 'Cooldown (Stunden, optional)' : 'Cooldown (hours, optional)'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={editingReward.cooldownHours ?? ''}
                    onChange={(e) =>
                      setEditingReward({
                        ...editingReward,
                        cooldownHours: e.target.value === '' ? null : Math.max(0, Number(e.target.value)),
                      })
                    }
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-white"
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={editingReward.active}
                  onChange={(e) => setEditingReward({ ...editingReward, active: e.target.checked })}
                  className="accent-emerald-400"
                />
                <span>{lang === 'de' ? 'Belohnung aktiv' : 'Reward active'}</span>
              </label>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-800 pt-3">
              <button
                type="button"
                onClick={() => setEditingReward(null)}
                className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                {lang === 'de' ? 'Abbrechen' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={saving || !editingReward.title.trim()}
                onClick={() => void handleSaveRewardModal()}
                className="rounded-xl bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-45"
              >
                {lang === 'de' ? 'Speichern' : 'Save'}
              </button>
            </div>
        </Dialog>
      )}
    </div>
  );
}
