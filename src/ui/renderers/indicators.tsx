import type { BuzzerState, LEDState } from '../../circuit/components/indicators';
import { SCH } from './sources';
import type { ComponentRenderer, RendererProps } from './types';

function ledGlow(state: LEDState | undefined): number {
  return state?.lit ? Math.sqrt(state.brightness) : 0;
}

function LedRealistic({ state }: RendererProps<LEDState>) {
  const glow = ledGlow(state);
  return (
    <g data-lit={Boolean(state?.lit)}>
      <title>{state?.lit ? '发光二极管：发光' : '发光二极管：未发光'}</title>
      {glow > 0 && (
        <g fill="#fb7185" pointerEvents="none">
          <circle cy={-13} r={20 + 13 * glow} opacity={0.12 * glow} />
          <circle cy={-13} r={18 + 7 * glow} opacity={0.24 * glow} />
        </g>
      )}
      <path d="M-40,20 H-23 L-7,10 V-13 M40,20 H23 L7,4 V-13" fill="none" stroke="#8694a2" strokeWidth={3} strokeLinejoin="round" />
      <path d="M-16,4 V-13 A16,16 0 0 1 16,-13 V4 Z" fill={glow > 0 ? '#fb3154' : '#9f1239'} fillOpacity={glow > 0 ? 0.85 + glow * 0.15 : 0.68} stroke="#881337" strokeWidth={1.5} />
      <path d="M-7,1 V-12 H-2 M7,1 V-16 H1" fill="none" stroke="#ffd8dc" strokeWidth={1.5} opacity={0.6} />
      <path d="M-19,4 H16 V9 H-19 Z" fill={glow > 0 ? '#e11d48' : '#881337'} stroke="#881337" strokeWidth={1} />
      <ellipse cx={-8} cy={-18} rx={3.5} ry={6} transform="rotate(30 -8 -18)" fill="#fff1f2" opacity={0.35 + 0.6 * glow} />
      {glow > 0 && <circle cy={-12} r={3 + 5 * glow} fill="#fff1f2" opacity={0.28 + 0.68 * glow} />}
    </g>
  );
}

function LedSchematic({ state }: RendererProps<LEDState>) {
  const glow = ledGlow(state);
  return (
    <g data-lit={Boolean(state?.lit)}>
      <title>{state?.lit ? '发光二极管：发光' : '发光二极管：未发光'}</title>
      {glow > 0 && <circle cy={17} r={18 + glow * 6} fill="#fb7185" opacity={0.12 + glow * 0.28} pointerEvents="none" />}
      <g stroke={SCH} strokeWidth={2} strokeLinejoin="round">
        <path d="M-40,20 H-11 M11,20 H40 M11,8 V32" fill="none" />
        <path d="M-11,9 L11,20 -11,31 Z" fill={glow > 0 ? `rgba(251,113,133,${0.25 + glow * 0.75})` : '#fff'} />
      </g>
      <path d="M-7,2 L3,-8 M-2,-8 H3 V-3 M4,3 L14,-7 M9,-7 H14 V-2" fill="none" stroke={glow > 0 ? '#be123c' : SCH} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
}

function BuzzerRealistic({ state }: RendererProps<BuzzerState>) {
  const sounding = Boolean(state?.sounding);
  return (
    <g data-sounding={sounding}>
      <title>{sounding ? '蜂鸣器：鸣响' : '蜂鸣器：未鸣响'}</title>
      <path d="M-40,20 H-28 L-17,14 M40,20 H28 L17,14" fill="none" stroke="#8694a2" strokeWidth={3} strokeLinejoin="round" />
      <path d="M-25,-8 H25 V5 C25,25 -25,25 -25,5 Z" fill="#181e27" stroke="#0f172a" strokeWidth={1.5} />
      <ellipse cy={-8} rx={25} ry={18} fill="#384250" stroke="#0f172a" strokeWidth={1.5} />
      <ellipse cy={-8} rx={21} ry={14} fill="#2b3441" stroke="#64748b" strokeWidth={0.8} />
      <ellipse cy={-10} rx={7} ry={5} fill="#0f172a" stroke={sounding ? '#fbbf24' : '#475569'} strokeWidth={1.5} />
      <text x={-13} y={-1} fill="#e2e8f0" fontSize={12} fontWeight={700} textAnchor="middle">+</text>
      {sounding && <path d="M7,-18 Q14,-21 14,-28 M11,-13 Q22,-18 22,-29 M15,-9 Q30,-16 30,-30" fill="none" stroke="#d97706" strokeWidth={2} strokeLinecap="round" />}
    </g>
  );
}

function BuzzerSchematic({ state }: RendererProps<BuzzerState>) {
  const sounding = Boolean(state?.sounding);
  return (
    <g data-sounding={sounding}>
      <title>{sounding ? '蜂鸣器：鸣响' : '蜂鸣器：未鸣响'}</title>
      <path d="M-40,20 H-16 M15,20 H40" fill="none" stroke={SCH} strokeWidth={2} />
      <path d="M-16,32 V8 H0 A15,12 0 0 1 0,32 Z" fill={sounding ? '#fef3c7' : '#fff'} stroke={SCH} strokeWidth={2} />
      <text x={-2} y={23.5} fill={SCH} fontSize={9} fontWeight={700} textAnchor="middle">BZ</text>
      <path d="M-9,3 A11,11 0 0 1 9,3 M-14,-1 A17,17 0 0 1 14,-1" fill="none" stroke={sounding ? '#d97706' : '#94a3b8'} strokeWidth={2} strokeLinecap="round" />
      {sounding && <path d="M-19,-6 A23,23 0 0 1 19,-6" fill="none" stroke="#d97706" strokeWidth={2} strokeLinecap="round" />}
    </g>
  );
}

export const ledRenderer: ComponentRenderer<LEDState> = { realistic: LedRealistic, schematic: LedSchematic };
export const buzzerRenderer: ComponentRenderer<BuzzerState> = { realistic: BuzzerRealistic, schematic: BuzzerSchematic };
