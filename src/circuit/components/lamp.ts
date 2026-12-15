import { bool, defineComponent, num, type Fault } from '../definition';
import type { NonlinearModel } from '../../engine/netlist';

export interface LampState {
  voltage: number;
  current: number;
  power: number;
  /** Actual power / rated power. */
  brightness: number;
  resistance: number;
  shorted: boolean;
  broken: boolean;
}

/** Cold filament resistance as a fraction of the hot (rated) resistance. */
const COLD_RATIO = 1 / 8;

/**
 * Tungsten filament: R(U) = Rc + (Rr − Rc)·√(|U|/Ur).
 * At the rated voltage the lamp dissipates exactly the rated power.
 */
export function filamentModel(ratedV: number, ratedP: number): NonlinearModel & { resistance(v: number): number } {
  const Rr = (ratedV * ratedV) / ratedP;
  const Rc = Rr * COLD_RATIO;
  const resistance = (v: number) => Rc + (Rr - Rc) * Math.sqrt(Math.abs(v) / ratedV);
  return {
    resistance,
    current: (v) => v / resistance(v),
    conductance: (v) => {
      const R = resistance(v);
      const vdR = (Rr - Rc) * 0.5 * Math.sqrt(Math.abs(v) / ratedV);
      return (R - vdR) / (R * R);
    },
  };
}

export const BURN_RATIO = 2; // filament burns out above 2× rated power
export const VISIBLE_RATIO = 0.03; // below this the filament does not visibly glow

export const lamp = defineComponent<LampState>({
  type: 'lamp',
  name: '小灯泡',
  symbolName: '灯泡',
  aliases: ['白炽灯', '灯丝灯泡'],
  category: 'load',
  description: '小灯泡及灯座。亮度由实际功率决定，实际功率远超额定功率时灯丝会烧断。',
  size: { w: 80, h: 120 },
  labelPrefix: 'L',
  latch: { message: '实际功率过大，灯丝已烧断。', restoreLabel: '更换新灯泡' },
  terminals: [
    { id: 'a', label: '', x: -40, y: 40 },
    { id: 'b', label: '', x: 40, y: 40 },
  ],
  defaultParams: { ratedVoltage: 2.5, ratedPower: 0.75, temperatureDependent: false },
  paramSchema: [
    { key: 'ratedVoltage', label: '额定电压', kind: 'number', unit: 'V', min: 0.5, max: 12, step: 0.1, precision: 1 },
    { key: 'ratedPower', label: '额定功率', kind: 'number', unit: 'W', min: 0.05, max: 10, step: 0.05, precision: 2 },
    {
      key: 'temperatureDependent',
      label: '灯丝电阻',
      kind: 'boolean',
      onLabel: '随温度变化',
      offLabel: '不随温度变化',
      hint: '真实灯丝温度越高电阻越大；初中计算题通常不考虑温度影响',
    },
  ],
  stamp(comp, ctx) {
    if (comp.damaged) return; // burnt filament → open circuit
    const Ur = num(comp, 'ratedVoltage', 2.5);
    const Pr = num(comp, 'ratedPower', 0.75);
    const a = ctx.node('a');
    const b = ctx.node('b');
    if (bool(comp, 'temperatureDependent')) ctx.nonlinear('filament', a, b, filamentModel(Ur, Pr));
    else ctx.resistor('filament', a, b, (Ur * Ur) / Pr);
  },
  analyze(comp, ctx) {
    const Ur = num(comp, 'ratedVoltage', 2.5);
    const Pr = num(comp, 'ratedPower', 0.75);
    const broken = !!comp.damaged;
    const voltage = ctx.voltage('a', 'b');
    const current = broken ? 0 : ctx.current('filament');
    const power = voltage * current;
    const brightness = power / Pr;
    const resistance = broken
      ? Infinity
      : Math.abs(current) > 1e-9
        ? voltage / current
        : bool(comp, 'temperatureDependent')
          ? filamentModel(Ur, Pr).resistance(0)
          : (Ur * Ur) / Pr;
    const shorted = !broken && ctx.shorted('a', 'b') && ctx.wireCount('a') > 0;
    const faults: Fault[] = [];
    let damage = false;
    if (broken) {
      faults.push({ code: 'lamp-broken', severity: 'danger', message: '小灯泡灯丝已烧断（断路）。可在属性面板中更换灯泡。', componentId: comp.id });
    } else if (brightness > BURN_RATIO) {
      damage = true;
    } else if (brightness > 1.2) {
      faults.push({
        code: 'lamp-overpower',
        severity: 'warning',
        message: `小灯泡实际功率 ${power.toFixed(2)} W 明显超过额定功率 ${Pr} W，灯泡过亮，容易烧坏。`,
        componentId: comp.id,
      });
    }
    if (shorted) {
      faults.push({ code: 'load-shorted', severity: 'info', message: '小灯泡被短路，不发光。', componentId: comp.id });
    }
    return {
      state: { voltage, current, power, brightness, resistance, shorted, broken },
      readings: [
        { key: 'U', label: '实际电压', value: voltage, unit: 'V' },
        { key: 'I', label: '实际电流', value: current, unit: 'A' },
        { key: 'P', label: '实际功率', value: power, unit: 'W' },
        { key: 'R', label: '灯丝电阻', value: resistance, unit: 'Ω' },
      ],
      faults,
      damage,
      probe: { voltage, current },
    };
  },
});
