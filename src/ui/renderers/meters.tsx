import type { MeterState } from '../../circuit/components/meters';
import { useSpring } from '../hooks';
import { SCH } from './sources';
import type { ComponentRenderer, RendererProps } from './types';

const SWEEP = 45; // degrees each side of vertical
const PIVOT_Y = 18;
const ARC_R = 58;

interface ScaleSpec {
  top: { full: number; labels: string[] };
  bottom: { full: number; labels: string[] };
  unit: 'A' | 'V';
}

const SCALES: Record<'ammeter' | 'voltmeter', ScaleSpec> = {
  ammeter: { unit: 'A', top: { full: 3, labels: ['0', '1', '2', '3'] }, bottom: { full: 0.6, labels: ['0', '0.2', '0.4', '0.6'] } },
  voltmeter: { unit: 'V', top: { full: 15, labels: ['0', '5', '10', '15'] }, bottom: { full: 3, labels: ['0', '1', '2', '3'] } },
};

const rad = (deg: number) => (deg * Math.PI) / 180;
const polar = (r: number, deg: number) => ({ x: Math.sin(rad(deg)) * r, y: PIVOT_Y - Math.cos(rad(deg)) * r });

export function needleAngle(deflection: number): number {
  const d = Math.max(-0.07, Math.min(1.07, deflection));
  return -SWEEP + 2 * SWEEP * d;
}

function Dial({ spec }: { spec: ScaleSpec }) {
  const ticks = [];
  for (let i = 0; i <= 30; i++) {
    const a = -SWEEP + (2 * SWEEP * i) / 30;
    const len = i % 10 === 0 ? 9 : i % 5 === 0 ? 6.5 : 4;
    const p1 = polar(ARC_R, a);
    const p2 = polar(ARC_R + len, a);
    ticks.push(<line key={i} x1={p1.x} y1={p1.y} x2={p2.x} y2={p2.y} stroke="#111" strokeWidth={i % 5 === 0 ? 1 : 0.6} />);
  }
  const arcPath = (r: number) => {
    const a = polar(r, -SWEEP);
    const b = polar(r, SWEEP);
    return `M${a.x},${a.y} A${r},${r} 0 0 1 ${b.x},${b.y}`;
  };
  return (
    <g>
      <path d={arcPath(ARC_R)} stroke="#111" strokeWidth={0.9} fill="none" />
      <path d={arcPath(ARC_R - 6)} stroke="#c4c9cf" strokeWidth={3} fill="none" />
      {ticks}
      {spec.top.labels.map((l, i) => {
        const p = polar(ARC_R + 16, -SWEEP + (2 * SWEEP * i) / 3);
        return (
          <text key={`t${i}`} x={p.x} y={p.y + 3} fontSize={8} textAnchor="middle" fill="#111" fontWeight={600}>
            {l}
          </text>
        );
      })}
      {spec.bottom.labels.map((l, i) => {
        const p = polar(ARC_R - 13, -SWEEP + (2 * SWEEP * i) / 3);
        return (
          <text key={`b${i}`} x={p.x} y={p.y + 3} fontSize={6.5} textAnchor="middle" fill="#1d4ed8">
            {l}
          </text>
        );
      })}
    </g>
  );
}

function MeterRealistic({ comp, state }: RendererProps<MeterState>) {
  const spec = SCALES[comp.type === 'voltmeter' ? 'voltmeter' : 'ammeter'];
  const angle = useSpring(needleAngle(state?.deflection ?? 0), { stiffness: 90, damping: 9 });
  const tip = polar(66, angle);
  const tail = polar(-10, angle);
  const alarm = state?.overRange || state?.reversed;
  return (
    <g>
      <g filter="url(#f-shadow)">
        <rect x={-58} y={-78} width={116} height={156} rx={10} fill="url(#g-plastic-dark)" />
      </g>
      <rect x={-58} y={30} width={116} height={48} rx={10} fill="#1d2127" />
      <rect x={-58} y={30} width={116} height={6} fill="#2b3038" />
      {/* dial window */}
      <rect x={-51} y={-71} width={102} height={96} rx={6} fill="url(#g-dial)" stroke={alarm ? '#ef4444' : '#0b0d10'} strokeWidth={alarm ? 2.5 : 2} />
      <Dial spec={spec} />
      <text x={0} y={6} fontSize={17} textAnchor="middle" fontWeight={800} fill="#111" fontFamily="Georgia, serif">
        {spec.unit}
      </text>
      <text x={-44} y={19} fontSize={5} fill="#6b7280">
        1.5级
      </text>
      {/* needle */}
      <line x1={tail.x} y1={tail.y} x2={tip.x} y2={tip.y} stroke="#111" strokeWidth={1.3} strokeLinecap="round" />
      <circle cx={0} cy={PIVOT_Y} r={4.5} fill="#2b2f36" />
      <circle cx={0} cy={PIVOT_Y} r={1.6} fill="#9aa3ac" />
      {/* glass reflection */}
      <path d="M-49,-69 L-10,-69 L-40,23 L-49,23 Z" fill="#fff" opacity={0.12} />
      {/* zero adjust screw */}
      <circle cx={0} cy={30} r={4} fill="url(#g-metal)" stroke="#333" strokeWidth={0.5} />
      <line x1={-2.5} y1={30} x2={2.5} y2={30} stroke="#333" strokeWidth={1} />
    </g>
  );
}

function MeterSchematic({ comp, state }: RendererProps<MeterState>) {
  const unit = comp.type === 'voltmeter' ? 'V' : 'A';
  const cy = 10;
  return (
    <g>
      <polyline points={`-40,60 -40,${cy} -24,${cy}`} fill="none" stroke={SCH} strokeWidth={2} />
      <line x1={0} y1={60} x2={0} y2={cy + 24} stroke={SCH} strokeWidth={2} />
      <polyline points={`40,60 40,${cy} 24,${cy}`} fill="none" stroke={SCH} strokeWidth={2} />
      <circle cx={0} cy={cy} r={24} fill="#fff" stroke={state?.overRange || state?.reversed ? '#dc2626' : SCH} strokeWidth={2} />
      <text x={0} y={cy + 7} fontSize={20} textAnchor="middle" fontWeight={700} fill={SCH} fontFamily="Georgia, serif">
        {unit}
      </text>
    </g>
  );
}

export const meterRenderer: ComponentRenderer<MeterState> = { realistic: MeterRealistic, schematic: MeterSchematic };
