import { ohmmeterRange, rangeLabel, type OhmmeterState } from '../../circuit/components/ohmmeter';
import { formatReading } from '../format';
import { SCH } from './sources';
import type { ComponentRenderer, RendererProps } from './types';

const STATUS: Record<OhmmeterState['status'], { label: string; ink: string }> = {
  measuring: { label: '测量中', ink: '#115e59' },
  open: { label: '开路', ink: '#334155' },
  overrange: { label: '超量程', ink: '#854d0e' },
  live: { label: '禁止测量', ink: '#991b1b' },
  unavailable: { label: '未测量', ink: '#334155' },
};

function display({ comp, state }: RendererProps<OhmmeterState>) {
  const range = `0–${rangeLabel(state?.range ?? ohmmeterRange(comp))}`;
  const resistance = state?.resistance ?? null;
  const status = state?.status === 'measuring' && resistance === null ? 'unavailable' : state?.status ?? 'open';
  const { label, ink } = STATUS[status];
  let reading = '无读数';
  if (status === 'measuring' && resistance !== null) reading = formatReading(resistance, 'Ω');
  else if (status === 'open' || status === 'overrange') reading = 'OL';
  else if (status === 'live') reading = '带电';
  return { range, label, ink, reading, title: `欧姆表 · ${range} · ${label}：${reading}` };
}

function OhmmeterRealistic(props: RendererProps<OhmmeterState>) {
  const { range, label, ink, reading, title } = display(props);
  return (
    <g>
      <title>{title}</title>
      <rect x={-79} y={-59} width={158} height={118} rx={13} fill="#187872" stroke="#134e4a" filter="url(#f-shadow)" />
      <rect x={-74} y={-54} width={148} height={108} rx={9} fill="url(#g-plastic-dark)" stroke="#102e32" />
      <path d="M-70,-56 H70 M-70,56 H70" stroke="#96ddd4" strokeLinecap="round" opacity={0.45} />
      <text x={-65} y={-40} fontSize={11} fontWeight={700} fill="#f8fafc">欧姆表</text>
      <text x={65} y={-40} textAnchor="end" fontSize={9} fontWeight={700} fill="#99f6e4">Ω</text>
      <rect x={-67} y={-34} width={134} height={48} rx={6} fill="#0c1619" stroke="#37474b" />
      <rect x={-63} y={-30} width={126} height={40} rx={3} fill="#dbe9df" />
      <path d="M-60,-29 H30 L2,9 H-60 Z" fill="#fff" opacity={0.24} />
      <text x={-57} y={-18} fontSize={10} fontWeight={700} fill={ink}>{label}</text>
      <text x={57} y={-18} textAnchor="end" fontSize={10} fontWeight={700} fill="#344940">{range}</text>
      <text x={56} y={5} textAnchor="end" fontSize={20} fontWeight={700} fill={ink} fontFamily="monospace">{reading}</text>
      <g data-action="cycle:range" style={{ cursor: 'pointer' }}>
        <title>点击切换量程</title>
        <rect x={-31} y={21} width={62} height={27} rx={7} fill="#080f17" />
        <rect x={-29} y={21} width={58} height={23} rx={6} fill="url(#g-knob)" stroke="#729b96" />
        <text x={-6} y={36} textAnchor="middle" fontSize={11} fontWeight={700} fill="#f0fdfa">量程</text>
        <path d="M11,31 l4,4 4,-4" fill="none" stroke="#99f6e4" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </g>
  );
}

function OhmmeterSchematic(props: RendererProps<OhmmeterState>) {
  const { range, label, ink, reading, title } = display(props);
  return (
    <g>
      <title>{title}</title>
      <path d="M-60,40 V10 H-20 M60,40 V10 H20" fill="none" stroke={SCH} strokeWidth={2} strokeLinejoin="round" />
      <circle cy={10} r={20} fill="#fff" stroke={SCH} strokeWidth={2} />
      <g textAnchor="middle" fontWeight={700}>
        <text y={-44} fontSize={11} fill={SCH}>{range}</text>
        <text y={-23} fontSize={15} fill={ink}>{reading}</text>
        <text y={17} fontSize={20} fill={SCH}>Ω</text>
        <text y={51} fontSize={11} fill={ink}>{label}</text>
      </g>
    </g>
  );
}

export const ohmmeterRenderer: ComponentRenderer<OhmmeterState> = { realistic: OhmmeterRealistic, schematic: OhmmeterSchematic };
