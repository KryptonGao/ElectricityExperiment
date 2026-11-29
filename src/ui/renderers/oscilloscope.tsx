import { useEffect, useRef, useState } from 'react';
import { scopeDivisions, scopeScale, scopeScales, type ScopeState } from '../../circuit/components/oscilloscope';
import { formatReading } from '../format';
import { plotHeight, plotWidth, recordVoltage, scopeTracePath, type ScopeSample } from '../scopeTrace';
import { SCH } from './sources';
import type { ComponentRenderer, RendererProps } from './types';

function useTrace(voltage: number | null, secondsPerDiv: number, voltsPerDiv: number) {
  const history = useRef<ScopeSample[]>([]);
  const [frame, setFrame] = useState({ samples: history.current, now: 0 });
  const windowMs = secondsPerDiv * scopeDivisions.horizontal * 1000;
  useEffect(() => {
    if (voltage === null) {
      history.current = [];
      return;
    }
    const samples = recordVoltage(history.current, performance.now(), voltage);
    history.current = samples;
    const endTime = samples[samples.length - 1].time + windowMs;
    let timer: number;
    const advance = () => {
      const now = performance.now();
      setFrame({ samples, now });
      if (now < endTime) timer = window.setTimeout(advance, 50);
    };
    advance();
    return () => window.clearTimeout(timer);
  }, [voltage, windowMs]);
  return voltage === null ? '' : scopeTracePath(frame.samples, frame.now, windowMs, voltsPerDiv);
}

const gridLines = [
  ...Array.from({ length: scopeDivisions.horizontal - 1 }, (_, index) => `M${(index + 1) * 15},0v${plotHeight}`),
  ...Array.from({ length: scopeDivisions.vertical - 1 }, (_, index) => `M0,${(index + 1) * 10}h${plotWidth}`),
].join('');

function ScaleDial({ x, y, scaleKey, value }: { x: number; y: number; scaleKey: keyof typeof scopeScales; value: number }) {
  const scales = scopeScales[scaleKey];
  const angle = -130 + (260 * scales.indexOf(value)) / (scales.length - 1);
  const unit = scaleKey === 'voltsPerDiv' ? 'V' : 's';
  return (
    <g transform={`translate(${x} ${y})`} data-action={`cycle:${scaleKey}`} style={{ cursor: 'pointer' }}>
      <title>{`点击切换${unit === 'V' ? '垂直灵敏度' : '水平时基'}：${value} ${unit} / 格`}</title>
      <rect x={-22} y={-17} width={44} height={31} fill="transparent" />
      <text y={-10} textAnchor="middle" fill="#334155" fontSize={8.5} fontWeight={700}>{value} {unit}/格</text>
      <circle r={8} fill="url(#g-knob)" stroke="#17212d" />
      <path d="M0,-6.5v4" stroke="#f8fafc" strokeWidth={1.7} strokeLinecap="round" transform={`rotate(${angle})`} />
    </g>
  );
}

function ScopeBody({ comp, state, view }: RendererProps<ScopeState>) {
  const real = view === 'realistic';
  const voltsPerDiv = scopeScale(comp, 'voltsPerDiv');
  const secondsPerDiv = scopeScale(comp, 'secondsPerDiv');
  const voltage = state?.connected ? state.voltage : null;
  const trace = useTrace(voltage, secondsPerDiv, voltsPerDiv);
  const reading = voltage === null ? '待接线' : formatReading(voltage, 'V');
  return (
    <g>
      {real ? (
        <>
          <rect x={-96} y={-55} width={192} height={110} rx={10} fill="url(#g-panel)" stroke="#7b8793" filter="url(#f-shadow)" />
          <rect x={-91} y={-50} width={137} height={77} rx={5} fill="url(#g-plastic-dark)" />
          <text x={-83} y={-39} fill="#dce8df" fontSize={8} fontWeight={700} letterSpacing={1}>CH1 · DC</text>
          <ScaleDial x={70} y={-29} scaleKey="voltsPerDiv" value={voltsPerDiv} />
          <ScaleDial x={70} y={6} scaleKey="secondsPerDiv" value={secondsPerDiv} />
        </>
      ) : (
        <g fill="white" stroke={SCH} strokeWidth={2}>
          <path d="M-60,40v-16 M60,40v-16" />
          <rect x={-68} y={-50} width={136} height={74} rx={3} />
        </g>
      )}
      <svg x={real ? -84 : -60} y={real ? -35 : -38} width={plotWidth} height={real ? 56 : 54} viewBox={`0 0 ${plotWidth} ${plotHeight}`} preserveAspectRatio="none" overflow="hidden">
        <rect width={plotWidth} height={plotHeight} fill={real ? '#13292d' : '#fff'} />
        <path d={gridLines} fill="none" stroke={real ? '#365459' : '#d1d9df'} strokeWidth={0.7} />
        <path d={`M0,${plotHeight / 2}h${plotWidth}`} stroke={real ? '#a4b6b4' : '#82939e'} strokeWidth={0.9} strokeDasharray="2 2" />
        {trace && <path data-testid="scope-trace" d={trace} fill="none" stroke={real ? '#ffda74' : SCH} strokeWidth={1.8} />}
        {state?.overRange && <text x={plotWidth / 2} y={12} textAnchor="middle" fontSize={9} fontWeight={700} fill={real ? '#ffda74' : SCH}>超出屏幕 {state.voltage > 0 ? '↑' : '↓'}</text>}
      </svg>
      <text x={0} y={real ? 48 : 38} textAnchor="middle" fontSize={real ? 10.5 : 10} fill={SCH} fontWeight={700}>{reading}</text>
    </g>
  );
}

export const oscilloscopeRenderer: ComponentRenderer<ScopeState> = { realistic: ScopeBody, schematic: ScopeBody };
