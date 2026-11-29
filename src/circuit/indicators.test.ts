import { describe, expect, it } from 'vitest';
import { CircuitBuilder } from './factory';
import { parseDoc } from './serialize';
import { simulate } from './simulate';
import type { BuzzerState, LEDState } from './components/indicators';
import type { ParamRecord } from './types';

function branch(type: 'led' | 'buzzer', voltage: number, options: {
  reversed?: boolean;
  resistance?: number;
  closed?: boolean;
  params?: ParamRecord;
} = {}) {
  const builder = new CircuitBuilder();
  const source = builder.add('powerSupply', { voltage });
  const control = builder.add('switch', { closed: options.closed ?? true });
  const indicator = builder.add(type, options.params);
  const [positive, negative] = type === 'led' ? ['anode', 'cathode'] : ['p', 'n'];
  const forward = options.reversed ? negative : positive;
  const back = options.reversed ? positive : negative;
  builder.wire(source, 'pos', control, 'a');
  if (options.resistance !== undefined) {
    const resistor = builder.add('resistor', { resistance: options.resistance });
    builder.wire(control, 'b', resistor, 'a');
    builder.wire(resistor, 'b', indicator, forward);
  } else {
    builder.wire(control, 'b', indicator, forward);
  }
  builder.wire(indicator, back, source, 'neg');
  return { doc: builder.doc, indicator };
}

function readState<State>(fixture: ReturnType<typeof branch>) {
  const result = simulate(fixture.doc);
  expect(result.status).toBe('ok');
  const analysis = result.components[fixture.indicator];
  return { state: analysis.state as State, analysis, result };
}

describe('LED DC behavior', () => {
  it('lights reliably with a series limiter and maps higher current to higher brightness', () => {
    const strong = readState<LEDState>(branch('led', 4.5, { resistance: 150 }));
    const weak = readState<LEDState>(branch('led', 4.5, { resistance: 470 }));
    expect(strong.state).toMatchObject({ lit: true, reverseBiased: false, overCurrent: false });
    expect(weak.state.lit).toBe(true);
    expect(strong.state.voltage).toBeCloseTo(1.97, 2);
    expect(strong.state.current).toBeCloseTo(0.016875, 5);
    expect(strong.state.brightness).toBeCloseTo(strong.state.current / 0.02);
    expect(weak.state.brightness).toBeLessThan(strong.state.brightness);
    for (const wireCurrent of Object.values(strong.result.wireCurrents)) {
      expect(wireCurrent).toBeCloseTo(strong.state.current, 8);
    }
    expect(strong.analysis.probe).toEqual({ voltage: strong.state.voltage, current: strong.state.current });
  });

  it('does not light in reverse, below its knee, or through an open switch', () => {
    const reverse = readState<LEDState>(branch('led', 15, { reversed: true, resistance: 150 }));
    expect(reverse.state).toMatchObject({ lit: false, brightness: 0, reverseBiased: true });
    expect(reverse.state.current).toBeLessThan(0);
    expect(Math.abs(reverse.state.current)).toBeLessThan(0.2e-6);
    const belowKnee = readState<LEDState>(branch('led', 1.5, { resistance: 100 }));
    expect(belowKnee.state).toMatchObject({ lit: false, brightness: 0, reverseBiased: false });
    const open = readState<LEDState>(branch('led', 6, { resistance: 100, closed: false }));
    expect(open.state.lit).toBe(false);
    expect(open.state.current).toBeCloseTo(0, 12);
  });

  it('warns when directly driven above rated current and caps the visual brightness', () => {
    const over = readState<LEDState>(branch('led', 4.5));
    expect(over.state).toMatchObject({ lit: true, brightness: 1, overCurrent: true });
    expect(over.analysis.faults).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'led-overcurrent' })]));
  });

  it('honors custom forward drop and current', () => {
    const atRating = readState<LEDState>(branch('led', 3, { params: { forwardVoltage: 3, ratedCurrent: 0.01 } }));
    expect(atRating.state.current).toBeCloseTo(0.01, 6);
    expect(atRating.state).toMatchObject({ lit: true, overCurrent: false });
  });
});

describe('active buzzer DC behavior', () => {
  it.each([3, 5, 6])('sounds in the default operating range (%i V supply)', (voltage) => {
    const { state, analysis } = readState<BuzzerState>(branch('buzzer', voltage));
    expect(state).toMatchObject({ sounding: true, reverseBiased: false, overVoltage: false });
    expect(state.voltage).toBeCloseTo(voltage, 4);
    expect(state.current).toBeCloseTo(0.03 * voltage / 5, 6);
    expect(analysis.probe).toEqual({ voltage: state.voltage, current: state.current });
  });

  it('uses actual terminal voltage rather than the supply setting', () => {
    const undervoltage = readState<BuzzerState>(branch('buzzer', 5, { resistance: 150 }));
    expect(undervoltage.state.voltage).toBeLessThan(3);
    expect(undervoltage.state.current).toBeGreaterThan(0);
    expect(undervoltage.state.sounding).toBe(false);
    const overvoltage = readState<BuzzerState>(branch('buzzer', 6.1));
    expect(overvoltage.state).toMatchObject({ sounding: false, overVoltage: true });
    expect(overvoltage.analysis.faults).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'buzzer-overvoltage' })]));
  });

  it('stays silent with reversed polarity or an open circuit', () => {
    const reverse = readState<BuzzerState>(branch('buzzer', 5, { reversed: true }));
    expect(reverse.state).toMatchObject({ sounding: false, reverseBiased: true });
    expect(reverse.state.current).toBeLessThan(0);
    expect(Math.abs(reverse.state.current)).toBeLessThan(0.1e-6);
    const open = readState<BuzzerState>(branch('buzzer', 5, { closed: false }));
    expect(open.state.sounding).toBe(false);
    expect(open.state.current).toBeCloseTo(0, 12);
  });

  it('follows a changed rating', () => {
    const custom = readState<BuzzerState>(branch('buzzer', 2, { params: { ratedVoltage: 2, ratedCurrent: 0.02 } }));
    expect(custom.state.sounding).toBe(true);
    expect(custom.state.current).toBeCloseTo(0.02, 6);
  });
});

it.each(['led', 'buzzer'] as const)('round-trips %s terminal IDs and bounds out-of-range imported parameters', (type) => {
  const fixture = branch(type, 5, {
    resistance: 220,
    params: { ratedCurrent: 0, [type === 'led' ? 'forwardVoltage' : 'ratedVoltage']: 1e300 },
  });
  const imported = parseDoc(JSON.parse(JSON.stringify(fixture.doc)));
  const { state } = readState<LEDState | BuzzerState>({ ...fixture, doc: imported });
  expect(imported.wires).toEqual(fixture.doc.wires);
  expect(Number.isFinite(state.current)).toBe(true);
  expect(Number.isFinite(state.voltage)).toBe(true);
  expect(Math.abs(state.current)).toBeLessThan(0.03);
});
