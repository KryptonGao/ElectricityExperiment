import { memo } from 'react';
import type { Probe } from '../../circuit/definition';
import { formatProbe } from '../format';

interface Props {
  componentLabel: string;
  probe: Probe;
  /** Centre x and top y of the tag (world coordinates). */
  x: number;
  y: number;
}

/** Small "U … · I …" badge under a component on the canvas. */
export const ProbeTag = memo(function ProbeTag({ componentLabel, probe, x, y }: Props) {
  const u = formatProbe(probe.voltage, 'V');
  const i = formatProbe(probe.current, 'A');
  const chars = u.length + i.length + 6;
  const w = chars * 5.9 + 16;
  const h = 17;
  return (
    <g pointerEvents="none" data-testid={`probe-${componentLabel}`}>
      <rect x={x - w / 2} y={y} width={w} height={h} rx={h / 2} fill="#ffffff" fillOpacity={0.92} stroke="#cbd5e1" strokeWidth={0.8} />
      <text x={x} y={y + 12} fontSize={10} textAnchor="middle" fontWeight={600} style={{ fontVariantNumeric: 'tabular-nums' }}>
        <tspan fill="#64748b">U </tspan>
        <tspan fill="#1d4ed8" data-testid={`probe-${componentLabel}-U`}>
          {u}
        </tspan>
        <tspan fill="#94a3b8"> · </tspan>
        <tspan fill="#64748b">I </tspan>
        <tspan fill="#c2410c" data-testid={`probe-${componentLabel}-I`}>
          {i}
        </tspan>
      </text>
    </g>
  );
});
