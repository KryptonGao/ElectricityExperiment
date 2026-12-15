import { defineComponent, num, R_IDEAL, type ComponentDefinition, type ParamSchema, type Reading, type TerminalDef } from '../definition';
import type { ComponentInstance } from '../types';
import type { TwoTerminalState } from './passive';

export type ThrowPosition = 1 | 2;

export interface ChangeoverPole {
  common: TerminalDef;
  throws: [TerminalDef, TerminalDef];
}

export interface ChangeoverState {
  position: ThrowPosition;
  poles: { current: number; openVoltage: number }[];
}

function makePole(prefix: string, centerY: number): ChangeoverPole {
  return {
    common: { id: prefix || 'com', label: prefix || 'C', x: -80, y: centerY },
    throws: [
      { id: `${prefix}1`, label: `${prefix}1`, x: 80, y: centerY - 20 },
      { id: `${prefix}2`, label: `${prefix}2`, x: 80, y: centerY + 20 },
    ],
  };
}

export const spdtPoles = [makePole('', 0)];
export const dpdtPoles = [makePole('A', -40), makePole('B', 40)];

export function throwPosition(comp: ComponentInstance): ThrowPosition {
  return comp.params.position === 2 ? 2 : 1;
}

type SwitchSpec = Pick<ComponentDefinition<ChangeoverState>, 'type' | 'name' | 'description' | 'size' | 'aliases'>;

function changeoverSwitch(spec: SwitchSpec, poles: readonly ChangeoverPole[]) {
  const single = poles.length === 1;
  return defineComponent<ChangeoverState>({
    ...spec,
    symbolName: spec.name,
    category: 'control',
    labelPrefix: 'S',
    terminals: poles.flatMap(({ common, throws }) => [common, ...throws]),
    defaultParams: { position: 1 },
    paramSchema: [{
      key: 'position',
      label: '掷位',
      kind: 'select',
      options: [{ value: 1, label: '1 档' }, { value: 2, label: '2 档' }],
    }],
    stamp(comp, ctx) {
      const position = throwPosition(comp);
      for (const { common, throws } of poles) {
        ctx.resistor(common.id, ctx.node(common.id), ctx.node(throws[position - 1].id), R_IDEAL, { ideal: true });
      }
    },
    analyze(comp, ctx) {
      const position = throwPosition(comp);
      const readings: Reading[] = [];
      const poleStates = poles.map(({ common, throws }) => {
        const current = ctx.current(common.id);
        const openVoltage = ctx.voltage(common.id, throws[position === 1 ? 1 : 0].id);
        const suffix = single ? '' : common.id;
        const label = single ? '' : `${common.label} 刀`;
        readings.push(
          { key: `I${suffix}`, label: `${label}通过电流`, value: current, unit: 'A' },
          { key: `Uopen${suffix}`, label: `${label}断开触点电压`, value: openVoltage, unit: 'V' },
        );
        return { current, openVoltage };
      });
      return {
        state: { position, poles: poleStates },
        readings,
        faults: [],
        probe: single ? { voltage: 0, current: poleStates[0].current } : undefined,
      };
    },
  });
}

export const spdt = changeoverSwitch({
  type: 'spdt',
  name: '单刀双掷开关',
  aliases: ['单刀双投开关', '单极转换开关'],
  description: '公共端 C 在 1、2 两个触点间切换，每次只接通一路。',
  size: { w: 160, h: 80 },
}, spdtPoles);

export const dpdt = changeoverSwitch({
  type: 'dpdt',
  name: '双刀双掷开关',
  aliases: ['双刀双投开关', '换向开关'],
  description: 'A、B 两刀同步切换到 1 档或 2 档，两刀的电路互相绝缘。',
  size: { w: 160, h: 160 },
}, dpdtPoles);

export const BOX_DIGITS = [
  { key: 'thousands', multiplier: 1000, label: '千位' },
  { key: 'hundreds', multiplier: 100, label: '百位' },
  { key: 'tens', multiplier: 10, label: '十位' },
  { key: 'ones', multiplier: 1, label: '个位' },
] as const;

export type BoxDigitKey = typeof BOX_DIGITS[number]['key'];

const boxDefaults = { thousands: 0, hundreds: 0, tens: 1, ones: 0 };
const digitOptions = Array.from({ length: 10 }, (_, value) => ({ value, label: String(value) }));

export function boxDigit(comp: ComponentInstance, key: BoxDigitKey): number {
  return Math.min(9, Math.max(0, Math.round(num(comp, key, boxDefaults[key]))));
}

export function boxResistance(comp: ComponentInstance): number {
  return BOX_DIGITS.reduce((sum, { key, multiplier }) => sum + boxDigit(comp, key) * multiplier, 0);
}

export interface ResistanceBoxState extends TwoTerminalState {
  resistance: number;
}

export const resistanceBox = defineComponent<ResistanceBoxState>({
  type: 'resistanceBox',
  name: '电阻箱',
  symbolName: '电阻箱',
  aliases: ['变阻箱'],
  category: 'control',
  description: '按千、百、十、个位分别选择 0–9，阻值为四档之和；全为 0 时相当于导线。',
  size: { w: 240, h: 120 },
  labelPrefix: 'RB',
  terminals: [
    { id: 'a', label: '', x: -120, y: 0 },
    { id: 'b', label: '', x: 120, y: 0 },
  ],
  defaultParams: boxDefaults,
  paramSchema: BOX_DIGITS.map(({ key, multiplier, label }): ParamSchema => ({
    key,
    label: `${label}（×${multiplier} Ω）`,
    kind: 'select',
    options: digitOptions,
  })),
  stamp(comp, ctx) {
    const resistance = boxResistance(comp);
    const ideal = resistance === 0;
    ctx.resistor('r', ctx.node('a'), ctx.node('b'), ideal ? R_IDEAL : resistance, { ideal });
  },
  analyze(comp, ctx) {
    const resistance = boxResistance(comp);
    const current = ctx.current('r');
    const voltage = resistance === 0 ? 0 : ctx.voltage('a', 'b');
    const power = voltage * current;
    const shorted = resistance > 0 && ctx.shorted('a', 'b');
    return {
      state: { resistance, current, voltage, power, shorted },
      readings: [
        { key: 'R', label: '设定阻值', value: resistance, unit: 'Ω' },
        { key: 'U', label: '两端电压', value: voltage, unit: 'V' },
        { key: 'I', label: '通过电流', value: current, unit: 'A' },
        { key: 'P', label: '电功率', value: power, unit: 'W' },
      ],
      faults: shorted ? [{ code: 'load-shorted', severity: 'info', message: '电阻箱被外部导线短接。', componentId: comp.id }] : [],
      probe: { voltage, current },
    };
  },
});
