import { describe, expect, it } from 'vitest';
import { CircuitBuilder } from './factory';
import { simulate } from './simulate';
import type { PowerMeterState } from './components/powerMeters';

function measuredBranch(type: string, reversed = false) {
  const builder = new CircuitBuilder();
  const source = builder.add('powerSupply', { voltage: 6 });
  const meter = builder.add(type);
  const load = builder.add('resistor', { resistance: 12 });
  const other = builder.add('resistor', { resistance: 24 });
  builder.wire(source, 'pos', meter, 'iPlus');
  builder.wire(meter, 'iMinus', load, 'a');
  builder.wire(load, 'b', source, 'neg');
  builder.wire(source, 'pos', other, 'a');
  builder.wire(other, 'b', source, 'neg');
  builder.wire(load, 'a', meter, reversed ? 'vMinus' : 'vPlus');
  builder.wire(load, 'b', meter, reversed ? 'vPlus' : 'vMinus');
  return { doc: builder.doc, source, meter, load };
}

describe.each(['wattmeter', 'energyMeter'])('%s 双通道测量', (type) => {
  it('新表未接线时表底为零', () => {
    const builder = new CircuitBuilder();
    const meter = builder.add(type);
    const analysis = simulate(builder.doc).components[meter];
    expect(analysis.faults).toEqual([]);
    expect(analysis.readings[0]).toMatchObject({ key: 'value', value: 0, unit: type === 'energyMeter' ? 'kWh' : 'W' });
  });

  it('测量指定并联支路的 UI，而非所有用电器的总功率', () => {
    const { doc, source, meter, load } = measuredBranch(type);
    const result = simulate(doc);
    const measured = result.components[meter].state as PowerMeterState;
    const loadProbe = result.components[load].probe!;
    expect(measured.power).toBeCloseTo(loadProbe.voltage * loadProbe.current, 8);
    expect(measured.power).toBeCloseTo(3, 3);
    expect(measured.current).toBeCloseTo(0.5, 4);
    expect(result.components[source].probe!.current).toBeCloseTo(0.75, 4);
  });

  it('反接一个测量通道时保留功率的方向，电压端断开时不虚报功率', () => {
    const { doc, meter } = measuredBranch(type, true);
    const reversed = simulate(doc).components[meter];
    expect((reversed.state as PowerMeterState).power).toBeCloseTo(-3, 3);
    expect(reversed.faults.map((fault) => fault.code)).toContain('power-meter-reversed');
    const partial = simulate({ ...doc, wires: doc.wires.slice(0, -1) }).components[meter];
    expect((partial.state as PowerMeterState).power).toBe(0);
    expect(partial.faults.map((fault) => fault.code)).toContain('power-meter-wiring');
  });
});
