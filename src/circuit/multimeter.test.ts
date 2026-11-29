import { describe, expect, it } from 'vitest';
import type { MultimeterState } from './components/multimeter';
import { CircuitBuilder } from './factory';
import { simulate } from './simulate';

const stateOf = (result: ReturnType<typeof simulate>, id: string) => result.components[id].state as MultimeterState;

describe('multimeter', () => {
  it.each([false, true])('defaults to a signed, high-impedance voltage reading (reversed: %s)', (reversed) => {
    const builder = new CircuitBuilder();
    const supply = builder.add('powerSupply', { voltage: 10 });
    const top = builder.add('resistor', { resistance: 10000 });
    const bottom = builder.add('resistor', { resistance: 10000 });
    const meter = builder.add('multimeter');
    builder.wire(supply, 'pos', top, 'a');
    builder.wire(top, 'b', bottom, 'a');
    builder.wire(bottom, 'b', supply, 'neg');
    builder.wire(bottom, 'a', meter, reversed ? 'com' : 'pos');
    builder.wire(bottom, 'b', meter, reversed ? 'pos' : 'com');

    const result = simulate(builder.doc);
    const state = stateOf(result, meter);
    expect(state).toMatchObject({ mode: 'voltage', unit: 'V' });
    expect(state.value).toBeCloseTo((reversed ? -1 : 1) * 10 / 2.001, 6);
    expect(state.displayValue).toBeUndefined();
    expect(result.components[meter].readings).toEqual([{ key: 'value', label: '直流电压', value: state.value, unit: 'V' }]);
  });

  it.each([false, true])('reads signed series current with low burden (reversed: %s)', (reversed) => {
    const builder = new CircuitBuilder();
    const supply = builder.add('powerSupply', { voltage: 5 });
    const load = builder.add('resistor', { resistance: 10 });
    const meter = builder.add('multimeter', { mode: 'current' });
    builder.wire(supply, 'pos', load, 'a');
    builder.wire(load, 'b', meter, reversed ? 'com' : 'pos');
    const returnWire = builder.wire(meter, reversed ? 'pos' : 'com', supply, 'neg');

    const result = simulate(builder.doc);
    const state = stateOf(result, meter);
    const expected = 5 / (10 + 0.01 + 0.0004);
    expect(state).toMatchObject({ mode: 'current', unit: 'A' });
    expect(state.value).toBeCloseTo((reversed ? -1 : 1) * expected, 7);
    expect(result.wireCurrents[returnWire]).toBeCloseTo(expected, 7);
  });

  it('finds series/parallel equivalent resistance without injecting current into the real circuit', () => {
    const builder = new CircuitBuilder();
    const series = builder.add('resistor', { resistance: 4 });
    const first = builder.add('resistor', { resistance: 6 });
    const second = builder.add('resistor', { resistance: 3 });
    const meter = builder.add('multimeter', { mode: 'resistance' });
    const otherMeter = builder.add('multimeter', { mode: 'continuity' });
    builder.wire(meter, 'pos', series, 'a');
    builder.wire(series, 'b', first, 'a');
    builder.wire(series, 'b', second, 'a');
    builder.wire(first, 'b', meter, 'com');
    builder.wire(second, 'b', meter, 'com');
    builder.wire(otherMeter, 'pos', series, 'a');
    builder.wire(otherMeter, 'com', first, 'b');

    const result = simulate(builder.doc);
    expect(stateOf(result, meter)).toMatchObject({ mode: 'resistance', unit: 'Ω' });
    expect(stateOf(result, meter).value).toBeCloseTo(6, 8);
    expect(stateOf(result, meter).displayValue).toBeUndefined();
    expect(stateOf(result, otherMeter).value).toBeCloseTo(6, 8);
    expect(stateOf(result, otherMeter).displayValue).toBe('导通');
    expect(Object.values(result.wireCurrents)).toEqual(builder.doc.wires.map(() => 0));
    expect(result.stats.elements).toBe(builder.doc.wires.length + 3);
  });

  it.each([
    ['resistance', 'OL', undefined],
    ['continuity', '断路', '导通'],
  ])('distinguishes an open circuit from a closed ideal path in %s mode', (mode, openDisplay, closedDisplay) => {
    const builder = new CircuitBuilder();
    const meter = builder.add('multimeter', { mode });
    const contact = builder.add('switch');
    builder.wire(meter, 'pos', contact, 'a');
    builder.wire(meter, 'com', contact, 'b');

    expect(stateOf(simulate(builder.doc), meter)).toMatchObject({ value: null, displayValue: openDisplay });
    builder.doc.components.find(({ id }) => id === contact)!.params.closed = true;
    const closed = stateOf(simulate(builder.doc), meter);
    expect(closed.value).toBe(0);
    expect(closed.displayValue).toBe(closedDisplay);
  });

  it('reports no continuity above 50 Ω despite a finite resistance', () => {
    const builder = new CircuitBuilder();
    const meter = builder.add('multimeter', { mode: 'continuity' });
    const load = builder.add('resistor', { resistance: 100 });
    builder.wire(meter, 'pos', load, 'a');
    builder.wire(meter, 'com', load, 'b');

    expect(stateOf(simulate(builder.doc), meter)).toMatchObject({ value: 100, displayValue: '断路' });
  });

  it.each(['resistance', 'continuity'])('warns without loading a live circuit in %s mode', (mode) => {
    const builder = new CircuitBuilder();
    const supply = builder.add('powerSupply', { voltage: 6 });
    const load = builder.add('resistor', { resistance: 100 });
    builder.wire(supply, 'pos', load, 'a');
    builder.wire(load, 'b', supply, 'neg');
    const baseline = simulate(builder.doc);

    const meter = builder.add('multimeter', { mode });
    builder.wire(meter, 'pos', load, 'a');
    const commonWire = builder.wire(meter, 'com', load, 'b');
    const loaded = simulate(builder.doc);
    expect(stateOf(loaded, meter)).toMatchObject({ value: null, displayValue: '带电' });
    expect(loaded.faults).toContainEqual(expect.objectContaining({ code: 'multimeter-live', severity: 'warning', componentId: meter }));
    expect(loaded.components[load].probe?.current).toBeCloseTo(baseline.components[load].probe!.current, 9);
    expect(loaded.wireCurrents[commonWire]).toBe(0);

    builder.doc.wires.find(({ id }) => id === commonWire)!.to.terminalId = 'a';
    expect(stateOf(simulate(builder.doc), meter)).toMatchObject({ value: null, displayValue: '带电' });

    builder.doc.wires.find(({ id }) => id === commonWire)!.to.terminalId = 'b';
    builder.doc.components.find(({ id }) => id === supply)!.params.on = false;
    const unpowered = simulate(builder.doc);
    expect(stateOf(unpowered, meter).value).toBeCloseTo(100, 8);
    expect(unpowered.faults).toEqual([]);
  });

  it('can measure the isolated relay contacts while the coil is powered', () => {
    const builder = new CircuitBuilder();
    const supply = builder.add('powerSupply', { voltage: 5 });
    const contact = builder.add('relay');
    const meter = builder.add('multimeter', { mode: 'resistance' });
    builder.wire(supply, 'pos', contact, 'coilA');
    builder.wire(supply, 'neg', contact, 'coilB');
    builder.wire(meter, 'pos', contact, 'com');
    builder.wire(meter, 'com', contact, 'no');

    const result = simulate(builder.doc);
    expect(stateOf(result, meter).value).toBe(0);
    expect(result.faults).toEqual([]);
  });
});
