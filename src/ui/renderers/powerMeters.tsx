import type { PowerMeterState } from '../../circuit/components/powerMeters';
import { useEnergyKWh } from '../EnergyMeters';
import { formatKWh, formatReading } from '../format';
import { SCH } from './sources';
import type { ComponentRenderer, RendererProps } from './types';

interface MeterFaceProps {
  energy?: boolean;
  reading: string;
}

function EnergyReadout({ reading, baseline, fill }: { reading: string; baseline: number; fill: string }) {
  const [value, unit] = reading.split(' ');
  return (
    <text y={baseline} textAnchor="middle" fontFamily="monospace" fontWeight={700} fill={fill}>
      <tspan fontSize={Math.min(14, 121 / value.length)}>{value}</tspan>{' '}
      <tspan x={0} y={baseline + 12} fontSize={9}>{unit}</tspan>
    </text>
  );
}

function PowerMeterRealistic({ energy, reading }: MeterFaceProps) {
  const name = energy ? '电能表' : '功率表';
  return (
    <g>
      <title>{`${name}：${reading}`}</title>
      <rect x={-77} y={-55} width={154} height={110} rx={energy ? 7 : 11} fill={energy ? 'url(#g-ceramic)' : 'url(#g-plastic-blue)'} stroke={energy ? '#b9ae93' : '#223b5e'} filter="url(#f-shadow)" />
      <rect x={-52} y={-47} width={104} height={94} rx={6} fill={energy ? 'url(#g-plastic-dark)' : 'url(#g-panel)'} stroke={energy ? '#28313a' : '#7f98b4'} />
      <text y={-28} textAnchor="middle" fontSize={12} fontWeight={700} fill={energy ? '#f8fafc' : SCH}>{name}</text>
      <rect x={-46} y={-20} width={92} height={41} rx={4} fill="#263535" stroke="#1e293b" />
      <rect x={-42} y={-16} width={84} height={33} rx={2} fill={energy ? '#dae5bc' : '#dbe9df'} />
      <path d="M-40,-13 H40" stroke="#fff" opacity={0.55} />
      {energy ? (
        <EnergyReadout reading={reading} baseline={-1} fill="#182923" />
      ) : (
        <text y={7} textAnchor="middle" fontSize={Math.min(19, 126 / Math.max(1, reading.length))} fill="#182923" fontFamily="monospace" fontWeight={700}>{reading}</text>
      )}
      <text y={37} textAnchor="middle" fontSize={10} fontWeight={700} fill={energy ? '#e2e8f0' : SCH}>
        {energy ? '累计电能' : 'P = U × I'}
      </text>
    </g>
  );
}

function PowerMeterSchematic({ energy, reading }: MeterFaceProps) {
  const name = energy ? '电能表' : '功率表';
  return (
    <g>
      <title>{`${name}：${reading}`}</title>
      <g fill="none" stroke={SCH} strokeWidth={2} strokeLinejoin="round">
        <path d="M-80,-40 H-74 L-68,-46 H-38 V-18 H-23 M80,-40 H74 L68,-46 H38 V-18 H23" />
        <path d="M-80,40 H-74 L-68,46 H-42 V12 H-23 M80,40 H74 L68,46 H42 V12 H23" />
      </g>
      <circle cy={-3} r={28} fill="#fff" stroke={SCH} strokeWidth={2} />
      <g textAnchor="middle" fill={SCH} fontWeight={700}>
        <text y={3} fontSize={energy ? 15 : 20}>{energy ? 'kWh' : 'W'}</text>
        {energy ? (
          <EnergyReadout reading={reading} baseline={39} fill={SCH} />
        ) : (
          <text y={44} fontSize={Math.min(13, 109 / Math.max(1, reading.length))}>{reading}</text>
        )}
      </g>
    </g>
  );
}

function WattmeterBody({ state, view }: RendererProps<PowerMeterState>) {
  const Face = view === 'realistic' ? PowerMeterRealistic : PowerMeterSchematic;
  return <Face reading={formatReading(state?.power ?? 0, 'W')} />;
}

function EnergyMeterBody({ comp, state, view }: RendererProps<PowerMeterState>) {
  const kWh = useEnergyKWh(state ? comp.id : undefined);
  const Face = view === 'realistic' ? PowerMeterRealistic : PowerMeterSchematic;
  return <Face energy reading={formatKWh(kWh)} />;
}

export const wattmeterRenderer: ComponentRenderer<PowerMeterState> = { realistic: WattmeterBody, schematic: WattmeterBody };
export const energyMeterRenderer: ComponentRenderer<PowerMeterState> = { realistic: EnergyMeterBody, schematic: EnergyMeterBody };
