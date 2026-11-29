import type {
  BellState,
  ElectromagnetState,
  HeaterState,
  MotorState,
  ResistanceWireState,
} from '../../circuit/components/labLoads';
import { SCH } from './sources';
import type { ComponentRenderer, RendererProps } from './types';
import './labLoads.css';

const ACTIVE_BLUE = '#0369a1';
const DEFAULT_TURNS = 100;

function level(value: number, scale: number): number {
  return value > 0 ? 1 / (1 + scale / value) : 0;
}

function Nameplate({ children }: { children: string }) {
  return <text x={0} y={33} textAnchor="middle" fill="#334155" fontSize={9} fontWeight={600}>{children}</text>;
}

function motorDirection(state: MotorState | undefined): -1 | 0 | 1 {
  return state && state.rpm > 0 ? state.direction : 0;
}

function RotationCue({ direction }: { direction: -1 | 1 }) {
  return (
    <path d="M-14,-26 A22,22 0 0 1 14,-26 M8,-26 H14 L13,-32"
      transform={direction === -1 ? 'scale(-1 1)' : undefined} fill="none" stroke={ACTIVE_BLUE}
      strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" pointerEvents="none" />
  );
}

function MotorRealistic({ state }: RendererProps<MotorState>) {
  const direction = motorDirection(state);
  return (
    <g data-running={direction !== 0}>
      <title>{direction ? '电动机：运转' : '电动机：静止'}</title>
      <rect x={-47} y={21} width={94} height={16} rx={4} fill="url(#g-panel)" stroke="#a0aab6" />
      <path d="M-60,0 H-32 M32,0 H60" stroke="url(#g-metal)" strokeWidth={5} />
      <rect x={-35} y={-15} width={70} height={34} rx={7} fill="url(#g-plastic-blue)" stroke="#203c64" />
      <circle r={24} fill="url(#g-metal)" stroke="#64748b" filter="url(#f-soft)" />
      <circle r={19} fill="#10283d" stroke={direction ? '#38bdf8' : '#475569'} strokeWidth={2} />
      <g className={direction ? 'lab-load-motor-rotor' : undefined} style={direction && state ? {
        animationDuration: `${Math.max(0.26, 2.4 / (1 + state.rpm / 900))}s`,
        animationDirection: direction === -1 ? 'reverse' : 'normal',
      } : undefined}>
        <circle r={15} fill={direction ? '#075985' : '#344b60'} />
        <path d="M-2,-4 L-5,-13 Q2,-16 7,-11 L3,-4 Z M4,0 L14,2 Q13,9 7,12 L1,4 Z M-2,4 L-8,12 Q-14,8 -14,1 L-4,0 Z"
          fill={direction ? '#7dd3fc' : '#b3c0cc'} />
        <path d="M-3,-11 Q0,-12 3,-11" fill="none" stroke="#f8fafc" strokeWidth={1.7} strokeLinecap="round" />
        <circle r={4.5} fill="url(#g-metal)" stroke="#334155" />
      </g>
      {direction !== 0 && <RotationCue direction={direction} />}
      <Nameplate>电动机</Nameplate>
    </g>
  );
}

function MotorSchematic({ state }: RendererProps<MotorState>) {
  const direction = motorDirection(state);
  return (
    <g data-running={direction !== 0}>
      <title>{direction ? '电动机：运转' : '电动机：静止'}</title>
      <path d="M-60,0 H-19 M19,0 H60" stroke={SCH} strokeWidth={2} />
      <circle r={19} fill={direction ? '#e0f2fe' : '#fff'} stroke={SCH} strokeWidth={2} />
      <text y={6} textAnchor="middle" fill={SCH} fontSize={17} fontWeight={700}>M</text>
      {direction !== 0 && <RotationCue direction={direction} />}
    </g>
  );
}

const heaterElement = 'M-39,0 H-34 V10 A4,4 0 0 0 -26,10 V-10 A4,4 0 0 1 -18,-10 V10 A4,4 0 0 0 -10,10 V-10 A4,4 0 0 1 -2,-10 V10 A4,4 0 0 0 6,10 V-10 A4,4 0 0 1 14,-10 V10 A4,4 0 0 0 22,10 V-10 A4,4 0 0 1 30,-10 V0 H39';

function HeatMarks({ stroke, opacity = 1 }: { stroke: string; opacity?: number }) {
  return (
    <path d="M-11,-15 C-17,-20 -6,-23 -11,-29 M0,-15 C-6,-20 5,-23 0,-29 M11,-15 C5,-20 16,-23 11,-29"
      fill="none" stroke={stroke} strokeWidth={1.8} strokeLinecap="round" opacity={opacity} pointerEvents="none" />
  );
}

function heaterLevel(state: HeaterState | undefined): number {
  const power = state?.power ?? 0;
  return power > 1e-9 ? level(power, 3) : 0;
}

function HeaterRealistic({ state }: RendererProps<HeaterState>) {
  const heat = heaterLevel(state);
  const heating = heat > 0;
  return (
    <g data-heating={heating}>
      <title>{heating ? '电热丝：加热' : '电热丝：未加热'}</title>
      <rect x={-48} y={-23} width={96} height={60} rx={7} fill="url(#g-ceramic)" stroke="#b9ae93" filter="url(#f-soft)" />
      <rect x={-42} y={-18} width={84} height={37} rx={4} fill={heating ? '#ffead4' : '#f5f0e3'} stroke="#c8bca1" />
      <path d="M-60,0 H-39 M39,0 H60" stroke="url(#g-metal)" strokeWidth={5} />
      {heating && <path d={heaterElement} fill="none" stroke="#fb923c" strokeWidth={8} filter="url(#f-blur)" opacity={0.2 + 0.75 * heat} pointerEvents="none" />}
      <path d={heaterElement} fill="none" stroke={heating ? '#c2410c' : '#645950'} strokeWidth={4} strokeLinejoin="round" />
      {heating && (
        <g pointerEvents="none">
          <path d={heaterElement} fill="none" stroke="#ffca78" strokeWidth={2.4} opacity={0.25 + 0.75 * heat} />
          <g transform="translate(0,-7)"><HeatMarks stroke="#d97706" opacity={0.45 + 0.55 * heat} /></g>
        </g>
      )}
      <Nameplate>电热丝</Nameplate>
    </g>
  );
}

function HeaterSchematic({ state }: RendererProps<HeaterState>) {
  const heat = heaterLevel(state);
  const heating = heat > 0;
  return (
    <g data-heating={heating}>
      <title>{heating ? '电热丝：加热' : '电热丝：未加热'}</title>
      <path d="M-60,0 H-26 M26,0 H60" stroke={SCH} strokeWidth={2} />
      <rect x={-26} y={-9} width={52} height={18} fill="#fff" stroke={SCH} strokeWidth={2} />
      {heating && <rect x={-25} y={-8} width={50} height={16} fill="#fb923c" opacity={0.15 + heat * 0.45} pointerEvents="none" />}
      <HeatMarks stroke={heating ? '#c2410c' : SCH} />
    </g>
  );
}

function magneticLevel(state: ElectromagnetState | undefined): number {
  return state?.direction ? level(state.strength, 1) : 0;
}

function MagneticFeedback({ state, shape }: { state: ElectromagnetState | undefined; shape: 'spool' | 'symbol' }) {
  const field = magneticLevel(state);
  if (!state || field === 0) return null;
  const forward = state.direction === 1;
  return (
    <g pointerEvents="none">
      <g fill="none" stroke="#0284c7" strokeWidth={1.5} strokeLinecap="round">
        <path d={shape === 'spool' ? 'M-49,-7 C-37,-40 37,-40 49,-7 M-49,7 C-37,31 37,31 49,7'
          : 'M-43,-3 C-35,-36 35,-36 43,-3 M-43,3 C-35,34 35,34 43,3'} opacity={0.38 + 0.62 * field} />
        <path d={shape === 'spool' ? 'M-54,-7 C-51,-49 51,-49 54,-7' : 'M-49,-3 C-45,-47 45,-47 49,-3'} opacity={0.8 * field} />
      </g>
      <g textAnchor="middle" fontSize={10} fontWeight={700}>
        <text x={-58} y={-12} fill={forward ? '#be123c' : '#0369a1'}>{forward ? 'N' : 'S'}</text>
        <text x={58} y={-12} fill={forward ? '#0369a1' : '#be123c'}>{forward ? 'S' : 'N'}</text>
      </g>
    </g>
  );
}

function ElectromagnetRealistic({ comp, state }: RendererProps<ElectromagnetState>) {
  const ironCore = comp.params.ironCore !== false;
  const turns = Number(comp.params.turns ?? DEFAULT_TURNS);
  const relativeTurns = turns > 0 ? turns / DEFAULT_TURNS : 1;
  const windingCount = Math.max(6, Math.min(24, Math.round(14 * Math.sqrt(relativeTurns))));
  const energized = magneticLevel(state) > 0;
  const forward = state?.direction === 1;
  return (
    <g data-energized={energized}>
      <title>{energized ? '电磁铁：励磁' : '电磁铁：未励磁'}</title>
      <MagneticFeedback state={state} shape="spool" />
      <path d="M-80,0 H-70 V16 H-40 L-32,8 M80,0 H70 V16 H40 L32,8" fill="none" stroke="url(#g-copper)" strokeWidth={3} strokeLinejoin="round" />
      {ironCore && <rect x={-54} y={-6} width={108} height={12} rx={2} fill="url(#g-metal)" stroke="#697482" />}
      <rect x={-35} y={-15} width={70} height={30} rx={6} fill="url(#g-copper)" stroke="#8d4b28" filter="url(#f-soft)" />
      {Array.from({ length: windingCount }, (_, index) => {
        const windingX = -31 + (60 * index) / (windingCount - 1);
        return <path key={index} d={`M${windingX},-14 l2,28`} stroke={energized ? '#7f3e1e' : '#874b30'} strokeWidth={1.3} />;
      })}
      {[-36, 36].map((flangeX) => (
        <g key={flangeX}>
          <ellipse cx={flangeX} rx={5} ry={19} fill="url(#g-panel)" stroke="#64748b" />
          <ellipse cx={flangeX} rx={2.5} ry={7} fill={ironCore ? 'url(#g-metal-h)' : '#334155'} />
        </g>
      ))}
      {energized && ironCore && (
        <g pointerEvents="none" strokeWidth={3} strokeLinecap="round">
          <path d="M-53,-4 V4" stroke={forward ? '#e11d48' : '#0284c7'} />
          <path d="M53,-4 V4" stroke={forward ? '#0284c7' : '#e11d48'} />
        </g>
      )}
      <Nameplate>电磁铁</Nameplate>
    </g>
  );
}

function ElectromagnetSchematic({ comp, state }: RendererProps<ElectromagnetState>) {
  const energized = magneticLevel(state) > 0;
  return (
    <g data-energized={energized}>
      <title>{energized ? '电磁铁：励磁' : '电磁铁：未励磁'}</title>
      <MagneticFeedback state={state} shape="symbol" />
      <path d="M-80,0 H-36 a9,12 0 0 1 18,0 a9,12 0 0 1 18,0 a9,12 0 0 1 18,0 a9,12 0 0 1 18,0 H80"
        fill="none" stroke={SCH} strokeWidth={2} />
      {comp.params.ironCore !== false && <path d="M-36,8 H36 M-36,13 H36" stroke={energized ? ACTIVE_BLUE : SCH} strokeWidth={2} />}
    </g>
  );
}

function BellRealistic({ state }: RendererProps<BellState>) {
  const ringing = !!state?.ringing;
  return (
    <g data-ringing={ringing}>
      <title>{ringing ? '电铃：鸣响' : '电铃：未鸣响'}</title>
      <rect x={-49} y={10} width={98} height={27} rx={5} fill="url(#g-panel)" stroke="#9ca8b4" />
      <path d="M-60,0 H-48 V19 H14 M60,0 H48 V17 H31" fill="none" stroke="url(#g-copper)" strokeWidth={3} strokeLinejoin="round" />
      <rect x={12} y={12} width={20} height={12} rx={2} fill="url(#g-copper)" stroke="#7d4220" />
      <path d="M16,13 V23 M20,13 V23 M24,13 V23 M28,13 V23" stroke="#844522" />
      <path d="M-40,4 Q-35,0 -34,-8 C-32,-21 -22,-29 -8,-29 C6,-29 16,-21 19,-8 Q21,0 27,4 V9 H-40 Z"
        fill="url(#g-brass)" stroke="#82611c" strokeWidth={1.3} filter="url(#f-soft)" />
      <path d="M-29,-8 Q-25,-22 -10,-24" fill="none" stroke="#fff3c4" strokeWidth={2} strokeLinecap="round" opacity={0.7} />
      <path d="M-39,5 H26" stroke="#ffe5a0" strokeWidth={1.4} />
      <g className={ringing ? 'lab-load-bell-hammer' : undefined}>
        <path d="M43,20 L37,13 L36,4" fill="none" stroke="#475569" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={35} cy={3} r={4.8} fill="url(#g-metal)" stroke="#596575" />
      </g>
      <circle cx={43} cy={20} r={2.5} fill="#697482" />
      {ringing && <path d="M-36,-15 Q-38,-24 -32,-31 M-42,-17 Q-44,-29 -36,-36 M17,-25 Q23,-24 27,-17"
        fill="none" stroke="#b45309" strokeWidth={2} strokeLinecap="round" pointerEvents="none" />}
      <Nameplate>电铃</Nameplate>
    </g>
  );
}

function BellSchematic({ state }: RendererProps<BellState>) {
  const ringing = !!state?.ringing;
  return (
    <g data-ringing={ringing}>
      <title>{ringing ? '电铃：鸣响' : '电铃：未鸣响'}</title>
      <path d="M-60,0 H-25 M25,0 H60" stroke={SCH} strokeWidth={2} />
      <path d="M-25,0 Q-21,-2 -20,-8 C-17,-25 17,-25 20,-8 Q21,-2 25,0 Z"
        fill={ringing ? '#fef3c7' : '#fff'} stroke={SCH} strokeWidth={2} strokeLinejoin="round" />
      <g className={ringing ? 'lab-load-bell-clapper' : undefined} stroke={SCH}>
        <path d="M0,1 V8" strokeWidth={2} />
        <circle cy={11} r={3} fill={ringing ? '#fbbf24' : '#fff'} strokeWidth={1.7} />
      </g>
      {ringing && <path d="M-14,-24 Q0,-33 14,-24 M-20,-28 Q0,-42 20,-28" fill="none" stroke="#b45309"
        strokeWidth={2} strokeLinecap="round" pointerEvents="none" />}
    </g>
  );
}

const DEFAULT_WIRE_COLOR = '#60544e';
const WIRE_COLORS = new Map([
  ['nichrome', DEFAULT_WIRE_COLOR],
  ['constantan', '#887156'],
  ['copper', '#ad632f'],
  ['iron', '#54616f'],
  ['aluminum', '#74818e'],
]);

function wireFeedback(state: ResistanceWireState | undefined) {
  const current = Math.abs(state?.current ?? 0);
  const conducting = current >= 1e-9;
  const intensity = conducting ? level(current ** 2 * (state?.resistance ?? 0), 2) : 0;
  return { conducting, intensity };
}

function ResistanceWireRealistic({ comp, state }: RendererProps<ResistanceWireState>) {
  const { conducting, intensity } = wireFeedback(state);
  const length = Number(comp.params.length);
  const area = Number(comp.params.area);
  const bow = 2 + 14 * level(length > 0 ? length : 1, 1.5);
  const thickness = Math.max(1.4, Math.min(4.6, 2.8 + 0.6 * Math.log2(area > 0 ? area : 0.5)));
  const metal = WIRE_COLORS.get(String(comp.params.material ?? 'nichrome')) ?? DEFAULT_WIRE_COLOR;
  const wire = `M-57,0 Q0,${bow} 57,0`;
  return (
    <g data-conducting={conducting}>
      <title>{conducting ? '实验电阻丝：导电' : '实验电阻丝：未导电'}</title>
      <rect x={-69} y={13} width={138} height={24} rx={5} fill="url(#g-ceramic)" stroke="#b9ae93" filter="url(#f-soft)" />
      <path d="M-80,0 H-57 M57,0 H80" stroke="url(#g-metal)" strokeWidth={4} />
      {[-57, 57].map((supportX) => (
        <g key={supportX}>
          <rect x={supportX - 6} y={-6} width={12} height={24} rx={3} fill="url(#g-ceramic)" stroke="#aca28c" />
          <rect x={supportX - 5} y={-5} width={10} height={10} rx={2} fill="url(#g-brass)" stroke="#8a6418" />
        </g>
      ))}
      {conducting && <path d={wire} fill="none" stroke="#38bdf8" strokeWidth={thickness + 3} opacity={0.25 + 0.45 * intensity} strokeLinecap="round" pointerEvents="none" />}
      <path d={wire} fill="none" stroke={conducting ? ACTIVE_BLUE : metal} strokeWidth={thickness} strokeLinecap="round" />
      <Nameplate>实验电阻丝</Nameplate>
    </g>
  );
}

function ResistanceWireSchematic({ state }: RendererProps<ResistanceWireState>) {
  const { conducting, intensity } = wireFeedback(state);
  const wire = 'M-45,0 l5,-8 l10,16 l10,-16 l10,16 l10,-16 l10,16 l10,-16 l10,16 l10,-16 l5,8';
  return (
    <g data-conducting={conducting}>
      <title>{conducting ? '实验电阻丝：导电' : '实验电阻丝：未导电'}</title>
      <path d="M-80,0 H-45 M45,0 H80" stroke={SCH} strokeWidth={2} />
      {conducting && <path d={wire} fill="none" stroke="#7dd3fc" strokeWidth={5} opacity={0.35 + 0.6 * intensity} strokeLinejoin="round" pointerEvents="none" />}
      <path d={wire} fill="none" stroke={conducting ? ACTIVE_BLUE : SCH} strokeWidth={2} strokeLinejoin="round" />
    </g>
  );
}

export const motorRenderer: ComponentRenderer<MotorState> = { realistic: MotorRealistic, schematic: MotorSchematic };
export const heaterRenderer: ComponentRenderer<HeaterState> = { realistic: HeaterRealistic, schematic: HeaterSchematic };
export const electromagnetRenderer: ComponentRenderer<ElectromagnetState> = { realistic: ElectromagnetRealistic, schematic: ElectromagnetSchematic };
export const bellRenderer: ComponentRenderer<BellState> = { realistic: BellRealistic, schematic: BellSchematic };
export const resistanceWireRenderer: ComponentRenderer<ResistanceWireState> = { realistic: ResistanceWireRealistic, schematic: ResistanceWireSchematic };
