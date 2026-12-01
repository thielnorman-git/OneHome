interface SparklineProps {
  values: number[];
  stroke?: string;
  height?: number;
  unit?: string;
  label?: string;
}

export function Sparkline({
  values,
  stroke = '#22d3ee',
  height = 46,
  unit = '',
  label,
}: SparklineProps) {
  if (values.length < 2) {
    return (
      <div className="flex h-[46px] items-center text-[11px] text-slate-500">
        Collecting telemetry points...
      </div>
    );
  }

  const width = 220;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pad = 4;

  const coords = values.map((v, i) => {
    const x = (i / (values.length - 1)) * (width - pad * 2) + pad;
    const y = height - pad - ((v - min) / span) * (height - pad * 2);
    return { x, y };
  });

  const linePath = coords.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${height} L ${coords[0].x.toFixed(1)} ${height} Z`;
  const latest = values[values.length - 1];
  const gradId = `sp-${stroke.replace(/[^a-zA-Z0-9]/g, '')}-${label?.replace(/[^a-zA-Z0-9]/g, '') ?? 'g'}`;

  return (
    <div className="space-y-1">
      {label && (
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-slate-400">{label}</span>
          <span className="font-mono font-semibold text-slate-200">
            {latest}
            {unit ? ` ${unit}` : ''}
          </span>
        </div>
      )}
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full overflow-visible" style={{ height }}>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.32" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0.0" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill={`url(#${gradId})`} />
        <path d={linePath} fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}
