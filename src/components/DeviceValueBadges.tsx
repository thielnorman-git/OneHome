import type { SmartHomeEntity } from '@shared/types';
import { deviceValueBadges, type BadgeTone } from '../deviceValues';
import { useI18n } from '../i18n';

const TONE: Record<BadgeTone, string> = {
  neutral: 'border-slate-700 bg-slate-900 text-slate-300',
  info: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300',
  warn: 'border-amber-500/40 bg-amber-500/15 text-amber-200',
};

/** Small status badges for the extra readings of a device; renders nothing when there are none. */
export function DeviceValueBadges({ entity, className = '' }: { entity: SmartHomeEntity; className?: string }) {
  const { lang } = useI18n();
  const badges = deviceValueBadges(entity, lang === 'de' ? 'de' : 'en');
  if (badges.length === 0) return null;
  return (
    <div className={`flex flex-wrap gap-1 ${className}`} data-testid={`value-badges-${entity.id}`}>
      {badges.map((b) => (
        <span
          key={b.key}
          data-badge={b.key}
          className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${TONE[b.tone]}`}
        >
          {b.label}
        </span>
      ))}
    </div>
  );
}
