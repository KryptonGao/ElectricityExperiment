import {
  BOX_DIGITS, boxDigit, boxResistance, dpdt, dpdtPoles, resistanceBox, spdt, spdtPoles, throwPosition,
  type ChangeoverPole, type ChangeoverState, type ResistanceBoxState,
} from '../../circuit/components/changeover';
import type { Point } from '../../circuit/types';
import { SCH } from './sources';
import type { ComponentRenderer, RendererProps } from './types';

function changeoverRenderer(size: { w: number; h: number }, poles: readonly ChangeoverPole[]): ComponentRenderer<ChangeoverState> {
  function Body({ comp, realistic }: RendererProps<ChangeoverState> & { realistic: boolean }) {
    const index = throwPosition(comp) - 1;
    const blades = poles.map(({ common, throws }) => {
      const pivot = { x: common.x + 32, y: common.y };
      const contacts = throws.map(({ x, y }) => ({ x: x - 32, y }));
      const tip = contacts[index];
      return {
        pivot, contacts, tip,
        middle: { x: (pivot.x + tip.x) / 2, y: (pivot.y + tip.y) / 2 },
      };
    });
    const ceramic = { x: -size.w / 2 + 9, y: -size.h / 2 + 8, width: size.w - 18, height: size.h - 16 };
    const lead = (terminal: Point, contact: Point) => realistic ? (
      <rect x={Math.min(terminal.x, contact.x)} y={terminal.y - 3} width={Math.abs(contact.x - terminal.x)} height={6} fill="url(#g-copper)" />
    ) : (
      <line x1={terminal.x} y1={terminal.y} x2={contact.x} y2={contact.y} stroke={SCH} strokeWidth={2} />
    );
    const contactDot = (contact: Point) => (
      <circle
        cx={contact.x} cy={contact.y} r={realistic ? 6 : 3}
        fill={realistic ? 'url(#g-brass)' : '#fff'} stroke={realistic ? '#7a5a18' : SCH}
        strokeWidth={realistic ? 0.8 : 1.6}
      />
    );
    return (
      <g>
        {realistic && <rect {...ceramic} rx={8} fill="url(#g-ceramic)" stroke="#bfb59c" filter="url(#f-shadow)" />}
        {poles.map(({ common, throws }, poleIndex) => {
          const { pivot, contacts } = blades[poleIndex];
          return (
            <g key={common.id}>
              {lead(common, pivot)}
              {contactDot(pivot)}
              {throws.map((terminal, throwIndex) => (
                <g key={terminal.id}>
                  {lead(terminal, contacts[throwIndex])}
                  {contactDot(contacts[throwIndex])}
                </g>
              ))}
            </g>
          );
        })}
        {blades.length === 2 && (
          <line
            x1={blades[0].middle.x} y1={blades[0].middle.y} x2={blades[1].middle.x} y2={blades[1].middle.y}
            stroke={realistic ? '#4a5260' : SCH} strokeWidth={realistic ? 7 : 1.5}
            strokeDasharray={realistic ? undefined : '5 4'} pointerEvents="none"
          />
        )}
        {blades.map(({ pivot, tip }, poleIndex) => {
          const reach = Math.hypot(tip.x - pivot.x, tip.y - pivot.y);
          const angle = Math.atan2(tip.y - pivot.y, tip.x - pivot.x) * 180 / Math.PI;
          return (
            <g key={poles[poleIndex].common.id} data-action="cycle:position" style={{ cursor: 'pointer' }}>
              <line x1={pivot.x} y1={pivot.y} x2={tip.x} y2={tip.y} stroke="transparent" strokeWidth={18} />
              {realistic ? (
                <g transform={`translate(${pivot.x},${pivot.y}) rotate(${angle})`}>
                  <rect x={-4} y={-3.5} width={reach + 8} height={7} rx={3} fill="url(#g-copper)" stroke="#7d4220" strokeWidth={0.8} />
                  <rect x={reach / 2 - 12} y={-6} width={24} height={12} rx={4} fill="url(#g-plastic-dark)" />
                  <circle r={3} fill="url(#g-metal)" stroke="#555" strokeWidth={0.5} />
                </g>
              ) : (
                <line x1={pivot.x} y1={pivot.y} x2={tip.x} y2={tip.y} stroke={SCH} strokeWidth={2.2} strokeLinecap="round" />
              )}
            </g>
          );
        })}
      </g>
    );
  }
  return {
    realistic: (props) => <Body {...props} realistic />,
    schematic: (props) => <Body {...props} realistic={false} />,
  };
}

const [boxLeft, boxRight] = resistanceBox.terminals;

function BoxRealistic({ comp }: RendererProps<ResistanceBoxState>) {
  return (
    <g>
      <rect x={boxLeft.x} y={boxLeft.y - 4} width={20} height={8} fill="url(#g-brass)" />
      <rect x={boxRight.x - 20} y={boxRight.y - 4} width={20} height={8} fill="url(#g-brass)" />
      <g filter="url(#f-shadow)">
        <rect x={-105} y={-53} width={210} height={106} rx={10} fill="url(#g-plastic-dark)" />
        <rect x={-99} y={-47} width={198} height={94} rx={6} fill="url(#g-panel)" stroke="#7d868f" />
      </g>
      <text y={-33} textAnchor="middle" fontSize={11} fontWeight={700} fill={SCH}>{`电阻箱 · ${boxResistance(comp)} Ω`}</text>
      {BOX_DIGITS.map(({ key, multiplier, label }, index) => {
        const digit = boxDigit(comp, key);
        return (
          <g
            key={key} transform={`translate(${(index - 1.5) * 46},6)`}
            data-action={`cycle:${key}`} style={{ cursor: 'pointer' }}
          >
            <title>{`${label}：${digit}（点击加一）`}</title>
            <rect x={-21} y={-34} width={42} height={68} fill="transparent" />
            <rect x={-9} y={-32} width={18} height={14} rx={2} fill="url(#g-plastic-dark)" />
            <text y={-21} textAnchor="middle" fontSize={11} fontWeight={700} fill="#f8fafc">{digit}</text>
            <circle r={15} fill="url(#g-knob)" stroke="#111827" filter="url(#f-soft)" />
            <line x1={0} y1={-6} x2={0} y2={-12} stroke="#e5e7eb" strokeWidth={2.5} strokeLinecap="round" transform={`rotate(${digit * 36})`} />
            <text y={31} textAnchor="middle" fontSize={10} fontWeight={600} fill={SCH}>{`×${multiplier}`}</text>
          </g>
        );
      })}
    </g>
  );
}

function BoxSchematic({ comp }: RendererProps<ResistanceBoxState>) {
  return (
    <g stroke={SCH} strokeWidth={2}>
      <line x1={boxLeft.x} y1={boxLeft.y} x2={-39} y2={0} />
      <line x1={39} y1={0} x2={boxRight.x} y2={boxRight.y} />
      <rect x={-39} y={-11} width={78} height={22} fill="#fff" />
      <path d="M-23,19 L22,-20 M14,-19 L22,-20 L20,-12" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <text y={36} textAnchor="middle" fill={SCH} stroke="none" fontSize={12} fontWeight={600}>{`${boxResistance(comp)} Ω`}</text>
    </g>
  );
}

export const spdtRenderer = changeoverRenderer(spdt.size, spdtPoles);
export const dpdtRenderer = changeoverRenderer(dpdt.size, dpdtPoles);
export const resistanceBoxRenderer: ComponentRenderer<ResistanceBoxState> = { realistic: BoxRealistic, schematic: BoxSchematic };
