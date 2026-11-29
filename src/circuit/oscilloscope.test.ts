import { describe, expect, it } from 'vitest';
import { CircuitBuilder } from './factory';
import { simulate } from './simulate';
import { setParam } from '../store/docOps';

function measuredCircuit(reversed = false) {
  const builder = new CircuitBuilder();
  const source = builder.add('battery');
  const scope = builder.add('oscilloscope');
  builder.wire(source, 'pos', scope, reversed ? 'com' : 'ch1');
  builder.wire(scope, reversed ? 'ch1' : 'com', source, 'neg');
  return { doc: builder.doc, source, scope };
}

describe('直流示波器', () => {
  it.each([false, true])('测量带符号的电压，输入阻抗为 1 MΩ（反接：%s）', (reversed) => {
    const { doc, source, scope } = measuredCircuit(reversed);
    const result = simulate(doc);
    const reading = result.components[scope].readings[0];
    expect(result.status).toBe('ok');
    expect(result.faults).toEqual([]);
    expect(result.components[scope].state).toMatchObject({ connected: true, overRange: false });
    expect(reading.key).toBe('value');
    expect(reading.value).toBeCloseTo(reversed ? -3 : 3, 6);
    expect(result.components[source].probe!.current).toBeCloseTo(3e-6, 10);
    expect(result.components[scope].probe).toBeUndefined();
  });

  it('调节刻度只改变可见范围，不改接导线或截断真实读数', () => {
    const { doc, scope } = measuredCircuit(true);
    const smaller = simulate(setParam(doc, scope, 'voltsPerDiv', 0.5));
    expect(smaller.faults.map((fault) => fault.code)).toContain('scope-offscreen');
    expect(smaller.components[scope].readings[0].value).toBeCloseTo(-3, 6);
    expect(simulate(setParam(doc, scope, 'secondsPerDiv', 2)).faults).toEqual([]);
  });

  it('只连一支探头时不报告虚假的零伏读数', () => {
    const { doc, scope } = measuredCircuit();
    const result = simulate({ ...doc, wires: doc.wires.slice(0, 1) });
    expect(result.components[scope].state).toMatchObject({ connected: false });
    expect(result.components[scope].readings).toEqual([]);
  });
});
