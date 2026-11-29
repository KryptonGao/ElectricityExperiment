import { RHEOSTAT_TRACK, type RheostatState, type SwitchState, type TwoTerminalState } from '../../circuit/components/passive';
import { SCH } from './sources';
import type { ComponentRenderer, RendererProps } from './types';

/* ---------------- Switch ---------------- */

function SwitchRealistic({ comp }: RendererProps<SwitchState>) {
  const closed = comp.params.closed === true;
  return (
    <g>
      <g filter="url(#f-shadow)">
        <rect x={-56} y={-26} width={112} height={52} rx={8} fill="url(#g-ceramic)" stroke="#bfb59c" />
      </g>
      <rect x={-60} y={-4} width={34} height={8} fill="url(#g-copper)" />
      <rect x={30} y={-4} width={30} height={8} fill="url(#g-copper)" />
      {/* hinge */}
      <rect x={-36} y={-9} width={14} height={18} rx={2} fill="url(#g-brass)" stroke="#7a5a18" strokeWidth={0.6} />
      {/* clip */}
      <rect x={28} y={-10} width={4} height={20} rx={1} fill="url(#g-brass)" />
      <rect x={38} y={-10} width={4} height={20} rx={1} fill="url(#g-brass)" />
      {/* blade */}
      <g
        data-action="toggle"
        style={{ cursor: 'pointer', transition: 'transform 160ms ease-out' }}
        transform={`rotate(${closed ? 0 : -34} -29 0)`}
      >
        <rect x={-34} y={-14} width={92} height={28} fill="transparent" />
        {!closed && <rect x={-29} y={-1} width={74} height={6} rx={2} fill="#000" opacity={0.15} transform="translate(4,6)" />}
        <rect x={-29} y={-3} width={74} height={6} rx={2} fill="url(#g-copper)" stroke="#7d4220" strokeWidth={0.6} />
        <rect x={43} y={-7} width={16} height={14} rx={5} fill="url(#g-plastic-dark)" />
        <circle cx={-29} cy={0} r={3} fill="url(#g-metal)" stroke="#555" strokeWidth={0.5} />
      </g>
    </g>
  );
}

function SwitchSchematic({ comp }: RendererProps<SwitchState>) {
  const closed = comp.params.closed === true;
  return (
    <g>
      <line x1={-60} y1={0} x2={-24} y2={0} stroke={SCH} strokeWidth={2} />
      <line x1={24} y1={0} x2={60} y2={0} stroke={SCH} strokeWidth={2} />
      <g data-action="toggle" style={{ cursor: 'pointer' }}>
        <rect x={-30} y={-28} width={60} height={36} fill="transparent" />
        <line
          x1={-24}
          y1={0}
          x2={closed ? 24 : 18}
          y2={closed ? 0 : -24}
          stroke={SCH}
          strokeWidth={2.2}
          strokeLinecap="round"
        />
      </g>
      <circle cx={-24} cy={0} r={3} fill="#fff" stroke={SCH} strokeWidth={1.6} />
      <circle cx={24} cy={0} r={3} fill="#fff" stroke={SCH} strokeWidth={1.6} />
    </g>
  );
}

/* ---------------- Fixed resistor ---------------- */

const BAND_COLORS = ['#111', '#7b3f12', '#d32f2f', '#f57c00', '#fdd835', '#2e7d32', '#1565c0', '#7b1fa2', '#9e9e9e', '#fafafa'];

/** 4-band colour code: two digits, multiplier, gold tolerance. */
export function colorBands(r: number): string[] {
  if (!(r > 0)) return [BAND_COLORS[0], BAND_COLORS[0], BAND_COLORS[0], '#c9a227'];
  let m = Math.floor(Math.log10(r)) - 1;
  let d = Math.round(r / 10 ** m);
  if (d >= 100) {
    d = 10;
    m += 1;
  }
  const mult = m === -1 ? '#c9a227' : m === -2 ? '#c0c0c0' : BAND_COLORS[Math.max(0, Math.min(9, m))];
  return [BAND_COLORS[Math.floor(d / 10)], BAND_COLORS[d % 10], mult, '#c9a227'];
}

function ResistorRealistic({ comp, state }: RendererProps<TwoTerminalState>) {
  const bands = colorBands(Number(comp.params.resistance));
  const hot = state && state.power > 2;
  return (
    <g>
      <line x1={-60} y1={0} x2={-30} y2={0} stroke="url(#g-metal)" strokeWidth={3} />
      <line x1={30} y1={0} x2={60} y2={0} stroke="url(#g-metal)" strokeWidth={3} />
      <g filter="url(#f-soft)">
        <path
          d="M-34,-8 q0,-5 6,-5 h4 q4,0 6,2 h36 q2,-2 6,-2 h4 q6,0 6,5 v16 q0,5 -6,5 h-4 q-4,0 -6,-2 h-36 q-2,2 -6,2 h-4 q-6,0 -6,-5 z"
          fill={hot ? '#e9a07a' : '#dcc39a'}
          stroke="#a68a5c"
          strokeWidth={0.8}
        />
      </g>
      <rect x={-34} y={-13} width={68} height={7} rx={3} fill="#fff" opacity={0.25} />
      {bands.map((c, i) => (
        <rect key={i} x={[-24, -14, -4, 18][i]} y={-12} width={5} height={24} fill={c} opacity={0.95} />
      ))}
    </g>
  );
}

function ResistorSchematic() {
  return (
    <g>
      <line x1={-60} y1={0} x2={-26} y2={0} stroke={SCH} strokeWidth={2} />
      <line x1={26} y1={0} x2={60} y2={0} stroke={SCH} strokeWidth={2} />
      <rect x={-26} y={-9} width={52} height={18} fill="#fff" stroke={SCH} strokeWidth={2} />
    </g>
  );
}

/* ---------------- Sliding rheostat ---------------- */

export const sliderX = (position: number) => -RHEOSTAT_TRACK / 2 + RHEOSTAT_TRACK * position;

function RheostatRealistic({ comp, state }: RendererProps<RheostatState>) {
  const pos = Number(comp.params.position ?? 1);
  const xs = sliderX(pos);
  const turns = Array.from({ length: 56 }, (_, i) => -84 + i * 3);
  return (
    <g>
      <g filter="url(#f-shadow)">
        {/* end brackets */}
        <rect x={-114} y={-56} width={24} height={112} rx={4} fill="url(#g-plastic-dark)" />
        <rect x={90} y={-56} width={24} height={112} rx={4} fill="url(#g-plastic-dark)" />
        {/* porcelain tube */}
        <rect x={-92} y={4} width={184} height={38} rx={6} fill="url(#g-ceramic)" />
      </g>
      {/* resistance wire winding */}
      {turns.map((x) => (
        <line key={x} x1={x} y1={6} x2={x + 2.4} y2={40} stroke="#7d8088" strokeWidth={1.4} />
      ))}
      <rect x={-86} y={6} width={172} height={8} fill="#fff" opacity={0.3} />
      {state?.overCurrent && <rect x={-86} y={4} width={172} height={38} fill="#ff4d1a" opacity={0.55} filter="url(#f-blur)" className="animate-pulse" />}
      {/* tube end caps with A / B straps */}
      <rect x={-94} y={14} width={6} height={18} fill="url(#g-metal-h)" />
      <rect x={88} y={14} width={6} height={18} fill="url(#g-metal-h)" />
      {/* metal bar */}
      <rect x={-96} y={-45} width={192} height={10} rx={2} fill="url(#g-metal)" stroke="#7d868f" strokeWidth={0.6} />
      {/* name plate */}
      <rect x={-34} y={44} width={68} height={13} rx={2} fill="#e5e7eb" stroke="#9ca3af" strokeWidth={0.6} />
      <text x={0} y={53.5} fontSize={8} textAnchor="middle" fill="#374151" fontWeight={600}>
        {`${comp.params.maxResistance}Ω ${comp.params.ratedCurrent}A`}
      </text>
      {/* slider */}
      <g data-action="slider" style={{ cursor: 'ew-resize' }} transform={`translate(${xs},0)`}>
        <rect x={-18} y={-64} width={36} height={76} fill="transparent" />
        <path d="M-5,-30 L-4,8 L4,8 L5,-30 Z" fill="url(#g-metal-h)" stroke="#6b7280" strokeWidth={0.5} />
        <rect x={-6} y={4} width={12} height={4} rx={1} fill="url(#g-brass)" />
        <rect x={-13} y={-52} width={26} height={24} rx={4} fill="url(#g-plastic-blue)" stroke="#16305a" strokeWidth={0.8} filter="url(#f-soft)" />
        <rect x={-9} y={-62} width={18} height={12} rx={3} fill="url(#g-plastic-dark)" />
        <line x1={-5} y1={-56} x2={5} y2={-56} stroke="#9ca3af" strokeWidth={1} />
      </g>
    </g>
  );
}

function RheostatSchematic({ comp }: RendererProps<RheostatState>) {
  const xs = sliderX(Number(comp.params.position ?? 1));
  return (
    <g>
      <line x1={-100} y1={40} x2={-80} y2={40} stroke={SCH} strokeWidth={2} />
      <line x1={80} y1={40} x2={100} y2={40} stroke={SCH} strokeWidth={2} />
      <rect x={-80} y={31} width={160} height={18} fill="#fff" stroke={SCH} strokeWidth={2} />
      <line x1={-100} y1={-40} x2={100} y2={-40} stroke={SCH} strokeWidth={2} />
      <g data-action="slider" style={{ cursor: 'ew-resize' }} transform={`translate(${xs},0)`}>
        <rect x={-12} y={-46} width={24} height={80} fill="transparent" />
        <line x1={0} y1={-40} x2={0} y2={20} stroke={SCH} strokeWidth={2} />
        <path d="M-6,18 L0,30 L6,18 Z" fill={SCH} />
        <circle cx={0} cy={-40} r={3} fill={SCH} />
      </g>
    </g>
  );
}

export const switchRenderer: ComponentRenderer<SwitchState> = { realistic: SwitchRealistic, schematic: SwitchSchematic };
export const resistorRenderer: ComponentRenderer<TwoTerminalState> = { realistic: ResistorRealistic, schematic: ResistorSchematic };
export const rheostatRenderer: ComponentRenderer<RheostatState> = { realistic: RheostatRealistic, schematic: RheostatSchematic };
