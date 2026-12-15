import { defineComponent, num } from '../definition';
import type { ComponentInstance } from '../types';

export const scopeDivisions = { horizontal: 8, vertical: 6 };
export const scopeScales = { voltsPerDiv: [0.2, 0.5, 1, 2, 5], secondsPerDiv: [0.1, 0.25, 0.5, 1, 2] };
const defaultScales = { voltsPerDiv: 2, secondsPerDiv: 0.5 };
type ScaleKey = keyof typeof scopeScales;

export function scopeScale(comp: ComponentInstance, key: ScaleKey): number {
  const value = num(comp, key, defaultScales[key]);
  return scopeScales[key].includes(value) ? value : defaultScales[key];
}

export interface ScopeState {
  connected: boolean;
  voltage: number;
  overRange: boolean;
}

export const oscilloscope = defineComponent<ScopeState>({
  type: 'oscilloscope',
  name: '示波器',
  symbolName: '示波器',
  aliases: ['示波仪'],
  category: 'meter',
  description: '将 CH1 和 COM 并联在被测元件两端。屏幕记录 CH1 相对 COM 的电压；稳定的直流电压显示为水平线。',
  size: { w: 200, h: 120 },
  labelPrefix: 'OSC',
  terminals: [
    { id: 'ch1', label: 'CH1', x: -60, y: 40, polarity: 'positive' },
    { id: 'com', label: 'COM', x: 60, y: 40, polarity: 'negative' },
  ],
  defaultParams: { ...defaultScales },
  paramSchema: [
    { key: 'voltsPerDiv', label: '垂直灵敏度', kind: 'select', options: scopeScales.voltsPerDiv.map((value) => ({ value, label: `${value} V / 格` })) },
    { key: 'secondsPerDiv', label: '水平时基', kind: 'select', options: scopeScales.secondsPerDiv.map((value) => ({ value, label: `${value} s / 格` })) },
  ],
  stamp(_comp, ctx) {
    ctx.resistor('input', ctx.node('ch1'), ctx.node('com'), 1e6);
  },
  analyze(comp, ctx) {
    const connected = ctx.wireCount('ch1') > 0 && ctx.wireCount('com') > 0;
    const voltage = connected ? ctx.voltage('ch1', 'com') : 0;
    const overRange = Math.abs(voltage) > (scopeDivisions.vertical / 2) * scopeScale(comp, 'voltsPerDiv') + 1e-8;
    return {
      state: { connected, voltage, overRange },
      readings: connected ? [{ key: 'value', label: 'CH1 对 COM 电压', value: voltage, unit: 'V' }] : [],
      faults: overRange ? [{ code: 'scope-offscreen', severity: 'warning', message: '电压超出屏幕，调大每格电压即可查看轨迹。', componentId: comp.id }] : [],
    };
  },
});
