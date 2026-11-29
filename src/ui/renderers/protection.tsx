import {
  circuitBreaker, fuse, getCircuitBreakerStatus, getFuseStatus, protectionStatusLabel,
  type CircuitBreakerState, type FuseState,
} from '../../circuit/components/protection';
import type { TerminalDef } from '../../circuit/definition';
import { SCH } from './sources';
import type { ComponentRenderer, RendererProps } from './types';

const TRIPPED_COLOR = '#b91c1c';

function Leads({ terminals, reach, stroke, width }: { terminals: TerminalDef[]; reach: number; stroke: string; width: number }) {
  return (
    <g stroke={stroke} strokeWidth={width}>
      {terminals.map(({ id, x, y }) => (
        <line key={id} x1={x} y1={y} x2={Math.sign(x) * reach} y2={y} />
      ))}
    </g>
  );
}

function StatusMark({ status, y }: { status: FuseState['status'] | CircuitBreakerState['status']; y: number }) {
  const interrupted = status === 'blown' || status === 'tripped';
  return (
    <text x={0} y={y} fontSize={10} textAnchor="middle" fontWeight={600} fill={interrupted ? TRIPPED_COLOR : SCH}>
      {protectionStatusLabel[status]}
    </text>
  );
}

function FuseRealistic({ comp }: RendererProps<FuseState>) {
  const status = getFuseStatus(comp);
  const blown = status === 'blown';
  return (
    <g>
      <Leads terminals={fuse.terminals} reach={39} stroke="#89949f" width={5} />
      <g filter="url(#f-soft)">
        <rect x={-39} y={-12} width={78} height={24} rx={6} fill={blown ? '#c4c9cd' : 'url(#g-glass)'} stroke="#8ca2b5" />
        <path d="M-27,-7 H27" fill="none" stroke="#fff" strokeWidth={2.5} strokeLinecap="round" opacity={0.65} />
        <path
          d={blown ? 'M-28,0 H-9 L-5,4 M5,-4 L9,0 H28' : 'M-28,0 H28'}
          fill="none" stroke={blown ? '#473a34' : '#8c4c24'} strokeWidth={2} strokeLinecap="round"
        />
        {[-39, 26].map((x) => (
          <rect key={x} x={x} y={-13} width={13} height={26} rx={3} fill="url(#g-metal)" stroke="#7d868f" strokeWidth={0.7} />
        ))}
      </g>
      <StatusMark status={status} y={30} />
    </g>
  );
}

function FuseSchematic({ comp }: RendererProps<FuseState>) {
  const status = getFuseStatus(comp);
  return (
    <g>
      <Leads terminals={fuse.terminals} reach={25} stroke={SCH} width={2} />
      <rect x={-25} y={-9} width={50} height={18} fill="#fff" stroke={SCH} strokeWidth={2} />
      <path d={status === 'blown' ? 'M-25,0 H-8 L-4,4 M4,-4 L8,0 H25' : 'M-25,0 H25'} fill="none" stroke={SCH} strokeWidth={2} />
      <StatusMark status={status} y={26} />
    </g>
  );
}

function breakerAction(status: CircuitBreakerState['status']) {
  if (status === 'tripped') return { action: 'reset-breaker', label: '复位断路器' };
  return { action: 'toggle', label: status === 'closed' ? '分闸' : '合闸' };
}

function BreakerRealistic({ comp }: RendererProps<CircuitBreakerState>) {
  const status = getCircuitBreakerStatus(comp);
  const { action, label } = breakerAction(status);
  const handleY = status === 'closed' ? -16 : status === 'open' ? 8 : -4;
  return (
    <g>
      <Leads terminals={circuitBreaker.terminals} reach={41} stroke="#ad6a3c" width={7} />
      <rect x={-43} y={-34} width={86} height={68} rx={7} fill="url(#g-ceramic)" stroke="#bfb59c" filter="url(#f-shadow)" />
      <path d="M-36,-19 H-24 M24,-19 H36 M-36,14 H-24 M24,14 H36" stroke="#bfb59c" strokeWidth={1.2} />
      <g data-action={action} aria-label={label} style={{ cursor: 'pointer' }}>
        <title>{label}</title>
        <rect x={-18} y={-26} width={36} height={44} rx={5} fill="url(#g-plastic-dark)" />
        <g transform={`translate(0,${handleY})`}>
          <rect x={-14} y={-5} width={28} height={10} rx={3} fill={status === 'tripped' ? TRIPPED_COLOR : 'url(#g-plastic-blue)'} stroke="#101827" />
          <path d="M-8,-1 H8 M-8,2 H8" stroke="#fff" strokeWidth={1} opacity={0.65} />
        </g>
      </g>
      <StatusMark status={status} y={29} />
    </g>
  );
}

function BreakerSchematic({ comp }: RendererProps<CircuitBreakerState>) {
  const status = getCircuitBreakerStatus(comp);
  const { action, label } = breakerAction(status);
  const closed = status === 'closed';
  const tipY = closed ? 0 : status === 'open' ? -22 : -13;
  return (
    <g>
      <Leads terminals={circuitBreaker.terminals} reach={23} stroke={SCH} width={2} />
      <rect x={-32} y={-30} width={64} height={40} rx={3} fill="none" stroke="#64748b" strokeWidth={1.2} strokeDasharray="3 2" />
      <g data-action={action} aria-label={label} style={{ cursor: 'pointer' }}>
        <title>{label}</title>
        <rect x={-28} y={-28} width={56} height={36} fill="transparent" />
        <line x1={-23} y1={0} x2={closed ? 23 : 19} y2={tipY} stroke={SCH} strokeWidth={2.2} strokeLinecap="round" />
        {[-23, 23].map((x) => <circle key={x} cx={x} cy={0} r={3} fill="#fff" stroke={SCH} strokeWidth={1.6} />)}
      </g>
      <StatusMark status={status} y={27} />
    </g>
  );
}

export const fuseRenderer: ComponentRenderer<FuseState> = { realistic: FuseRealistic, schematic: FuseSchematic };
export const circuitBreakerRenderer: ComponentRenderer<CircuitBreakerState> = { realistic: BreakerRealistic, schematic: BreakerSchematic };
