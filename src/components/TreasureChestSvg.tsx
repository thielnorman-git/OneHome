import { useId } from 'react';
import type { ChestTier } from '@shared/types';

/**
 * `idle`: full colour and calm (affordable, but nothing to draw). `opening`: rattling while the
 * server draws. `open`: lid up, lock released, warm light.
 */
export type ChestArtState = 'locked' | 'idle' | 'ready' | 'opening' | 'open';
export type ChestArtSize = 'sm' | 'md' | 'lg' | 'xl';

interface Palette {
  woodBody: [string, string, string];
  woodLid: [string, string];
  metal: [string, string, string];
  woodEdge: string;
  grain: string;
  metalEdge: string;
  rivet: string;
  shine: string;
  lidPath: string;
}

const PALETTES: Record<ChestTier, Palette> = {
  // Oak and walnut with brushed copper
  bronze: {
    woodBody: ['#6b4226', '#4d2e19', '#311c0f'],
    woodLid: ['#875532', '#4a2b17'],
    metal: ['#e09f63', '#b56f32', '#7a441a'],
    woodEdge: '#24130a',
    grain: '#2c180c',
    metalEdge: '#532d11',
    rivet: '#f3c892',
    shine: '#fde68a',
    lidPath: 'M40 78 C40 44, 62 38, 100 38 C138 38, 160 44, 160 78 Z',
  },
  // Darker, slightly cool wood with steel bands and corner fittings
  silver: {
    woodBody: ['#4a4a52', '#35353d', '#222228'],
    woodLid: ['#5d5d66', '#35353d'],
    metal: ['#f1f5f9', '#c3cad3', '#6b7280'],
    woodEdge: '#141418',
    grain: '#1f1f25',
    metalEdge: '#4b5563',
    rivet: '#f8fafc',
    shine: '#f8fafc',
    lidPath: 'M40 78 C40 43, 62 37, 100 37 C138 37, 160 43, 160 78 Z',
  },
  // Mahogany with polished gold
  gold: {
    woodBody: ['#7c1d26', '#58121a', '#35090e'],
    woodLid: ['#9b2631', '#521118'],
    metal: ['#fef08a', '#f59e0b', '#b45309'],
    woodEdge: '#260508',
    grain: '#36090e',
    metalEdge: '#78350f',
    rivet: '#fffbeb',
    shine: '#fef9c3',
    lidPath: 'M40 78 C40 42, 62 36, 100 36 C138 36, 160 42, 160 78 Z',
  },
  // Charred wood with matt copper and ember fittings; an angular lid sets it apart from afar
  streak: {
    woodBody: ['#332b28', '#221c1a', '#120f0e'],
    woodLid: ['#423733', '#211b19'],
    metal: ['#c98763', '#9a5537', '#5c2b18'],
    woodEdge: '#0b0807',
    grain: '#0f0b0a',
    metalEdge: '#3d1b0e',
    rivet: '#e9a27b',
    shine: '#e9a27b',
    lidPath: 'M40 78 L40 54 L62 39 L138 39 L160 54 L160 78 Z',
  },
};

const SIZES: Record<ChestArtSize, string> = {
  sm: 'h-[22px] w-[26px]',
  md: 'h-[56px] w-[66px]',
  lg: 'h-[112px] w-[132px]',
  xl: 'h-[160px] w-[188px]',
};

/** Four-pointed star around (x, y) */
const star = (x: number, y: number, r: number) =>
  `M${x} ${y - r} L${x + r * 0.28} ${y - r * 0.28} L${x + r} ${y} L${x + r * 0.28} ${y + r * 0.28} L${x} ${y + r} L${x - r * 0.28} ${y + r * 0.28} L${x - r} ${y} L${x - r * 0.28} ${y - r * 0.28} Z`;

/** Hand-drawn treasure chest. Lid, lock, light and stars are separate layers (`index.css`). */
export function TreasureChestSvg({
  tier,
  state = 'idle',
  size = 'lg',
  testId = 'chest-art',
}: {
  tier: ChestTier;
  state?: ChestArtState;
  size?: ChestArtSize;
  testId?: string;
}) {
  // Every instance needs its own gradient ids; `useId` contains characters `url(#…)` cannot carry
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  // Stored data may carry a tier this release does not know
  const known = PALETTES[tier] ? tier : 'bronze';
  const p = PALETTES[known];
  const id = (name: string) => `chest-${uid}-${name}`;
  const fill = (name: string) => `url(#${id(name)})`;
  const metal = { fill: fill('metal'), stroke: p.metalEdge };

  return (
    <svg
      className={`oh-chest-art shrink-0 ${SIZES[size]}`}
      viewBox="16 10 168 142"
      data-testid={testId}
      data-tier={known}
      data-state={state}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={id('wood-body')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={p.woodBody[0]} />
          <stop offset="55%" stopColor={p.woodBody[1]} />
          <stop offset="100%" stopColor={p.woodBody[2]} />
        </linearGradient>
        <linearGradient id={id('wood-lid')} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={p.woodLid[0]} />
          <stop offset="100%" stopColor={p.woodLid[1]} />
        </linearGradient>
        <linearGradient id={id('metal')} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={p.metal[0]} />
          <stop offset="48%" stopColor={p.metal[1]} />
          <stop offset="100%" stopColor={p.metal[2]} />
        </linearGradient>
        {/* The light inside is the same warm amber for every tier */}
        <linearGradient id={id('beam')} x1="0" y1="1" x2="0" y2="0">
          <stop offset="0%" stopColor="#fcd34d" stopOpacity="0.75" />
          <stop offset="100%" stopColor="#f59e0b" stopOpacity="0" />
        </linearGradient>
        <radialGradient id={id('inner')} cx="50%" cy="60%" r="55%">
          <stop offset="0%" stopColor="#fef3c7" />
          <stop offset="60%" stopColor="#f59e0b" stopOpacity="0.7" />
          <stop offset="100%" stopColor="#b45309" stopOpacity="0" />
        </radialGradient>
      </defs>

      <ellipse className="chest-shadow" cx="100" cy="138" rx="68" ry="11" fill="#000" />

      <g className="chest-body">
        <rect x="42" y="76" width="116" height="58" rx="9" fill={fill('wood-body')} stroke={p.woodEdge} strokeWidth="2.5" />
        <path d="M48 95 H152 M48 115 H152" stroke={p.grain} strokeWidth="1.6" opacity="0.7" />
        <rect x="55" y="76" width="14" height="58" {...metal} strokeWidth="1.4" />
        <rect x="131" y="76" width="14" height="58" {...metal} strokeWidth="1.4" />
        <rect x="40" y="126" width="120" height="9" rx="4" {...metal} strokeWidth="1.4" />
        {[62, 138].map((x) =>
          [90, 112].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r="2.1" fill={p.rivet} />)
        )}
        {known === 'silver' && (
          <path d="M42 112 V134 H56 V128 H48 V112 Z M158 112 V134 H144 V128 H152 V112 Z" {...metal} strokeWidth="1.2" />
        )}
        {known === 'streak' && (
          // Embers glowing in the charred wood
          <path d="M74 102 l7 3 6 -2 M113 108 l8 -3 5 3 M80 122 l9 -2 M116 90 l8 2" stroke="#c2410c" strokeWidth="1.6" fill="none" strokeLinecap="round" />
        )}
      </g>

      <g className="chest-glow-inner">
        <polygon points="48,78 152,78 178,14 22,14" fill={fill('beam')} />
        <ellipse cx="100" cy="77" rx="54" ry="11" fill={fill('inner')} />
      </g>

      <g className="chest-lid">
        <path d={p.lidPath} fill={fill('wood-lid')} stroke={p.woodEdge} strokeWidth="2.5" strokeLinejoin="round" />
        <path d="M55 41 L69 39.5 L69 78 L55 78 Z M131 39.5 L145 41 L145 78 L131 78 Z" {...metal} strokeWidth="1.4" />
        <rect x="38" y="70" width="124" height="10" rx="4" {...metal} strokeWidth="1.6" />
        <path d="M74 45 C90 41, 110 41, 126 45" stroke={p.shine} strokeWidth="2.5" strokeLinecap="round" fill="none" opacity="0.4" />
      </g>

      <g className="chest-lock">
        {known === 'bronze' && (
          <>
            <circle cx="100" cy="80" r="13" {...metal} strokeWidth="2" />
            <circle cx="100" cy="78.5" r="2.7" fill="#2c1708" />
            <path d="M98.5 80 L101.5 80 L102.5 86 L97.5 86 Z" fill="#2c1708" />
          </>
        )}
        {known === 'silver' && (
          <>
            <rect x="86" y="66" width="28" height="28" rx="7" {...metal} strokeWidth="2" />
            <path d="M90 70 H110 V90 H90 Z" fill="none" stroke="#6b7280" strokeWidth="1" />
            <circle cx="100" cy="78" r="3" fill="#1f2937" />
            <path d="M98.6 80 L101.4 80 L102.4 86.5 L97.6 86.5 Z" fill="#1f2937" />
          </>
        )}
        {known === 'gold' && (
          <>
            <path d="M90 66 L93 56 L97 62 L100 53 L103 62 L107 56 L110 66 Z" {...metal} strokeWidth="1.2" strokeLinejoin="round" />
            <path d="M93 71 V66 a7 7 0 0 1 14 0 V71" fill="none" stroke={fill('metal')} strokeWidth="3" />
            <circle cx="100" cy="81" r="14" {...metal} strokeWidth="2" />
            {/* Coat of arms */}
            <path d="M93.5 74.5 H106.5 V81 C106.5 86 103 88.5 100 90 C97 88.5 93.5 86 93.5 81 Z" fill="#b91c1c" stroke="#fde68a" strokeWidth="1.2" />
          </>
        )}
        {known === 'streak' && (
          <>
            <path d="M82 64 H118 V84 C118 95 108 101 100 104 C92 101 82 95 82 84 Z" {...metal} strokeWidth="2" />
            {/* Flame crest */}
            <path d="M101 68 C103 76 112 78 112 87 C112 94 107 99 100 99 C93 99 88 94 88 87 C88 81 92 79 93 74 C96 76 97 79 97 81 C100 78 102 74 101 68 Z" fill="#ea580c" stroke="#7f1d1d" strokeWidth="1.4" strokeLinejoin="round" />
            <path d="M100 82 C102 86 106 87 106 91 C106 95 103 97 100 97 C97 97 94 95 94 91 C94 88 98 87 100 82 Z" fill="#fbbf24" />
          </>
        )}
      </g>

      <g className="chest-sparkles" fill="#fde68a">
        <path className="chest-sparkle" d={star(36, 62, 7)} />
        <path className="chest-sparkle" d={star(168, 52, 6)} />
        <path className="chest-sparkle" d={star(122, 24, 5)} />
      </g>
    </svg>
  );
}
