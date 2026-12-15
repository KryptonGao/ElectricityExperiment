import { defineComponent, type Fault } from '../definition';
import type { ComponentInstance } from '../types';

const RANGES = [200, 2_000, 20_000, 200_000];
const CELL_VOLTAGE = 1.5;

export function ohmmeterRange(comp: ComponentInstance): number {
  const range = comp.params.range;
  return typeof range === 'number' && RANGES.includes(range) ? range : RANGES[0];
}

export function rangeLabel(range: number): string {
  return range < 1000 ? `${range} Ω` : `${range / 1000} kΩ`;
}

export interface OhmmeterState {
  range: number;
  status: 'measuring' | 'open' | 'overrange' | 'live' | 'unavailable';
  resistance: number | null;
  voltage: number;
  current: number;
}

const statusDisplay = { open: 'OL', overrange: 'OL', live: '带电', unavailable: '无读数' } as const;

export const ohmmeter = defineComponent<OhmmeterState>({
  type: 'ohmmeter', name: '欧姆表', symbolName: '欧姆表', aliases: ['电阻表'], category: 'meter', labelPrefix: 'OHM',
  description: '内置 1.5 V 测量电源。断开外部电源，将两支表笔接在待测电阻两端。默认量程 0–200 Ω；开路或超量程显示 OL。',
  size: { w: 160, h: 120 },
  terminals: [
    { id: 'com', label: 'COM', x: -60, y: 40, polarity: 'negative' },
    { id: 'pos', label: 'Ω', x: 60, y: 40, polarity: 'positive' },
  ],
  defaultParams: { range: RANGES[0] },
  paramSchema: [{
    key: 'range', label: '电阻量程', kind: 'select',
    options: RANGES.map((range) => ({ value: range, label: `0–${rangeLabel(range)}` })),
  }],
  stamp(comp, ctx) {
    ctx.testSupply('cell', ctx.node('pos'), ctx.node('com'), CELL_VOLTAGE, ohmmeterRange(comp));
  },
  analyze(comp, ctx) {
    const range = ohmmeterRange(comp);
    const voltage = ctx.voltage('pos', 'com');
    const current = -ctx.current('cell') || 0;
    const faults: Fault[] = [];
    let status: OhmmeterState['status'];
    let resistance: number | null = null;
    if (ctx.wireCount('pos') === 0 || ctx.wireCount('com') === 0) {
      status = 'open';
    } else if (!ctx.hasElement('cell')) {
      status = 'live';
      faults.push({ code: 'ohmmeter-live', severity: 'warning', componentId: comp.id, message: '测试电源已隔离。请断开被测电路的外部电源或其他欧姆表后再测量。' });
    } else if (ctx.solveStatus !== 'ok') {
      status = 'unavailable';
    } else if (Math.abs(current) < (CELL_VOLTAGE / range) * 1e-10) {
      status = 'open';
    } else {
      const measured = ctx.shorted('pos', 'com') ? 0 : Number((voltage / current).toPrecision(6));
      if (!Number.isFinite(measured) || measured < 0) {
        status = 'unavailable';
      } else if (measured > range) {
        status = 'overrange';
        faults.push({ code: 'ohmmeter-overrange', severity: 'warning', componentId: comp.id, message: range === RANGES[RANGES.length - 1] ? '被测电阻超过欧姆表的最大量程 200 kΩ。' : `被测电阻超过当前 ${rangeLabel(range)} 量程，请切换到更大量程。` });
      } else {
        status = 'measuring';
        resistance = measured;
      }
    }
    return {
      state: { range, status, resistance, voltage, current },
      readings: [
        { key: 'value', label: status === 'open' ? '电阻示数（开路）' : status === 'overrange' ? '电阻示数（超量程）' : '电阻示数', value: resistance ?? 0, unit: 'Ω', displayValue: status === 'measuring' ? undefined : statusDisplay[status] },
        { key: 'U', label: '表笔电压', value: voltage, unit: 'V' },
        { key: 'I', label: '测试电流', value: current, unit: 'A' },
      ],
      faults,
    };
  },
});
