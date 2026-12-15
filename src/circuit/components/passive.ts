import { bool, defineComponent, num, R_IDEAL, type Fault, type Reading } from '../definition';

/* ---------------- Switch ---------------- */

export interface SwitchState {
  closed: boolean;
  current: number;
  /** Voltage across the open contacts. */
  voltage: number;
}

export const knifeSwitch = defineComponent<SwitchState>({
  type: 'switch',
  name: '开关',
  symbolName: '开关',
  aliases: ['刀闸', '闸刀开关', '单刀开关', '单刀单掷开关', 'SPST'],
  category: 'control',
  description: '单刀开关。在画布上点击闸刀即可闭合 / 断开。',
  size: { w: 120, h: 80 },
  labelPrefix: 'S',
  terminals: [
    { id: 'a', label: '', x: -60, y: 0 },
    { id: 'b', label: '', x: 60, y: 0 },
  ],
  defaultParams: { closed: false },
  paramSchema: [{ key: 'closed', label: '状态', kind: 'boolean', onLabel: '闭合', offLabel: '断开' }],
  stamp(comp, ctx) {
    if (bool(comp, 'closed')) ctx.resistor('contact', ctx.node('a'), ctx.node('b'), R_IDEAL, { ideal: true });
  },
  analyze(comp, ctx) {
    const closed = bool(comp, 'closed');
    const current = closed ? ctx.current('contact') : 0;
    // A closed contact is an ideal conductor: its µV drop is a modelling artefact, report 0.
    const voltage = closed ? 0 : ctx.voltage('a', 'b');
    return {
      state: { closed, current, voltage },
      readings: [
        { key: 'I', label: '通过电流', value: current, unit: 'A' },
        { key: 'U', label: '两端电压', value: voltage, unit: 'V' },
      ],
      faults: [],
      probe: { voltage, current },
    };
  },
});

/* ---------------- Fixed resistor ---------------- */

export interface TwoTerminalState {
  current: number;
  voltage: number;
  power: number;
  shorted: boolean;
}

export const resistor = defineComponent<TwoTerminalState>({
  type: 'resistor',
  name: '定值电阻',
  symbolName: '电阻',
  aliases: ['固定电阻', '定值电阻器'],
  category: 'load',
  description: '阻值固定的电阻器，阻值可自定义。',
  size: { w: 120, h: 40 },
  labelPrefix: 'R',
  terminals: [
    { id: 'a', label: '', x: -60, y: 0 },
    { id: 'b', label: '', x: 60, y: 0 },
  ],
  defaultParams: { resistance: 10 },
  paramSchema: [
    { key: 'resistance', label: '阻值', kind: 'number', unit: 'Ω', min: 0.1, max: 10000, step: 0.1, precision: 1 },
  ],
  stamp(comp, ctx) {
    ctx.resistor('r', ctx.node('a'), ctx.node('b'), Math.max(num(comp, 'resistance', 10), 1e-3));
  },
  analyze(comp, ctx) {
    const current = ctx.current('r');
    const voltage = ctx.voltage('a', 'b');
    const shorted = ctx.shorted('a', 'b');
    const faults: Fault[] = [];
    if (shorted && ctx.wireCount('a') > 0) {
      faults.push({ code: 'load-shorted', severity: 'info', message: '定值电阻被短路，没有电流通过。', componentId: comp.id });
    }
    return {
      state: { current, voltage, power: voltage * current, shorted },
      readings: [
        { key: 'U', label: '两端电压', value: voltage, unit: 'V' },
        { key: 'I', label: '通过电流', value: current, unit: 'A' },
        { key: 'P', label: '电功率', value: voltage * current, unit: 'W' },
      ],
      faults,
      probe: { voltage, current },
    };
  },
});

/* ---------------- Sliding rheostat (4 terminals) ---------------- */

export interface RheostatState {
  /** Slider position 0 (at A / C end) … 1 (at B / D end). */
  position: number;
  rAP: number;
  rPB: number;
  /** Resistance effectively in the circuit, judged from the wired terminals. */
  effective: number | null;
  mode: 'none' | 'A' | 'B' | 'fixed' | 'wire' | 'divider';
  maxSectionCurrent: number;
  overCurrent: boolean;
  /** Coil currents for current-direction display. */
  iAP: number;
  iPB: number;
}

export const RHEOSTAT_TRACK = 160; // px length of the coil the slider can travel

export const rheostat = defineComponent<RheostatState>({
  type: 'rheostat',
  name: '滑动变阻器',
  symbolName: '滑动变阻器',
  aliases: ['可变电阻', '滑动电阻器'],
  category: 'control',
  description: '四接线柱滑动变阻器：A、B 为线圈两端，C、D 为金属杆两端。接法“一上一下”。在画布上可直接拖动滑片。',
  size: { w: 240, h: 120 },
  labelPrefix: 'RP',
  terminals: [
    { id: 'A', label: 'A', x: -100, y: 40 },
    { id: 'B', label: 'B', x: 100, y: 40 },
    { id: 'C', label: 'C', x: -100, y: -40 },
    { id: 'D', label: 'D', x: 100, y: -40 },
  ],
  defaultParams: { maxResistance: 20, ratedCurrent: 2, position: 1 },
  paramSchema: [
    { key: 'maxResistance', label: '最大阻值', kind: 'number', unit: 'Ω', min: 1, max: 1000, step: 1 },
    { key: 'ratedCurrent', label: '额定电流', kind: 'number', unit: 'A', min: 0.1, max: 5, step: 0.1 },
    {
      key: 'position',
      label: '滑片位置',
      kind: 'number',
      min: 0,
      max: 1,
      step: 0.01,
      slider: true,
      precision: 2,
      hint: '0 = 靠近 A 端，1 = 靠近 B 端',
    },
  ],
  stamp(comp, ctx) {
    const R = Math.max(num(comp, 'maxResistance', 20), 1e-3);
    const x = Math.min(1, Math.max(0, num(comp, 'position', 1)));
    const p = ctx.internalNode('slider');
    const rAP = x * R;
    const rPB = (1 - x) * R;
    ctx.resistor('AP', ctx.node('A'), p, Math.max(rAP, R_IDEAL), { ideal: rAP < 0.01 });
    ctx.resistor('PB', p, ctx.node('B'), Math.max(rPB, R_IDEAL), { ideal: rPB < 0.01 });
    // C and D sit on the metal bar, which touches the coil through the slider.
    ctx.resistor('CP', ctx.node('C'), p, R_IDEAL, { ideal: true });
    ctx.resistor('DP', ctx.node('D'), p, R_IDEAL, { ideal: true });
  },
  analyze(comp, ctx) {
    const R = num(comp, 'maxResistance', 20);
    const rated = num(comp, 'ratedCurrent', 2);
    const x = Math.min(1, Math.max(0, num(comp, 'position', 1)));
    const rAP = x * R;
    const rPB = (1 - x) * R;
    const iAP = ctx.current('AP');
    const iPB = ctx.current('PB');
    const w = (t: string) => ctx.wireCount(t) > 0;
    const lowA = w('A');
    const lowB = w('B');
    const up = w('C') || w('D');

    let mode: RheostatState['mode'] = 'none';
    let effective: number | null = null;
    if (lowA && lowB && up) mode = 'divider';
    else if (lowA && lowB) {
      mode = 'fixed';
      effective = R;
    } else if (lowA && up) {
      mode = 'A';
      effective = rAP;
    } else if (lowB && up) {
      mode = 'B';
      effective = rPB;
    } else if (w('C') && w('D')) {
      mode = 'wire';
      effective = 0;
    }

    const maxSectionCurrent = Math.max(Math.abs(iAP), Math.abs(iPB));
    const overCurrent = maxSectionCurrent > rated;
    const faults: Fault[] = [];
    if (overCurrent) {
      faults.push({
        code: 'rheostat-overcurrent',
        severity: 'danger',
        message: `通过滑动变阻器的电流 ${maxSectionCurrent.toFixed(2)} A 超过额定电流 ${rated} A，线圈会过热损坏。`,
        componentId: comp.id,
      });
    }
    if (mode === 'fixed') {
      faults.push({
        code: 'rheostat-fixed',
        severity: 'info',
        message: '滑动变阻器接了 A、B 两个下接线柱，相当于一个最大阻值的定值电阻，移动滑片不起作用。',
        componentId: comp.id,
      });
    } else if (mode === 'wire') {
      faults.push({
        code: 'rheostat-wire',
        severity: 'warning',
        message: '滑动变阻器只接了 C、D 两个上接线柱，接入电阻为 0，相当于一根导线。',
        componentId: comp.id,
      });
    }

    // Voltage across / current through the part of the rheostat that is in the circuit.
    const upper = w('C') ? 'C' : 'D';
    let probe: { voltage: number; current: number } | undefined;
    if (mode === 'A') probe = { voltage: ctx.voltage('A', upper), current: iAP };
    else if (mode === 'B') probe = { voltage: ctx.voltage(upper, 'B'), current: iPB };
    else if (mode === 'fixed') probe = { voltage: ctx.voltage('A', 'B'), current: iAP };
    else if (mode === 'wire') probe = { voltage: 0, current: ctx.current('CP') };

    const readings: Reading[] = [];
    if (probe) {
      readings.push(
        { key: 'U', label: '接入部分电压', value: probe.voltage, unit: 'V' },
        { key: 'I', label: '接入部分电流', value: probe.current, unit: 'A' },
      );
    }
    if (effective !== null) readings.push({ key: 'Reff', label: '接入电阻', value: effective, unit: 'Ω' });
    readings.push(
      { key: 'RAP', label: 'A–滑片电阻', value: rAP, unit: 'Ω' },
      { key: 'RPB', label: '滑片–B 电阻', value: rPB, unit: 'Ω' },
      { key: 'I', label: '线圈最大电流', value: maxSectionCurrent, unit: 'A' },
    );
    return {
      state: { position: x, rAP, rPB, effective, mode, maxSectionCurrent, overCurrent, iAP, iPB },
      readings,
      faults,
      probe,
    };
  },
});
