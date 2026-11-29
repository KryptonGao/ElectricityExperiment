import { describe, expect, it } from 'vitest';
import { bell, electromagnet, heater, motor, resistanceWire } from './components/labLoads';
import type { ComponentAnalysis, ComponentDefinition, Probe } from './definition';
import { CircuitBuilder } from './factory';
import { simulate } from './simulate';
import type { ParamRecord } from './types';

const loads: ComponentDefinition<Probe>[] = [motor, heater, electromagnet, bell, resistanceWire];

interface BranchOptions {
  closed?: boolean;
  reversed?: boolean;
  seriesResistance?: number;
  params?: ParamRecord;
}

function readLoad<State extends Probe>(load: ComponentDefinition<State>, voltage: number, options: BranchOptions = {}) {
  const builder = new CircuitBuilder();
  const source = builder.add('powerSupply', { voltage });
  const control = builder.add('switch', { closed: options.closed ?? true });
  const component = builder.add(load.type, options.params);
  const [input, output] = options.reversed ? ['b', 'a'] : ['a', 'b'];
  builder.wire(source, 'pos', control, 'a');
  if (options.seriesResistance !== undefined) {
    const resistor = builder.add('resistor', { resistance: options.seriesResistance });
    builder.wire(control, 'b', resistor, 'a');
    builder.wire(resistor, 'b', component, input);
  } else {
    builder.wire(control, 'b', component, input);
  }
  builder.wire(component, output, source, 'neg');
  const result = simulate(builder.doc);
  expect(result.status).toBe('ok');
  const analysis = result.components[component] as ComponentAnalysis<State>;
  const { state, readings } = analysis;
  expect(analysis.probe).toEqual({ voltage: state.voltage, current: state.current });
  const reading = (key: string) => readings.find((entry) => entry.key === key);
  return { state, reading, readings, wireCurrents: Object.values(result.wireCurrents) };
}

describe('lab load definitions', () => {
  it.each([
    { load: motor, name: '直流电动机', width: 120, prefix: 'M', category: 'load' },
    { load: heater, name: '电热丝', width: 120, prefix: 'EH', category: 'load' },
    { load: electromagnet, name: '电磁铁', width: 160, prefix: 'EM', category: 'load' },
    { load: bell, name: '电铃', width: 120, prefix: 'BL', category: 'load' },
    { load: resistanceWire, name: '实验电阻丝', width: 160, prefix: 'RW', category: 'resistance' },
  ])('defines the name, footprint, category and label for $load.type', ({ load, name, width, prefix, category }) => {
    expect(load.name).toBe(name);
    expect(load.size).toEqual({ w: width, h: 80 });
    expect(load.category).toBe(category);
    expect(load.labelPrefix).toBe(prefix);
    expect(load.terminals).toMatchObject([
      { id: 'a', x: -width / 2, y: 0 },
      { id: 'b', x: width / 2, y: 0 },
    ]);
  });

  it.each(loads.map((load) => ({ load })))('passes no current through an open branch ($load.type)', ({ load }) => {
    const { state, reading } = readLoad(load, 3, { closed: false });
    expect(state.current).toBeCloseTo(0, 12);
    expect(state.voltage).toBeCloseTo(0, 12);
    expect(reading('I')?.value).toBe(state.current);
    expect(reading('U')?.value).toBe(state.voltage);
  });
});

describe('motor', () => {
  it('reaches 0.3 A and 3000 r/min at its default rated operating point', () => {
    expect(motor.defaultParams).toEqual({ ratedVoltage: 3, ratedCurrent: 0.3, load: 50 });
    const { state, reading } = readLoad(motor, 3);
    expect(state.voltage).toBeCloseTo(3, 3);
    expect(state.current).toBeCloseTo(0.3, 4);
    expect(state.rpm).toBeCloseTo(3000, 0);
    expect(state.direction).toBe(1);
    expect(reading('rpm')).toMatchObject({ value: state.rpm, unit: 'r/min' });
    expect(reading('direction')).toMatchObject({ value: 1, unit: '', displayValue: '正转' });
  });

  it('draws more current and runs slower as load increases', () => {
    const light = readLoad(motor, 3, { params: { load: 0 } }).state;
    const medium = readLoad(motor, 3).state;
    const heavy = readLoad(motor, 3, { params: { load: 100 } }).state;
    expect(light.current).toBeLessThan(medium.current);
    expect(medium.current).toBeLessThan(heavy.current);
    expect(light.rpm).toBeGreaterThan(medium.rpm);
    expect(medium.rpm).toBeGreaterThan(heavy.rpm);
    expect(heavy.rpm).toBeGreaterThan(0);
  });

  it('reverses without changing speed magnitude and stops when the circuit opens', () => {
    const forward = readLoad(motor, 3).state;
    const reverse = readLoad(motor, 3, { reversed: true });
    expect(reverse.state.direction).toBe(-1);
    expect(reverse.state.current).toBeCloseTo(-forward.current, 10);
    expect(reverse.state.rpm).toBeCloseTo(forward.rpm, 8);
    expect(reverse.reading('direction')).toMatchObject({ value: -1, displayValue: '反转' });
    const stopped = readLoad(motor, 3, { closed: false });
    expect(stopped.state).toMatchObject({ rpm: 0, direction: 0 });
    expect(stopped.reading('direction')).toMatchObject({ value: 0, displayValue: '停止' });
  });

  it('honors a changed rating and slows with a series resistor', () => {
    const params = { ratedVoltage: 6, ratedCurrent: 0.2 };
    const direct = readLoad(motor, 6, { params }).state;
    const limited = readLoad(motor, 6, { params, seriesResistance: 30 });
    expect(direct.current).toBeCloseTo(0.2, 4);
    expect(direct.rpm).toBeCloseTo(3000, 0);
    expect(limited.state.voltage).toBeCloseTo(3, 3);
    expect(limited.state.current).toBeCloseTo(0.1, 4);
    expect(limited.state.rpm).toBeCloseTo(1500, 0);
    for (const current of limited.wireCurrents) expect(current).toBeCloseTo(limited.state.current, 8);
  });
});

describe('heater', () => {
  it('reports instantaneous I²R in either direction but never accumulated heat', () => {
    expect(heater.defaultParams.resistance).toBe(10);
    const forward = readLoad(heater, 3);
    const reverse = readLoad(heater, 3, { reversed: true });
    expect(forward.state.power).toBeCloseTo(0.9, 3);
    expect(reverse.state.current).toBeLessThan(0);
    expect(reverse.state.power).toBeCloseTo(forward.state.power, 10);
    expect(reverse.state.power).toBeCloseTo(reverse.state.current ** 2 * 10, 12);
    expect(reverse.reading('P')).toMatchObject({ value: reverse.state.power, unit: 'W' });
    expect(reverse.reading('Q')).toBeUndefined();
    expect(reverse.state).not.toHaveProperty('Q');
    expect(readLoad(heater, 3, { closed: false }).state.power).toBeCloseTo(0, 12);
  });

  it('uses actual branch current and the chosen heater resistance', () => {
    const { state } = readLoad(heater, 6, { params: { resistance: 20 }, seriesResistance: 10 });
    expect(state.current).toBeCloseTo(0.2, 4);
    expect(state.voltage).toBeCloseTo(4, 3);
    expect(state.power).toBeCloseTo(0.8, 3);
    expect(state.power).toBeCloseTo(state.current ** 2 * 20, 12);
  });
});

describe('electromagnet', () => {
  it('compares turns, current and iron core independently', () => {
    expect(electromagnet.defaultParams).toEqual({ turns: 100, coilResistance: 10, ironCore: true });
    const air = readLoad(electromagnet, 3, { params: { ironCore: false } });
    const iron = readLoad(electromagnet, 3).state;
    const moreTurns = readLoad(electromagnet, 3, { params: { turns: 200, ironCore: false } }).state;
    const lessCurrent = readLoad(electromagnet, 3, { params: { coilResistance: 20, ironCore: false } }).state;
    expect(air.state.strength).toBeCloseTo(1, 3);
    expect(air.reading('NI')?.value).toBeCloseTo(30, 2);
    expect(air.reading('strength')?.value).toBe(air.state.strength);
    expect(iron.current).toBeCloseTo(air.state.current, 10);
    expect(iron.strength).toBeCloseTo(3 * air.state.strength, 10);
    expect(moreTurns.current).toBeCloseTo(air.state.current, 10);
    expect(moreTurns.strength).toBeCloseTo(2 * air.state.strength, 10);
    expect(lessCurrent.current).toBeCloseTo(0.15, 4);
    expect(lessCurrent.strength).toBeCloseTo(0.5, 3);
  });

  it('swaps poles on reversal and has no modeled field in an open circuit', () => {
    const forward = readLoad(electromagnet, 3);
    const reverse = readLoad(electromagnet, 3, { reversed: true });
    const open = readLoad(electromagnet, 3, { closed: false });
    expect(forward.state.direction).toBe(1);
    expect(forward.reading('polarity')).toMatchObject({ value: 1, displayValue: 'A：N，B：S' });
    expect(reverse.state.direction).toBe(-1);
    expect(reverse.state.strength).toBeCloseTo(forward.state.strength, 10);
    expect(reverse.reading('polarity')).toMatchObject({ value: -1, displayValue: 'A：S，B：N' });
    expect(open.state).toMatchObject({ strength: 0, direction: 0 });
    expect(open.reading('polarity')).toMatchObject({ value: 0, displayValue: '无磁极' });
  });
});

describe('bell', () => {
  it('rings at rated voltage in either direction and stops on opening', () => {
    expect(bell.defaultParams.ratedVoltage).toBe(3);
    const forward = readLoad(bell, 3);
    const reverse = readLoad(bell, 3, { reversed: true });
    const open = readLoad(bell, 3, { closed: false });
    expect(forward.state.current).toBeCloseTo(0.15, 4);
    expect(forward.state.ringing).toBe(true);
    expect(reverse.state.current).toBeCloseTo(-forward.state.current, 10);
    expect(reverse.state.ringing).toBe(true);
    expect(reverse.reading('ringing')).toMatchObject({ value: 1, displayValue: '鸣响' });
    expect(open.state.ringing).toBe(false);
    expect(open.reading('ringing')).toMatchObject({ value: 0, displayValue: '未鸣响' });
  });

  it('uses the 60% threshold at the terminals, not the supply setting', () => {
    const above = readLoad(bell, 1.81).state;
    const below = readLoad(bell, 1.79);
    expect(above.voltage).toBeGreaterThan(1.8);
    expect(above.ringing).toBe(true);
    expect(below.state.voltage).toBeLessThan(1.8);
    expect(below.state.current).toBeGreaterThan(0);
    expect(below.state.ringing).toBe(false);
    expect(below.reading('ringing')).toMatchObject({ value: 0, displayValue: '未鸣响' });
    const limited = readLoad(bell, 3, { seriesResistance: 20 }).state;
    expect(limited.voltage).toBeCloseTo(1.5, 3);
    expect(limited.ringing).toBe(false);
    const custom = readLoad(bell, 3, { params: { ratedVoltage: 6, coilResistance: 40 } }).state;
    expect(custom.current).toBeCloseTo(0.075, 4);
    expect(custom.ringing).toBe(false);
  });
});

describe('resistance wire', () => {
  it('scales R by L/A and uses different room-temperature resistivities', () => {
    expect(resistanceWire.defaultParams).toEqual({ material: 'nichrome', length: 1, area: 0.5 });
    const base = readLoad(resistanceWire, 0.03);
    const longer = readLoad(resistanceWire, 0.03, { params: { length: 2 } }).state;
    const thicker = readLoad(resistanceWire, 0.03, { params: { area: 1 } }).state;
    const copper = readLoad(resistanceWire, 0.03, { params: { material: 'copper' } }).state;
    expect(base.state.resistance).toBeCloseTo(2);
    expect(base.reading('R')).toMatchObject({ value: base.state.resistance, unit: 'Ω' });
    expect(base.reading('I')?.value).toBe(base.state.current);
    expect(longer.resistance).toBeCloseTo(4);
    expect(longer.current).toBeLessThan(base.state.current);
    expect(thicker.resistance).toBeCloseTo(1);
    expect(thicker.current).toBeGreaterThan(base.state.current);
    expect(copper.resistance).toBeCloseTo(0.0344, 6);
    expect(copper.current).toBeGreaterThan(base.state.current);
  });

  it('adds its resistance in series and preserves its resistance when disconnected or reversed', () => {
    const direct = readLoad(resistanceWire, 3).state;
    const series = readLoad(resistanceWire, 3, { seriesResistance: 8 }).state;
    const reverse = readLoad(resistanceWire, 3, { seriesResistance: 8, reversed: true }).state;
    const open = readLoad(resistanceWire, 3, { closed: false }).state;
    expect(series.current).toBeCloseTo(0.3, 4);
    expect(series.voltage).toBeCloseTo(0.6, 4);
    expect(reverse.current).toBeCloseTo(-series.current, 10);
    for (const state of [series, reverse, open]) expect(state.resistance).toBe(direct.resistance);
  });
});

describe('invalid and out-of-range parameters', () => {
  const cases: { load: ComponentDefinition<Probe>; params: ParamRecord }[] = [
    { load: motor, params: { ratedVoltage: 0, ratedCurrent: Infinity, load: 1e300 } },
    { load: heater, params: { resistance: -100 } },
    { load: electromagnet, params: { turns: 1e300, coilResistance: 0, ironCore: 'true' } },
    { load: bell, params: { ratedVoltage: NaN, coilResistance: -100 } },
    { load: resistanceWire, params: { material: '__proto__', length: 1e300, area: 0 } },
  ];

  it.each(cases)('keeps $load.type finite', ({ load, params }) => {
    const { state, readings } = readLoad(load, 3, { params, seriesResistance: 10 });
    expect(state.current).toBeGreaterThan(0);
    expect(state.current).toBeLessThan(0.3);
    for (const value of Object.values(state)) {
      if (typeof value === 'number') expect(Number.isFinite(value)).toBe(true);
    }
    for (const reading of readings) expect(Number.isFinite(reading.value)).toBe(true);
  });

  it('clamps motor load and falls back to default values for non-finite ratings', () => {
    const boundary = readLoad(motor, 3, { params: { load: 0 } }).state;
    const invalid = readLoad(motor, 3, { params: { load: -1e300, ratedVoltage: NaN, ratedCurrent: Infinity } }).state;
    expect(invalid).toEqual(boundary);
  });

  it('falls back to nichrome for unknown material and clamps zero area', () => {
    const invalid = readLoad(resistanceWire, 3, { params: { material: '__proto__', length: Infinity, area: 0 } }).state;
    expect(invalid.resistance).toBeCloseTo(100);
    expect(invalid.current).toBeCloseTo(invalid.voltage / invalid.resistance, 12);
  });
});
