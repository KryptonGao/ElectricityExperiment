import type { NonlinearModel } from '../../engine/netlist';
import { defineComponent, num, type Fault } from '../definition';
import type { ComponentInstance } from '../types';

interface IndicatorState {
  voltage: number;
  current: number;
  power: number;
  reverseBiased: boolean;
}

export interface LEDState extends IndicatorState {
  brightness: number;
  lit: boolean;
  overCurrent: boolean;
}

export interface BuzzerState extends IndicatorState {
  sounding: boolean;
  overVoltage: boolean;
}

const LEAKAGE_CONDUCTANCE = 1e-8;
const VOLTAGE_TOLERANCE = 1e-4;
const LED_KNEE_WIDTH = 0.2;

function boundedParam(comp: ComponentInstance, key: string, fallback: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, num(comp, key, fallback)));
}

function polarizedModel(knee: number, forwardConductance: number): NonlinearModel {
  return {
    current: (voltage) => LEAKAGE_CONDUCTANCE * voltage + forwardConductance * Math.max(0, voltage - knee),
    conductance: (voltage) => LEAKAGE_CONDUCTANCE + (voltage > knee ? forwardConductance : 0),
  };
}

function electricalReadings(voltage: number, current: number, power: number) {
  return [
    { key: 'U', label: '端电压', value: voltage, unit: 'V' },
    { key: 'I', label: '电流', value: current, unit: 'A' },
    { key: 'P', label: '功率', value: power, unit: 'W' },
  ];
}

const ledDefaults = { forwardVoltage: 2, ratedCurrent: 0.02 };
const ledVoltageRange = { min: 1.2, max: 4 };
const ledCurrentRange = { min: 0.005, max: 0.03 };

function ledCurrent(comp: ComponentInstance) {
  return boundedParam(comp, 'ratedCurrent', ledDefaults.ratedCurrent, ledCurrentRange.min, ledCurrentRange.max);
}

export const led = defineComponent<LEDState>({
  type: 'led',
  name: '发光二极管',
  symbolName: '发光二极管',
  aliases: ['LED', '发光管'],
  category: 'load',
  description: '发光二极管有正负极。正向串联限流电阻后可发光；反向只流过极小的漏电流。',
  size: { w: 80, h: 80 },
  labelPrefix: 'LED',
  terminals: [
    { id: 'anode', label: '+', x: -40, y: 20, polarity: 'positive' },
    { id: 'cathode', label: '−', x: 40, y: 20, polarity: 'negative' },
  ],
  defaultParams: ledDefaults,
  paramSchema: [
    { key: 'forwardVoltage', label: '额定正向压降', kind: 'number', unit: 'V', ...ledVoltageRange, step: 0.1, precision: 1, hint: '通过额定电流时的端电压' },
    { key: 'ratedCurrent', label: '额定电流', kind: 'number', unit: 'A', ...ledCurrentRange, step: 0.001, precision: 3, hint: '请串联限流电阻，不要直接跨接电源' },
  ],
  stamp(comp, ctx) {
    const forwardVoltage = boundedParam(comp, 'forwardVoltage', ledDefaults.forwardVoltage, ledVoltageRange.min, ledVoltageRange.max);
    const forwardConductance = (ledCurrent(comp) - forwardVoltage * LEAKAGE_CONDUCTANCE) / LED_KNEE_WIDTH;
    ctx.nonlinear('diode', ctx.node('anode'), ctx.node('cathode'), polarizedModel(forwardVoltage - LED_KNEE_WIDTH, forwardConductance));
  },
  analyze(comp, ctx) {
    const voltage = ctx.voltage('anode', 'cathode');
    const current = ctx.current('diode');
    const power = voltage * current;
    const ratedCurrent = ledCurrent(comp);
    const reverseBiased = voltage < -VOLTAGE_TOLERANCE;
    const lit = current >= ratedCurrent * 0.01;
    const brightness = lit ? Math.min(1, current / ratedCurrent) : 0;
    const overCurrent = current > ratedCurrent * 1.001;
    const faults: Fault[] = [];
    if (overCurrent) {
      faults.push({ code: 'led-overcurrent', severity: 'warning', message: '发光二极管电流超过额定值，请增大串联限流电阻。', componentId: comp.id });
    } else if (reverseBiased) {
      faults.push({ code: 'led-reversed', severity: 'info', message: '发光二极管反向偏置，不发光。', componentId: comp.id });
    }
    return {
      state: { voltage, current, power, brightness, lit, reverseBiased, overCurrent },
      readings: electricalReadings(voltage, current, power),
      faults,
      probe: { voltage, current },
    };
  },
});

const buzzerDefaults = { ratedVoltage: 5, ratedCurrent: 0.03 };
const buzzerVoltageRange = { min: 2, max: 12 };
const buzzerCurrentRange = { min: 0.005, max: 0.1 };

function buzzerVoltage(comp: ComponentInstance) {
  return boundedParam(comp, 'ratedVoltage', buzzerDefaults.ratedVoltage, buzzerVoltageRange.min, buzzerVoltageRange.max);
}

export const buzzer = defineComponent<BuzzerState>({
  type: 'buzzer',
  name: '蜂鸣器',
  symbolName: '蜂鸣器',
  aliases: ['电鸣器', 'buzzer'],
  category: 'load',
  description: '有源直流蜂鸣器，内置振荡电路，正向直流电压在工作范围内才鸣响（默认 3–6 V）。',
  size: { w: 80, h: 80 },
  labelPrefix: 'BZ',
  terminals: [
    { id: 'p', label: '+', x: -40, y: 20, polarity: 'positive' },
    { id: 'n', label: '−', x: 40, y: 20, polarity: 'negative' },
  ],
  defaultParams: buzzerDefaults,
  paramSchema: [
    { key: 'ratedVoltage', label: '额定电压', kind: 'number', unit: 'V', ...buzzerVoltageRange, step: 0.1, precision: 1, hint: '工作范围为额定电压的 60%–120%' },
    { key: 'ratedCurrent', label: '额定电流', kind: 'number', unit: 'A', ...buzzerCurrentRange, step: 0.001, precision: 3 },
  ],
  stamp(comp, ctx) {
    const voltage = buzzerVoltage(comp);
    const current = boundedParam(comp, 'ratedCurrent', buzzerDefaults.ratedCurrent, buzzerCurrentRange.min, buzzerCurrentRange.max);
    ctx.nonlinear('driver', ctx.node('p'), ctx.node('n'), polarizedModel(0, current / voltage - LEAKAGE_CONDUCTANCE));
  },
  analyze(comp, ctx) {
    const voltage = ctx.voltage('p', 'n');
    const current = ctx.current('driver');
    const power = voltage * current;
    const ratedVoltage = buzzerVoltage(comp);
    const reverseBiased = voltage < -VOLTAGE_TOLERANCE;
    const overVoltage = voltage > ratedVoltage * 1.2 + VOLTAGE_TOLERANCE;
    const sounding = current > 0 && voltage >= ratedVoltage * 0.6 - VOLTAGE_TOLERANCE && !overVoltage;
    const faults: Fault[] = [];
    if (overVoltage) {
      faults.push({ code: 'buzzer-overvoltage', severity: 'warning', message: '蜂鸣器端电压超过工作范围，请降低供电电压。', componentId: comp.id });
    } else if (reverseBiased) {
      faults.push({ code: 'buzzer-reversed', severity: 'info', message: '蜂鸣器极性接反，不鸣响。', componentId: comp.id });
    }
    return {
      state: { voltage, current, power, sounding, reverseBiased, overVoltage },
      readings: electricalReadings(voltage, current, power),
      faults,
      probe: { voltage, current },
    };
  },
});
