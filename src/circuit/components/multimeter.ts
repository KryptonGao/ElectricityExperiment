import { defineComponent, type Fault } from '../definition';
import type { ComponentInstance } from '../types';

const VOLTMETER_OHMS = 1e7;
const AMMETER_OHMS = 0.01;
const CONTINUITY_OHMS = 50;

export type MultimeterMode = 'voltage' | 'current' | 'resistance' | 'continuity';

export interface MultimeterState {
  mode: MultimeterMode;
  value: number | null;
  unit: string;
  displayValue?: string;
}

const modes = {
  voltage: { label: '直流电压档', reading: '直流电压', unit: 'V' },
  current: { label: '直流电流档', reading: '直流电流', unit: 'A' },
  resistance: { label: '电阻档', reading: '电阻', unit: 'Ω' },
  continuity: { label: '通断档', reading: '通断', unit: 'Ω' },
} as const;

function modeOf(comp: ComponentInstance): MultimeterMode {
  const mode = comp.params.mode;
  return mode === 'current' || mode === 'resistance' || mode === 'continuity' ? mode : 'voltage';
}

export const multimeter = defineComponent<MultimeterState>({
  type: 'multimeter',
  name: '多用电表',
  symbolName: '多用电表',
  aliases: ['万用表', '多用表', '数字万用表', '万用电表', 'DMM'],
  category: 'meter',
  description: `直流电压档并联（${VOLTMETER_OHMS / 1e6} MΩ），直流电流档串联（${AMMETER_OHMS} Ω）。断电后测量电阻和通断（≤ ${CONTINUITY_OHMS} Ω 为导通）；非线性元件按零偏置小信号电阻计算。`,
  labelPrefix: 'DMM',
  size: { w: 120, h: 160 },
  terminals: [
    { id: 'com', label: 'COM', x: -40, y: 60, polarity: 'negative' },
    { id: 'pos', label: '+', x: 40, y: 60, polarity: 'positive' },
  ],
  defaultParams: { mode: 'voltage' },
  paramSchema: [{
    key: 'mode',
    label: '测量档位',
    kind: 'select',
    options: Object.entries(modes).map(([value, { label }]) => ({ value, label })),
  }],
  stamp(comp, ctx) {
    const mode = modeOf(comp);
    if (mode === 'voltage') {
      ctx.resistor('input', ctx.node('pos'), ctx.node('com'), VOLTMETER_OHMS);
    } else if (mode === 'current') {
      ctx.resistor('input', ctx.node('pos'), ctx.node('com'), AMMETER_OHMS, { ideal: true });
    }
  },
  analyze(comp, ctx) {
    const mode = modeOf(comp);
    const { reading: label, unit } = modes[mode];
    const faults: Fault[] = [];
    let value: number | null = null;
    let displayValue: string | undefined;
    if (ctx.wireCount('pos') === 0 || ctx.wireCount('com') === 0) {
      displayValue = '待接线';
    } else if (mode === 'voltage' || mode === 'current') {
      if (ctx.solveStatus === 'singular') displayValue = '无读数';
      else value = mode === 'voltage' ? ctx.voltage('pos', 'com') : ctx.current('input');
    } else {
      const measurement = ctx.measureResistance('pos', 'com');
      switch (measurement.kind) {
        case 'live':
          displayValue = '带电';
          faults.push({
            code: 'multimeter-live',
            severity: 'warning',
            message: '多用电表接入了带电电路，请先断电再测量电阻或通断。',
            componentId: comp.id,
          });
          break;
        case 'open':
          displayValue = mode === 'continuity' ? '断路' : 'OL';
          break;
        case 'unavailable':
          displayValue = '无读数';
          break;
        case 'value':
          value = measurement.resistance;
          if (mode === 'continuity') displayValue = value <= CONTINUITY_OHMS ? '导通' : '断路';
          break;
      }
    }
    const display = displayValue === undefined ? {} : { displayValue };
    return {
      state: { mode, value, unit, ...display },
      readings: [{ key: 'value', label, value: value ?? 0, unit, ...display }],
      faults,
    };
  },
});
