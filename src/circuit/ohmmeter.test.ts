import { describe, expect, it } from 'vitest';
import { setParam } from '../store/docOps';
import type { OhmmeterState } from './components/ohmmeter';
import { CircuitBuilder } from './factory';
import { parseDoc } from './serialize';
import { simulate, type SimulationResult } from './simulate';

function meterState(result: SimulationResult, id: string) {
  return result.components[id].state as OhmmeterState;
}

function attachLoad(builder: CircuitBuilder, resistance: number, range = 200) {
  const meter = builder.add('ohmmeter', { range });
  const load = builder.add('resistor', { resistance });
  const lead = builder.wire(meter, 'pos', load, 'a');
  builder.wire(load, 'b', meter, 'com');
  return { meter, load, lead };
}

describe('欧姆表', () => {
  it.each([200, 2000, 20000, 200000])('%d Ω 量程包含满量程，超过时不伪造读数', (range) => {
    const builder = new CircuitBuilder();
    const { meter, load } = attachLoad(builder, range, range);
    const result = simulate(builder.doc);
    expect(result.status).toBe('ok');
    expect(meterState(result, meter)).toMatchObject({ status: 'measuring', range, resistance: range });
    const overrange = simulate(setParam(builder.doc, load, 'resistance', range + 1)).components[meter];
    expect(overrange.state).toMatchObject({ status: 'overrange', resistance: null });
    expect(overrange.readings[0].displayValue).toBe('OL');
    expect(overrange.faults[0].code).toBe('ohmmeter-overrange');
  });

  it('不用外接电源也能在串并联支路中产生真实的测量电流；换档只改变测试电流', () => {
    const builder = new CircuitBuilder();
    const meter = builder.add('ohmmeter');
    const series = builder.add('resistor', { resistance: 50 });
    const left = builder.add('resistor', { resistance: 200 });
    const right = builder.add('resistor', { resistance: 200 });
    const lead = builder.wire(meter, 'pos', series, 'a');
    builder.wire(series, 'b', left, 'a');
    builder.wire(series, 'b', right, 'a');
    builder.wire(left, 'b', meter, 'com');
    builder.wire(right, 'b', meter, 'com');
    for (const range of [200, 2000, 20000, 200000]) {
      const result = simulate(setParam(builder.doc, meter, 'range', range));
      const { status, resistance, voltage, current } = meterState(result, meter);
      const expectedCurrent = 1.5 / (range + 150);
      expect(status).toBe('measuring');
      expect(resistance).toBeCloseTo(150, 3);
      expect(current).toBeCloseTo(expectedCurrent, 8);
      expect(voltage / current).toBeCloseTo(150, 3);
      expect(result.wireCurrents[lead]).toBeCloseTo(expectedCurrent, 8);
      expect(result.components[left].probe!.current).toBeCloseTo(expectedCurrent / 2, 8);
    }
  });

  it('开路有测试电压但无电流，短接有受限电流并显示 0 Ω', () => {
    const builder = new CircuitBuilder();
    const meter = builder.add('ohmmeter');
    const contact = builder.add('switch');
    builder.wire(meter, 'pos', contact, 'a');
    builder.wire(contact, 'b', meter, 'com');
    const open = simulate(builder.doc);
    expect(meterState(open, meter)).toMatchObject({ status: 'open', resistance: null, range: 200 });
    expect(meterState(open, meter).current).toBeCloseTo(0, 12);
    expect(meterState(open, meter).voltage).toBeCloseTo(1.5, 8);
    expect(open.components[meter].readings[0].displayValue).toBe('OL');
    const closed = simulate(setParam(builder.doc, contact, 'closed', true));
    expect(meterState(closed, meter)).toMatchObject({ status: 'measuring', resistance: 0 });
    expect(meterState(closed, meter).current).toBeCloseTo(0.0075, 7);
    expect(closed.faults).toEqual([]);
  });

  it('带电自动隔离，不加载外部电路；外部电源关闭后恢复测量', () => {
    const builder = new CircuitBuilder();
    const supply = builder.add('powerSupply', { voltage: 5 });
    const load = builder.add('resistor', { resistance: 100 });
    builder.wire(supply, 'pos', load, 'a');
    builder.wire(load, 'b', supply, 'neg');
    const before = simulate(builder.doc);
    const meter = builder.add('ohmmeter');
    const lead = builder.wire(meter, 'pos', load, 'a');
    builder.wire(meter, 'com', load, 'b');
    const live = simulate(builder.doc);
    expect(meterState(live, meter)).toMatchObject({ status: 'live', resistance: null, current: 0 });
    expect(live.components[meter].faults[0].code).toBe('ohmmeter-live');
    expect(live.wireCurrents[lead]).toBeCloseTo(0, 10);
    expect(live.components[load].probe!.current).toBeCloseTo(before.components[load].probe!.current, 9);
    const off = simulate(setParam(builder.doc, supply, 'on', false));
    expect(meterState(off, meter)).toMatchObject({ status: 'measuring', resistance: 100 });
    expect(off.components[meter].faults).toEqual([]);
  });

  it('独立电路可分别测量；同一电路的两个测试电源互锁，不互相馈电', () => {
    const builder = new CircuitBuilder();
    const first = attachLoad(builder, 330, 2000);
    const second = attachLoad(builder, 2200, 20000);
    const independent = simulate(parseDoc(builder.doc));
    expect(meterState(independent, first.meter)).toMatchObject({ range: 2000, resistance: 330 });
    expect(meterState(independent, second.meter)).toMatchObject({ range: 20000, resistance: 2200 });
    builder.wire(first.meter, 'pos', second.meter, 'pos');
    builder.wire(first.meter, 'com', second.meter, 'com');
    const shared = simulate(builder.doc);
    for (const { meter, lead } of [first, second]) {
      expect(meterState(shared, meter)).toMatchObject({ status: 'live', resistance: null });
      expect(shared.wireCurrents[lead]).toBe(0);
    }
  });
});
