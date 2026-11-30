import { memo } from 'react';
import type { TerminalDef } from '../../circuit/definition';
import type { Point, WireEnd } from '../../circuit/types';
import type { ViewMode } from '../../store/editorStore';

interface Props {
  componentId: string;
  def: TerminalDef;
  pos: Point;
  /** Unit vector from the terminal towards the component centre (for the label). */
  inward: Point;
  view: ViewMode;
  wireCount: number;
  highlighted: boolean;
  junction: boolean;
  /** Loose end of a wire (an automatic node with a single wire). */
  dangling?: boolean;
  wireEnd?: WireEnd;
}

/** A loose wire end: hollow ring, so it never reads as a connection. */
export function DanglingMark({ view }: { view: ViewMode }) {
  return (
    <g pointerEvents="none" data-dangling="">
      <circle r={view === 'realistic' ? 5 : 4} fill="#fff" stroke={view === 'realistic' ? '#475569' : '#1f2937'} strokeWidth={1.6} />
      <circle r={1.4} fill={view === 'realistic' ? '#f97316' : '#1f2937'} />
    </g>
  );
}

export function JunctionMark({ view }: { view: ViewMode }) {
  return view === 'realistic' ? (
    <g pointerEvents="none">
      <circle r={6.5} fill="url(#g-post-brass)" stroke="#854d0e" strokeWidth={0.9} />
      <circle r={2} fill="#fff7dd" />
    </g>
  ) : (
    <circle r={4.5} fill="#1f2937" pointerEvents="none" />
  );
}

export const TerminalView = memo(function TerminalView({ componentId, def, pos, inward, view, wireCount, highlighted, junction, dangling, wireEnd }: Props) {
  const key = `${componentId}:${def.id}`;
  const labelPos = { x: pos.x + inward.x * 17, y: pos.y + inward.y * 17 + 3.5 };
  const fill = def.polarity === 'positive' ? 'url(#g-post-red)' : def.polarity === 'negative' ? 'url(#g-post-black)' : 'url(#g-post-brass)';
  return (
    <g data-terminal={key} data-wire-end={wireEnd} data-testid={`terminal-${key}`} style={{ cursor: wireEnd ? 'grab' : 'crosshair' }}>
      {wireEnd ? <title>{wireEnd === 'from' ? '拖动改接起点' : '拖动改接终点'}</title> : junction && <title>{dangling ? '悬空端点：可继续延伸，或拖到接线柱上接通' : '接线节点'}</title>}
      {junction ? (
        <g transform={`translate(${pos.x},${pos.y})`}>{dangling ? <DanglingMark view={view} /> : <JunctionMark view={view} />}</g>
      ) : view === 'realistic' ? (
        <g filter="url(#f-soft)">
          <circle cx={pos.x} cy={pos.y} r={8} fill={fill} stroke="#00000055" strokeWidth={0.6} />
          <circle cx={pos.x} cy={pos.y} r={3.2} fill="url(#g-metal)" stroke="#555" strokeWidth={0.4} />
        </g>
      ) : wireCount >= 2 ? (
        <circle cx={pos.x} cy={pos.y} r={4} fill="#1f2937" />
      ) : (
        <circle cx={pos.x} cy={pos.y} r={3.2} fill={wireCount ? '#1f2937' : '#fff'} stroke="#1f2937" strokeWidth={1.4} />
      )}
      {def.label && (
        <text
          x={labelPos.x}
          y={labelPos.y}
          fontSize={view === 'realistic' ? 10 : 9}
          fontWeight={700}
          textAnchor="middle"
          fill={view === 'realistic' ? (def.polarity === 'positive' ? '#fecaca' : '#e5e7eb') : '#475569'}
          pointerEvents="none"
          style={view === 'realistic' ? { paintOrder: 'stroke', stroke: '#111827', strokeWidth: 2.5 } : undefined}
        >
          {def.label}
        </text>
      )}
      {wireEnd && <circle cx={pos.x} cy={pos.y} r={10} fill="none" stroke="#2563eb" strokeWidth={1.8} vectorEffect="non-scaling-stroke" pointerEvents="none" />}
      {/* generous hit target */}
      <circle cx={pos.x} cy={pos.y} r={12} fill={highlighted ? 'rgba(37,99,235,0.22)' : 'transparent'} stroke={highlighted ? '#2563eb' : 'none'} strokeWidth={1.5} />
    </g>
  );
});
