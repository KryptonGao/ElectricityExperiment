import type { RelayState } from '../../circuit/components/relay';
import { SCH } from './sources';
import type { ComponentRenderer, RendererProps } from './types';

const coilLeads = 'M-80,-40 H-74 L-67,-46 H-28 V-16 M-80,40 H-74 L-67,46 H-28 V16';
const contactLeads = 'M40,-25 H48 L56,-46 H67 L74,-40 H80 M40,25 H48 L56,46 H67 L74,40 H80 M12,0 H43 L51,14 H76 Q80,14 80,10 V0';
const windingTurns = [-12, -8, -4, 0, 4, 8, 12];

function RelayBody({ state, realistic }: RendererProps<RelayState> & { realistic: boolean }) {
  const energized = state?.energized ?? false;
  const throwY = energized ? 25 : -25;
  const connection = `COM → ${energized ? 'NO' : 'NC'}`;
  const metal = realistic ? 'url(#g-brass)' : SCH;
  return (
    <g data-energized={energized}>
      <title>{`继电器 · 5 V · ${energized ? '吸合' : '释放'} · ${connection}`}</title>
      {realistic && (
        <>
          <rect x={-76} y={-55} width={152} height={110} rx={8} fill="url(#g-plastic-blue)" stroke="#1e3a5f" filter="url(#f-shadow)" />
          <rect x={-53} y={-31} width={106} height={63} rx={5} fill="#14283c" stroke="#6482a3" />
          <path d="M-48,-27 H30" stroke="#f8fafc" opacity={0.2} strokeLinecap="round" />
        </>
      )}
      <g fill="none" strokeWidth={realistic ? 3.5 : 2} strokeLinejoin="round">
        <path d={coilLeads} stroke={realistic ? 'url(#g-copper)' : SCH} />
        <path d={contactLeads} stroke={metal} />
      </g>
      <path d={`M-17,0 H-5 L26,${throwY / 2}`} fill="none" stroke={realistic ? '#b8cee1' : SCH} strokeWidth={1.5} strokeDasharray="4 3" />
      {realistic ? (
        <>
          <rect x={-41} y={-17} width={26} height={34} rx={3} fill="url(#g-copper)" stroke="#784221" />
          {windingTurns.map((turn) => <path key={turn} d={`M-39,${turn + 2} L-17,${turn - 2}`} stroke={energized ? '#ffe3a8' : '#6e361a'} opacity={0.82} />)}
          <path d="M-41,-16 H-15 M-41,16 H-15" stroke="url(#g-metal)" strokeWidth={3} strokeLinecap="round" />
        </>
      ) : (
        <rect x={-39} y={-16} width={22} height={32} fill="#fff" stroke={SCH} strokeWidth={2} />
      )}
      {[-25, 25].map((contactY) => (
        <circle key={contactY} cx={40} cy={contactY} r={realistic ? 4 : 3} fill={realistic ? metal : '#fff'} stroke={realistic ? '#704f1e' : SCH} strokeWidth={1.4} />
      ))}
      <path d={`M12,0 L40,${throwY}`} fill="none" stroke={realistic ? '#efc784' : SCH} strokeWidth={realistic ? 4 : 2.2} strokeLinecap="round" />
      <circle cx={12} r={realistic ? 4.5 : 3} fill={realistic ? 'url(#g-metal)' : '#fff'} stroke={realistic ? '#554424' : SCH} strokeWidth={1.4} />
      <g textAnchor="middle" fill={realistic ? '#f8fafc' : SCH} fontWeight={700} pointerEvents="none">
        <text y={-33} fontSize={11}>继电器 · 5 V</text>
        <text y={44} fontSize={12}>{connection}</text>
      </g>
    </g>
  );
}

export const relayRenderer: ComponentRenderer<RelayState> = {
  realistic: (props) => <RelayBody {...props} realistic />,
  schematic: (props) => <RelayBody {...props} realistic={false} />,
};
