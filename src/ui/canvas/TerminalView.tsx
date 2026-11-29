import { memo } from 'react';
import type { TerminalDef } from '../../circuit/definition';
import type { Point } from '../../circuit/types';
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
}

export const TerminalView = memo(function TerminalView({ componentId, def, pos, inward, view, wireCount, highlighted }: Props) {
  const key = `${componentId}:${def.id}`;
  const labelPos = { x: pos.x + inward.x * 17, y: pos.y + inward.y * 17 + 3.5 };
  const fill = def.polarity === 'positive' ? 'url(#g-post-red)' : def.polarity === 'negative' ? 'url(#g-post-black)' : 'url(#g-post-brass)';
  return (
    <g data-terminal={key} data-testid={`terminal-${key}`} style={{ cursor: 'crosshair' }}>
      {view === 'realistic' ? (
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
      {/* generous hit target */}
      <circle cx={pos.x} cy={pos.y} r={12} fill={highlighted ? 'rgba(37,99,235,0.22)' : 'transparent'} stroke={highlighted ? '#2563eb' : 'none'} strokeWidth={1.5} />
    </g>
  );
});
