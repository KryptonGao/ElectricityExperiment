import { memo } from 'react';
import type { Point, Wire } from '../../circuit/types';
import type { ViewMode } from '../../store/editorStore';

export const WIRE_COLORS: Record<Wire['color'], { main: string; dark: string }> = {
  red: { main: '#e53935', dark: '#8e1b18' },
  black: { main: '#2b2b2b', dark: '#000' },
  blue: { main: '#1e88e5', dark: '#0d4a8a' },
  yellow: { main: '#fdd835', dark: '#a68b00' },
  green: { main: '#43a047', dark: '#1b5e20' },
};

/** Polyline path with rounded bends (realistic wires are flexible). */
export function roundedPath(pts: Point[], radius: number): string {
  if (pts.length < 2) return '';
  if (radius <= 0 || pts.length === 2) return `M${pts.map((p) => `${p.x},${p.y}`).join(' L')}`;
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p0 = pts[i - 1];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const l1 = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const l2 = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const r = Math.min(radius, l1 / 2, l2 / 2);
    const a = { x: p1.x - ((p1.x - p0.x) / (l1 || 1)) * r, y: p1.y - ((p1.y - p0.y) / (l1 || 1)) * r };
    const b = { x: p1.x + ((p2.x - p1.x) / (l2 || 1)) * r, y: p1.y + ((p2.y - p1.y) / (l2 || 1)) * r };
    d += ` L${a.x},${a.y} Q${p1.x},${p1.y} ${b.x},${b.y}`;
  }
  const last = pts[pts.length - 1];
  return `${d} L${last.x},${last.y}`;
}

/** Flow animation speed from current magnitude (log scale so mA and A are both visible). */
export function flowDuration(current: number): number | null {
  const i = Math.abs(current);
  if (i < 1e-4) return null;
  const speed = Math.min(260, 18 + 55 * Math.log10(1 + i / 0.004)); // px / s
  return 18 / speed;
}

interface Props {
  wire: Wire;
  points: Point[];
  view: ViewMode;
  selected: boolean;
  current: number | undefined;
  showCurrent: boolean;
  wiring: boolean;
  reconnecting: boolean;
}

export const WireView = memo(function WireView({ wire, points, view, selected, current, showCurrent, wiring, reconnecting }: Props) {
  const realistic = view === 'realistic';
  const d = roundedPath(points, realistic ? 16 : 0);
  const reversed = roundedPath([...points].reverse(), realistic ? 16 : 0);
  const c = WIRE_COLORS[wire.color];
  const dur = showCurrent && current !== undefined ? flowDuration(current) : null;
  const overheated = current !== undefined && Math.abs(current) > 5;
  return (
    <g data-wire={wire.id} data-testid={`wire-${wire.id}`} opacity={reconnecting ? 0.3 : undefined} style={{ cursor: wiring ? 'crosshair' : 'pointer' }}>
      <path d={d} stroke="transparent" strokeWidth={14} fill="none" vectorEffect="non-scaling-stroke" pointerEvents={reconnecting ? 'none' : 'stroke'} />
      <g pointerEvents="none">
        {selected && <path d={d} stroke="#60a5fa" strokeOpacity={0.55} strokeWidth={realistic ? 12 : 8} fill="none" strokeLinecap="round" strokeLinejoin="round" />}
        {overheated && <path d={d} stroke="#ff5722" strokeOpacity={0.5} strokeWidth={14} fill="none" filter="url(#f-blur)" className="animate-pulse" />}
        {realistic ? (
          <>
            <path d={d} stroke="#00000033" strokeWidth={6} fill="none" strokeLinecap="round" strokeLinejoin="round" transform="translate(1.5,3)" />
            <path d={d} stroke={c.dark} strokeWidth={5.5} fill="none" strokeLinecap="round" strokeLinejoin="round" />
            <path d={d} stroke={c.main} strokeWidth={3.8} fill="none" strokeLinecap="round" strokeLinejoin="round" />
            <path d={d} stroke="#ffffff" strokeOpacity={0.35} strokeWidth={1.2} fill="none" strokeLinecap="round" strokeLinejoin="round" transform="translate(-0.6,-0.9)" />
          </>
        ) : (
          <path d={d} stroke={selected ? '#1d4ed8' : '#1f2937'} strokeWidth={2} fill="none" strokeLinejoin="miter" />
        )}
        {dur !== null && (
          <path
            d={current! >= 0 ? d : reversed}
            className="current-flow"
            stroke={realistic ? '#fffbe6' : '#f59e0b'}
            strokeWidth={realistic ? 3 : 3.2}
            strokeLinecap="round"
            strokeDasharray="0.1 18"
            fill="none"
            style={{ animationDuration: `${dur}s`, filter: realistic ? 'drop-shadow(0 0 2px #ffd54f)' : undefined }}
          />
        )}
      </g>
    </g>
  );
});
