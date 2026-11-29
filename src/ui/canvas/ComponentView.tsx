import { memo } from 'react';
import { getDefinition } from '../../circuit/registry';
import type { ComponentAnalysis } from '../../circuit/definition';
import type { ComponentInstance } from '../../circuit/types';
import { getRenderer } from '../renderers';
import type { ViewMode } from '../../store/editorStore';

interface Props {
  comp: ComponentInstance;
  analysis: ComponentAnalysis | undefined;
  view: ViewMode;
  selected: boolean;
}

/** Component body (rotated), selection frame and fault halo. Terminals are drawn separately on top of wires. */
export const ComponentBody = memo(function ComponentBody({ comp, analysis, view, selected }: Props) {
  const def = getDefinition(comp.type);
  const renderer = getRenderer(comp.type);
  if (!def || !renderer) return null;
  const Body = view === 'realistic' ? renderer.realistic : renderer.schematic;
  const { w, h } = def.size;
  const worst = analysis?.faults.reduce<'danger' | 'warning' | null>(
    (acc, f) => (f.severity === 'danger' ? 'danger' : f.severity === 'warning' && acc !== 'danger' ? 'warning' : acc),
    null,
  );
  return (
    <g
      data-component={comp.id}
      data-testid={`component-${comp.label}`}
      transform={`translate(${comp.x},${comp.y}) rotate(${comp.rotation})`}
      style={{ cursor: 'move' }}
    >
      {/* hit area */}
      <rect x={-w / 2} y={-h / 2} width={w} height={h} fill="transparent" />
      {worst && (
        <rect
          x={-w / 2 - 8}
          y={-h / 2 - 8}
          width={w + 16}
          height={h + 16}
          rx={14}
          fill={worst === 'danger' ? 'rgba(239,68,68,0.12)' : 'rgba(245,158,11,0.12)'}
          stroke={worst === 'danger' ? '#ef4444' : '#f59e0b'}
          strokeWidth={1.5}
          className={worst === 'danger' ? 'fault-pulse' : undefined}
          pointerEvents="none"
        />
      )}
      <Body comp={comp} state={analysis?.state} view={view} />
      {selected && (
        <rect
          x={-w / 2 - 5}
          y={-h / 2 - 5}
          width={w + 10}
          height={h + 10}
          rx={10}
          fill="none"
          stroke="#2563eb"
          strokeWidth={1.5}
          strokeDasharray="6 4"
          pointerEvents="none"
        />
      )}
    </g>
  );
});
