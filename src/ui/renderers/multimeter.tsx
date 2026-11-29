import type { MultimeterState } from '../../circuit/components/multimeter';
import { formatReading } from '../format';
import { SCH } from './sources';
import type { ComponentRenderer, RendererProps } from './types';

type Mode = MultimeterState['mode'];

const MODES: Record<Mode, { name: string; symbol: string; angle: number; x: number; y: number }> = {
  voltage: { name: '电压', symbol: 'V', angle: -105, x: -31, y: 23 },
  current: { name: '电流', symbol: 'A', angle: -35, x: -17, y: -4 },
  resistance: { name: '电阻', symbol: 'Ω', angle: 35, x: 17, y: -4 },
  continuity: { name: '通断', symbol: ')))', angle: 105, x: 31, y: 23 },
};

function multimeterReading(state: MultimeterState | undefined): string {
  if (!state) return formatReading(0, 'V');
  return state.displayValue ?? (state.value === null ? '—' : formatReading(state.value, state.unit));
}

function MultimeterRealistic({ state }: RendererProps<MultimeterState>) {
  const mode = state?.mode ?? 'voltage';
  const active = MODES[mode];
  const reading = multimeterReading(state);
  return (
    <g>
      <title>{`多用电表 · ${active.name}：${reading}`}</title>
      <rect x={-57} y={-77} width={114} height={154} rx={13} fill="#be621d" stroke="#783818" filter="url(#f-shadow)" />
      <rect x={-50} y={-74} width={100} height={148} rx={10} fill="url(#g-plastic-dark)" stroke="#212831" />
      <path d="M-54,-49 V43 M54,-49 V43" fill="none" stroke="#ffcd82" strokeWidth={1.5} opacity={0.6} strokeLinecap="round" />
      <text y={-61} textAnchor="middle" fontSize={10} fontWeight={700} fill="#f8fafc">数字多用电表</text>
      <rect x={-43} y={-55} width={86} height={41} rx={5} fill="#161f21" />
      <rect x={-39} y={-51} width={78} height={33} rx={3} fill="#dbe9df" />
      <text x={-35} y={-40} fontSize={9} fontWeight={700} fill="#344940">{active.name}</text>
      <text y={-23} textAnchor="middle" fontSize={Math.min(17, 118 / Math.max(1, reading.length))} fill="#172b24" fontFamily="monospace" fontWeight={700}>{reading}</text>
      <g data-action="cycle:mode" style={{ cursor: 'pointer' }}>
        <title>{`点击切换测量模式：${active.name}`}</title>
        <rect x={-43} y={-13} width={86} height={47} rx={7} fill="transparent" />
        {Object.entries(MODES).map(([key, mark]) => (
          <text key={key} x={mark.x} y={mark.y} textAnchor="middle" fill="#f8fafc" fontSize={11} fontWeight={key === mode ? 800 : 500}>
            {mark.symbol}
          </text>
        ))}
        <g transform="translate(0 12)">
          <circle r={17} fill="url(#g-knob)" stroke="#101822" strokeWidth={1.5} filter="url(#f-soft)" />
          <path d="M0,-13 V-5" transform={`rotate(${active.angle})`} stroke="#f9e3b9" strokeWidth={3} strokeLinecap="round" />
        </g>
      </g>
    </g>
  );
}

function MultimeterSchematic({ state }: RendererProps<MultimeterState>) {
  const mode = state?.mode ?? 'voltage';
  const active = MODES[mode];
  const reading = multimeterReading(state);
  return (
    <g>
      <title>{`多用电表 · ${active.name}：${reading}`}</title>
      <path d="M-40,60 L-49,51 V13 H-22 M40,60 L49,51 V13 H22" fill="none" stroke={SCH} strokeWidth={2} strokeLinejoin="round" />
      <circle r={25} fill="#fff" stroke={SCH} strokeWidth={2} />
      <g textAnchor="middle" fill={SCH} fontWeight={700}>
        <text y={-50} fontSize={11}>多用电表 · {active.name}</text>
        <text y={-33} fontSize={Math.min(14, 137 / Math.max(1, reading.length))}>{reading}</text>
        {mode !== 'continuity' && <text y={7} fontSize={20}>{active.symbol}</text>}
      </g>
      {mode === 'continuity' && (
        <path d="M-13,-4 H-9 L-3,-9 V9 L-9,4 H-13 Z M2,-5 Q7,0 2,5 M7,-9 Q15,0 7,9" fill="none" stroke={SCH} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      )}
    </g>
  );
}

export const multimeterRenderer: ComponentRenderer<MultimeterState> = { realistic: MultimeterRealistic, schematic: MultimeterSchematic };
