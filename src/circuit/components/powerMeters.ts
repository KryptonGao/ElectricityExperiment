import { defineComponent, num, R_IDEAL, type Fault, type TerminalDef } from '../definition';
import type { ComponentInstance } from '../types';

export interface PowerMeterState {
  voltage: number;
  current: number;
  power: number;
}

export const JOULES_PER_KWH = 3_600_000;

export function initialEnergyKWh(comp: ComponentInstance): number {
  return Math.max(0, num(comp, 'energyKWh'));
}

const terminals: TerminalDef[] = [
  { id: 'iPlus', label: 'I+', x: -80, y: -40, polarity: 'positive' },
  { id: 'iMinus', label: 'I−', x: 80, y: -40, polarity: 'negative' },
  { id: 'vPlus', label: 'V+', x: -80, y: 40, polarity: 'positive' },
  { id: 'vMinus', label: 'V−', x: 80, y: 40, polarity: 'negative' },
];

function makePowerMeter(type: 'energyMeter' | 'wattmeter') {
  const energy = type === 'energyMeter';
  const name = energy ? '电能表' : '功率表';
  const aliases = energy ? ['电度表', '千瓦时表'] : ['瓦特表'];
  const wiring = 'I+、I− 串联在负载支路，V+、V− 并联在负载两端。';
  return defineComponent<PowerMeterState>({
    type, name, symbolName: name, aliases, category: 'meter',
    description: wiring + (energy ? '累计正向耗电量，断电保留表底。' : '显示实际功率 P = UI；负值表示功率方向相反。'),
    size: { w: 160, h: 120 }, terminals,
    labelPrefix: energy ? 'Wh' : 'W',
    defaultParams: energy ? { energyKWh: 0 } : {},
    paramSchema: [],
    stamp(_comp, ctx) {
      ctx.resistor('shunt', ctx.node('iPlus'), ctx.node('iMinus'), R_IDEAL, { ideal: true });
    },
    analyze(comp, ctx) {
      const current = ctx.current('shunt');
      const voltage = ctx.voltage('vPlus', 'vMinus');
      const allWired = terminals.every((post) => ctx.wireCount(post.id) > 0);
      const power = allWired ? voltage * current : 0;
      const faults: Fault[] = [];
      if (!allWired && terminals.some((post) => ctx.wireCount(post.id) > 0)) {
        faults.push({ code: 'power-meter-wiring', severity: 'info', componentId: comp.id, message: `测量功率需要接齐四个接线柱：${wiring}` });
      } else if (power < -1e-9) {
        faults.push({ code: 'power-meter-reversed', severity: 'info', componentId: comp.id, message: `功率方向为反向，请检查电流和电压接线柱的极性。${energy ? '反向功率不计入累计耗电量。' : ''}` });
      }
      return {
        state: { voltage, current, power },
        readings: [
          ...(energy ? [{ key: 'value', label: '累计耗电量', value: initialEnergyKWh(comp), unit: 'kWh' }] : []),
          { key: energy ? 'P' : 'value', label: '实际功率', value: power, unit: 'W' },
          { key: 'U', label: '负载电压', value: voltage, unit: 'V' },
          { key: 'I', label: '支路电流', value: current, unit: 'A' },
        ],
        faults,
      };
    },
  });
}

export const energyMeter = makePowerMeter('energyMeter');
export const wattmeter = makePowerMeter('wattmeter');
