import type { SourceState } from '../../circuit/components/sources';
import type { ComponentRenderer, RendererProps } from './types';

export const SCH = '#1f2937';

/** One schematic cell: long thin plate (+) on the right, short thick plate (−) on the left. */
function CellSymbol({ x, y }: { x: number; y: number }) {
  return (
    <g>
      <line x1={x - 4} y1={y - 9} x2={x - 4} y2={y + 9} stroke={SCH} strokeWidth={4} />
      <line x1={x + 4} y1={y - 18} x2={x + 4} y2={y + 18} stroke={SCH} strokeWidth={2} />
    </g>
  );
}

function Cell({ x, label, scale }: { x: number; label: string; scale: number }) {
  // a 1.5 V dry cell lying horizontally, + end pointing right
  return (
    <g transform={`translate(${x},0) scale(${scale},1)`}>
      <rect x={-29} y={-14} width={56} height={28} rx={4} fill="url(#g-cell)" />
      <rect x={-29} y={-14} width={20} height={28} rx={4} fill="url(#g-cell-gold)" />
      <rect x={-12} y={-14} width={4} height={28} fill="url(#g-cell-gold)" />
      <rect x={27} y={-5} width={4} height={10} rx={1.5} fill="url(#g-metal)" />
      <rect x={-31} y={-11} width={3} height={22} rx={1} fill="url(#g-metal)" />
      <text x={9} y={4} fontSize={9} fill="#f5f5f5" textAnchor="middle" fontWeight={700} fontFamily="Inter, sans-serif">
        {label}
      </text>
      <text x={22} y={-5} fontSize={8} fill="#ffe08a" textAnchor="middle" fontWeight={700}>
        +
      </text>
    </g>
  );
}

function BatteryRealistic({ comp }: RendererProps<SourceState>) {
  const cells = Number(comp.params.cells ?? 2);
  const cellW = Math.min(60, 138 / cells);
  const len = cells * cellW;
  const half = len / 2 + 8;
  const xs = Array.from({ length: cells }, (_, i) => -len / 2 + cellW / 2 + i * cellW);
  return (
    <g filter="url(#f-shadow)">
      {/* metal straps to the terminals */}
      <rect x={-80} y={-4} width={80 - half + 6} height={8} fill="url(#g-metal)" />
      <rect x={half - 6} y={-4} width={80 - half + 6} height={8} fill="url(#g-metal)" />
      {/* holder tray */}
      <rect x={-half} y={-24} width={half * 2} height={48} rx={6} fill="url(#g-plastic-blue)" stroke="#16305a" />
      <rect x={-half + 4} y={-19} width={half * 2 - 8} height={38} rx={4} fill="#17325e" />
      {xs.map((x, i) => (
        <Cell key={i} x={x} label="1.5V" scale={cellW / 60} />
      ))}
      {/* spring and contact plates */}
      <path
        d={`M${-half + 3},-9 l3,3 l-3,3 l3,3 l-3,3 l3,3`}
        stroke="#d8dde2"
        strokeWidth={1.6}
        fill="none"
      />
      <rect x={half - 6} y={-12} width={3} height={24} fill="url(#g-metal)" />
    </g>
  );
}

function BatterySchematic({ comp }: RendererProps<SourceState>) {
  const cells = Number(comp.params.cells ?? 2);
  const spacing = 16;
  const start = -((cells - 1) * spacing) / 2;
  const xs = Array.from({ length: cells }, (_, i) => start + i * spacing);
  const left = xs[0] - 4;
  const right = xs[xs.length - 1] + 4;
  return (
    <g>
      <line x1={-80} y1={0} x2={left} y2={0} stroke={SCH} strokeWidth={2} />
      <line x1={right} y1={0} x2={80} y2={0} stroke={SCH} strokeWidth={2} />
      {xs.map((x, i) => (
        <CellSymbol key={i} x={x} y={0} />
      ))}
      {cells > 1 &&
        xs.slice(1).map((x, i) => (
          <line key={i} x1={xs[i] + 4} y1={0} x2={x - 4} y2={0} stroke={SCH} strokeWidth={2} strokeDasharray={cells > 2 ? '2 2' : undefined} />
        ))}
    </g>
  );
}

function SupplyRealistic({ comp, state }: RendererProps<SourceState>) {
  const v = Number(comp.params.voltage ?? 6);
  const on = comp.params.on !== false;
  const knobAngle = -135 + (v / 15) * 270;
  const overloaded = state?.overloaded || state?.shorted;
  return (
    <g>
      <g filter="url(#f-shadow)">
        <rect x={-80} y={-60} width={160} height={120} rx={10} fill="url(#g-panel)" stroke="#9aa5b1" />
        <rect x={-80} y={-60} width={160} height={14} rx={10} fill="#3c6aa8" />
        <rect x={-80} y={-52} width={160} height={6} fill="#3c6aa8" />
      </g>
      <text x={-72} y={-50} fontSize={8} fill="#fff" fontWeight={700} letterSpacing={1}>
        学生电源
      </text>
      <text x={72} y={-50} fontSize={7} fill="#dbe7f7" textAnchor="end">
        DC 0–15V
      </text>
      {/* display */}
      <rect x={-66} y={-38} width={78} height={34} rx={4} fill="#0f1a12" stroke="#5b6670" strokeWidth={2} />
      <text
        x={6}
        y={-14}
        fontSize={20}
        textAnchor="end"
        fill={on ? (overloaded ? '#ff5a4f' : '#5dff8b') : '#1f3326'}
        fontFamily="'DSEG7 Classic', 'Courier New', monospace"
        fontWeight={700}
        style={{ filter: on ? 'drop-shadow(0 0 3px rgba(93,255,139,.6))' : undefined }}
      >
        {on ? (overloaded ? 'OL' : v.toFixed(1)) : '--.-'}
      </text>
      <text x={9} y={-14} fontSize={9} fill={on ? '#5dff8b' : '#1f3326'}>
        V
      </text>
      {/* voltage knob */}
      <g transform="translate(46,-20)">
        <circle r={17} fill="#dde3e9" stroke="#9aa5b1" />
        {Array.from({ length: 11 }, (_, i) => {
          const a = ((-135 + i * 27) * Math.PI) / 180;
          return (
            <line key={i} x1={Math.sin(a) * 14} y1={-Math.cos(a) * 14} x2={Math.sin(a) * 16.5} y2={-Math.cos(a) * 16.5} stroke="#6b7280" strokeWidth={1} />
          );
        })}
        <circle r={12} fill="url(#g-knob)" />
        <line x1={0} y1={0} x2={0} y2={-10} stroke="#fff" strokeWidth={2} strokeLinecap="round" transform={`rotate(${knobAngle})`} />
      </g>
      {/* output switch (clickable) */}
      <g data-action="toggle-power" style={{ cursor: 'pointer' }} transform="translate(-50,14)">
        <rect x={-14} y={-8} width={28} height={16} rx={8} fill={on ? '#16a34a' : '#9ca3af'} stroke="#4b5563" strokeWidth={0.8} />
        <circle cx={on ? 6 : -6} cy={0} r={6} fill="#f9fafb" stroke="#6b7280" strokeWidth={0.6} />
        <text x={0} y={18} fontSize={7} textAnchor="middle" fill="#374151">
          输出
        </text>
      </g>
      <circle cx={-14} cy={10} r={3} fill={on ? (overloaded ? '#ef4444' : '#22c55e') : '#6b7280'} />
      <text x={-14} y={21} fontSize={6.5} textAnchor="middle" fill="#374151">
        {overloaded ? '过载' : '工作'}
      </text>
      <rect x={-56} y={30} width={112} height={22} rx={4} fill="#d3d9e0" stroke="#aab3bd" />
      <text x={0} y={44} fontSize={7} textAnchor="middle" fill="#4b5563">
        直流输出
      </text>
    </g>
  );
}

function SupplySchematic({ comp }: RendererProps<SourceState>) {
  return (
    <g>
      <polyline points="-40,40 -40,10 -8,10" fill="none" stroke={SCH} strokeWidth={2} />
      <polyline points="8,10 40,10 40,40" fill="none" stroke={SCH} strokeWidth={2} />
      <line x1={-4} y1={0} x2={-4} y2={20} stroke={SCH} strokeWidth={4} />
      <line x1={4} y1={-10} x2={4} y2={30} stroke={SCH} strokeWidth={2} />
      <text x={0} y={-18} fontSize={11} textAnchor="middle" fill={SCH} fontStyle="italic">
        {comp.params.on === false ? '电源(关)' : `${Number(comp.params.voltage).toFixed(1)} V`}
      </text>
    </g>
  );
}

export const batteryRenderer: ComponentRenderer<SourceState> = { realistic: BatteryRealistic, schematic: BatterySchematic };
export const supplyRenderer: ComponentRenderer<SourceState> = { realistic: SupplyRealistic, schematic: SupplySchematic };
