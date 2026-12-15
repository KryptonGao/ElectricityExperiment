import { bool, defineComponent, num, R_IDEAL, type Fault, type Reading } from '../definition';
import type { ComponentInstance } from '../types';
import type { AnalyzeContext, StampContext } from '../definition';

export interface SourceState {
  /** Current delivered from the + terminal into the external circuit (A). */
  current: number;
  /** Terminal voltage U(+) − U(−) (V). */
  terminalVoltage: number;
  emf: number;
  shorted: boolean;
  overloaded: boolean;
  on: boolean;
}

function stampSource(ctx: StampContext, emf: number, internalR: number) {
  const pos = ctx.node('pos');
  const neg = ctx.node('neg');
  const inner = ctx.internalNode('emf');
  ctx.vsource('emf', inner, neg, emf);
  ctx.resistor('rint', inner, pos, Math.max(internalR, R_IDEAL));
}

function analyzeSource(
  comp: ComponentInstance,
  ctx: AnalyzeContext,
  emf: number,
  maxCurrent: number,
  on: boolean,
  name: string,
) {
  const current = on ? -ctx.current('emf') : 0;
  const terminalVoltage = ctx.voltage('pos', 'neg');
  const shorted = on && ctx.shorted('pos', 'neg');
  const overloaded = on && Math.abs(current) > maxCurrent;
  const faults: Fault[] = [];
  if (shorted) {
    faults.push({
      code: 'source-short',
      severity: 'danger',
      message: `${name}被短路：正负极之间只有导线（或电流表、闭合开关），电流极大，会损坏电源！`,
      componentId: comp.id,
    });
  } else if (overloaded) {
    faults.push({
      code: 'source-overload',
      severity: 'danger',
      message: `${name}输出电流 ${Math.abs(current).toFixed(2)} A 超过允许值 ${maxCurrent} A，电路中电阻过小。`,
      componentId: comp.id,
    });
  }
  if (on && current < -1e-6) {
    faults.push({
      code: 'source-reverse',
      severity: 'warning',
      message: `${name}中有电流反向流入（被其他更高电压的电源充电）。`,
      componentId: comp.id,
    });
  }
  const readings: Reading[] = [
    { key: 'U', label: '端电压', value: terminalVoltage, unit: 'V' },
    { key: 'I', label: '输出电流', value: current, unit: 'A' },
    { key: 'P', label: '输出功率', value: terminalVoltage * current, unit: 'W' },
  ];
  const state: SourceState = { current, terminalVoltage, emf, shorted, overloaded, on };
  return { state, readings, faults, probe: { voltage: terminalVoltage, current } };
}

export const battery = defineComponent<SourceState>({
  type: 'battery',
  name: '电池组',
  symbolName: '电池',
  aliases: ['干电池', '电池盒'],
  category: 'source',
  description: '干电池及电池座，每节 1.5 V，默认两节串联为 3 V。',
  size: { w: 160, h: 80 },
  labelPrefix: 'E',
  terminals: [
    { id: 'neg', label: '−', x: -80, y: 0, polarity: 'negative' },
    { id: 'pos', label: '+', x: 80, y: 0, polarity: 'positive' },
  ],
  defaultParams: { cells: 2, internalResistance: 0 },
  paramSchema: [
    {
      key: 'cells',
      label: '电池节数',
      kind: 'select',
      options: [
        { value: 1, label: '1 节 (1.5 V)' },
        { value: 2, label: '2 节 (3 V)' },
        { value: 3, label: '3 节 (4.5 V)' },
      ],
    },
    {
      key: 'internalResistance',
      label: '内阻',
      kind: 'number',
      unit: 'Ω',
      min: 0,
      max: 5,
      step: 0.1,
      hint: '初中阶段通常忽略电源内阻（取 0）',
    },
  ],
  stamp(comp, ctx) {
    stampSource(ctx, num(comp, 'cells', 2) * 1.5, num(comp, 'internalResistance', 0));
  },
  analyze(comp, ctx) {
    return analyzeSource(comp, ctx, num(comp, 'cells', 2) * 1.5, 3, true, '电池组');
  },
});

export const powerSupply = defineComponent<SourceState>({
  type: 'powerSupply',
  name: '学生电源',
  symbolName: '直流电源',
  aliases: ['可调电源', '直流稳压电源'],
  category: 'source',
  description: '可调直流学生电源，输出电压 0–15 V 连续可调，带输出开关。',
  size: { w: 160, h: 120 },
  labelPrefix: 'U',
  terminals: [
    { id: 'neg', label: '−', x: -40, y: 40, polarity: 'negative' },
    { id: 'pos', label: '+', x: 40, y: 40, polarity: 'positive' },
  ],
  defaultParams: { voltage: 6, on: true, maxCurrent: 2 },
  paramSchema: [
    { key: 'voltage', label: '输出电压', kind: 'number', unit: 'V', min: 0, max: 15, step: 0.1, slider: true, precision: 1 },
    { key: 'on', label: '输出', kind: 'boolean', onLabel: '开启', offLabel: '关闭' },
    { key: 'maxCurrent', label: '最大输出电流', kind: 'number', unit: 'A', min: 0.5, max: 5, step: 0.5 },
  ],
  stamp(comp, ctx) {
    if (!bool(comp, 'on', true)) return;
    stampSource(ctx, num(comp, 'voltage', 6), 0);
  },
  analyze(comp, ctx) {
    const on = bool(comp, 'on', true);
    return analyzeSource(comp, ctx, on ? num(comp, 'voltage', 6) : 0, num(comp, 'maxCurrent', 2), on, '学生电源');
  },
});
