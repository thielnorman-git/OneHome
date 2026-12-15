import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import type { SmartHomeActionRequest, SmartHomeEntity } from '@shared/types';
import { hexToHs, hsToPoint, hsvToHex, kelvinToHex, pointToHs } from '../colorWheel';
import { CommitSlider } from './CommitSlider';

export const COLOR_SWATCHES = ['#ff3b30', '#ff7b3b', '#ffd4a3', '#34d399', '#22d3ee', '#818cf8', '#f472b6'];

interface Props {
  entity: SmartHomeEntity;
  lang: 'de' | 'en';
  /** Every change while the finger moves; the control store shows it at once and sends sparingly. */
  onChange: (request: SmartHomeActionRequest) => void;
  /** The control was released. */
  onCommit: (action: SmartHomeActionRequest['action']) => void;
}

/**
 * Controls that match what the lamp reports: a colour wheel with quick colours for colour lamps and a
 * warm-to-cold slider for white-spectrum lamps. Brightness is always the lamp card's own slider.
 */
export function LightColorControls({ entity, lang, onChange, onCommit }: Props) {
  const a = entity.attributes;
  const supportsColor = a.supportsColor === true;
  const supportsColorTemp = a.supportsColorTemp === true;
  const wheelRef = useRef<HTMLDivElement>(null);
  const hex = typeof a.hexColor === 'string' ? a.hexColor : '#22d3ee';
  const hs = hexToHs(hex);
  const marker = hsToPoint(hs);

  const minK = typeof a.minKelvin === 'number' ? a.minKelvin : 2000;
  const maxK = typeof a.maxKelvin === 'number' ? a.maxKelvin : 6500;
  const kelvin = typeof a.colorTempK === 'number' ? a.colorTempK : Math.round((minK + maxK) / 2 / 100) * 100;

  const fromPointer = (e: PointerEvent<HTMLDivElement>) => {
    const box = wheelRef.current?.getBoundingClientRect();
    if (!box) return;
    const next = pointToHs(e.clientX - box.left, e.clientY - box.top, box.width);
    onChange({ action: 'set_color', hexColor: hsvToHex(next.h, next.s) });
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 15 : 5;
    const moves: Record<string, [number, number]> = {
      ArrowRight: [step, 0],
      ArrowUp: [step, 0],
      ArrowLeft: [-step, 0],
      ArrowDown: [-step, 0],
    };
    const move = moves[e.key];
    if (!move) return;
    e.preventDefault();
    onChange({ action: 'set_color', hexColor: hsvToHex(hs.h + move[0], Math.max(hs.s, 0.5)) });
  };

  return (
    <div className="space-y-3" data-testid={`light-colors-${entity.id}`}>
      {supportsColorTemp && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>{lang === 'de' ? 'Farbtemperatur' : 'Color temperature'}</span>
            <span className="font-mono text-amber-200 tabular-nums" data-testid="ct-value">
              {kelvin}K
            </span>
          </div>
          <div
            aria-hidden
            className="h-1.5 rounded-full"
            style={{ background: `linear-gradient(90deg, ${kelvinToHex(minK)}, ${kelvinToHex((minK + maxK) / 2)}, ${kelvinToHex(maxK)})` }}
          />
          <div className="flex min-h-[44px] items-center gap-2">
            <span className="text-[10px] text-slate-500">{lang === 'de' ? 'Warm' : 'Warm'}</span>
            <CommitSlider
              label={`${lang === 'de' ? 'Farbtemperatur' : 'Color temperature'} ${entity.name}`}
              min={minK}
              max={maxK}
              step={100}
              value={Math.max(minK, Math.min(maxK, kelvin))}
              onChange={(colorTempK) => onChange({ action: 'set_color_temp', colorTempK })}
              onCommit={() => onCommit('set_color_temp')}
              className="accent-amber-300"
            />
            <span className="text-[10px] text-slate-500">{lang === 'de' ? 'Kalt' : 'Cold'}</span>
          </div>
        </div>
      )}

      {supportsColor && (
        <div className="space-y-2">
          <div className="text-[11px] text-slate-400">{lang === 'de' ? 'Farbe' : 'Color'}</div>
          <div className="flex flex-wrap items-center gap-3">
            <div
              ref={wheelRef}
              role="slider"
              tabIndex={0}
              aria-label={`${lang === 'de' ? 'Farbkreis' : 'Color wheel'} ${entity.name}`}
              aria-valuemin={0}
              aria-valuemax={360}
              aria-valuenow={hs.h}
              aria-valuetext={hex}
              data-testid={`color-wheel-${entity.id}`}
              onKeyDown={onKey}
              onKeyUp={() => onCommit('set_color')}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                fromPointer(e);
              }}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) fromPointer(e);
              }}
              onPointerUp={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
                onCommit('set_color');
              }}
              onPointerCancel={() => onCommit('set_color')}
              className="relative h-28 w-28 shrink-0 cursor-crosshair touch-none rounded-full border border-slate-700"
              style={{
                background:
                  'radial-gradient(circle closest-side, #fff, rgba(255,255,255,0)), conic-gradient(#f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)',
              }}
            >
              <span
                className="pointer-events-none absolute h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow"
                style={{ left: `${marker.left}%`, top: `${marker.top}%`, backgroundColor: hex }}
              />
            </div>
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
              {COLOR_SWATCHES.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  aria-label={`${lang === 'de' ? 'Farbe' : 'Color'} ${swatch}`}
                  onClick={() => {
                    onChange({ action: 'set_color', hexColor: swatch });
                    onCommit('set_color');
                  }}
                  className="flex h-[44px] w-[44px] items-center justify-center"
                >
                  <span
                    className={`h-6 w-6 rounded-full border transition ${
                      hex.toLowerCase() === swatch ? 'border-white ring-1 ring-white/60' : 'border-slate-700'
                    }`}
                    style={{ backgroundColor: swatch }}
                  />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
