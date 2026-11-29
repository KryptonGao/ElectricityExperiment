import { VISIBLE_RATIO, type LampState } from '../../circuit/components/lamp';
import { SCH } from './sources';
import type { ComponentRenderer, RendererProps } from './types';

/** 0 … 1 visual intensity from the power ratio. */
export function glowLevel(state: LampState | undefined): number {
  if (!state || state.broken) return 0;
  const b = state.brightness;
  if (!(b > VISIBLE_RATIO)) return 0;
  return Math.min(1.25, Math.sqrt(b));
}

function filamentColor(level: number): string {
  if (level <= 0) return '#55504a';
  if (level < 0.35) return '#c2410c';
  if (level < 0.7) return '#fb923c';
  return '#fff7d6';
}

function LampRealistic({ state }: RendererProps<LampState>) {
  const level = glowLevel(state);
  const broken = !!state?.broken;
  const fc = filamentColor(level);
  return (
    <g>
      {/* holder */}
      <g filter="url(#f-shadow)">
        <rect x={-38} y={22} width={76} height={34} rx={7} fill="url(#g-plastic-dark)" />
      </g>
      <rect x={-40} y={36} width={30} height={8} fill="url(#g-copper)" />
      <rect x={10} y={36} width={30} height={8} fill="url(#g-copper)" />
      <rect x={-16} y={18} width={32} height={8} rx={2} fill="#1f2328" />
      {/* screw socket */}
      <rect x={-11} y={-2} width={22} height={22} rx={2} fill="url(#g-brass)" />
      {[2, 7, 12].map((y) => (
        <line key={y} x1={-11} y1={y} x2={11} y2={y + 2} stroke="#7a5a18" strokeWidth={1} />
      ))}
      {/* glow halo */}
      {level > 0 && (
        <circle
          cx={0}
          cy={-26}
          r={28 + 52 * level}
          fill="url(#g-glow)"
          opacity={Math.min(1, 0.35 + 0.65 * level)}
          style={{ pointerEvents: 'none' }}
        />
      )}
      {/* glass */}
      <path
        d="M-9,-2 C-9,-8 -24,-14 -24,-30 A24,24 0 1 1 24,-30 C24,-14 9,-8 9,-2 Z"
        fill={broken ? 'rgba(160,160,160,0.35)' : level > 0 ? `rgba(255,236,150,${0.25 + 0.55 * Math.min(1, level)})` : 'url(#g-glass)'}
        stroke="#9fb3c4"
        strokeWidth={1}
      />
      {/* filament supports */}
      <path d="M-4,-2 L-8,-26 M4,-2 L8,-26" stroke="#8a8f96" strokeWidth={1.1} fill="none" />
      <path d="M-2,-2 L-2,-14 L2,-14 L2,-2" stroke="#c6ccd2" strokeWidth={1.6} fill="none" opacity={0.7} />
      {/* filament coil */}
      {broken ? (
        <path d="M-8,-26 l2,-3 l2,3 l1.5,-2 M3,-28 l1.5,2 l2,-3 l1.5,3" stroke="#3a3530" strokeWidth={1.4} fill="none" />
      ) : (
        <path
          d="M-8,-26 l2,-3 l2,3 l2,-3 l2,3 l2,-3 l2,3 l2,-3 l2,3"
          stroke={fc}
          strokeWidth={level > 0.5 ? 2 : 1.4}
          fill="none"
          style={level > 0 ? { filter: `drop-shadow(0 0 ${2 + 4 * level}px #ffb020)` } : undefined}
        />
      )}
      <ellipse cx={-10} cy={-40} rx={5} ry={9} fill="#fff" opacity={0.55} transform="rotate(25 -10 -40)" />
    </g>
  );
}

function LampSchematic({ state }: RendererProps<LampState>) {
  const level = glowLevel(state);
  const broken = !!state?.broken;
  const cy = 40;
  return (
    <g>
      <line x1={-40} y1={cy} x2={-15} y2={cy} stroke={SCH} strokeWidth={2} />
      <line x1={15} y1={cy} x2={40} y2={cy} stroke={SCH} strokeWidth={2} />
      {level > 0 && <circle cx={0} cy={cy} r={16 + 18 * level} fill="url(#g-glow)" opacity={0.9} />}
      <circle cx={0} cy={cy} r={15} fill={level > 0 ? '#fff3b0' : '#fff'} stroke={SCH} strokeWidth={2} />
      <g stroke={SCH} strokeWidth={2}>
        <line x1={-10.6} y1={cy - 10.6} x2={10.6} y2={cy + 10.6} />
        <line x1={-10.6} y1={cy + 10.6} x2={10.6} y2={cy - 10.6} />
      </g>
      {broken && (
        <text x={0} y={cy - 22} fontSize={10} textAnchor="middle" fill="#dc2626" fontWeight={700}>
          已烧断
        </text>
      )}
    </g>
  );
}

export const lampRenderer: ComponentRenderer<LampState> = { realistic: LampRealistic, schematic: LampSchematic };
