import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { setDamaged, setParam } from '../store/docOps';
import { circuitBreakerRenderer, fuseRenderer } from '../ui/renderers/protection';
import { circuitBreaker, fuse } from './components/protection';
import { CircuitBuilder } from './factory';
import { simulate } from './simulate';
import type { ParamRecord } from './types';

function seriesCircuit(type: string, { params = {}, resistance = 10, reversed = false } = {}) {
  const builder = new CircuitBuilder();
  const source = builder.add('battery');
  const protection = builder.add(type, params);
  const load = builder.add('resistor', { resistance });
  builder.wire(source, 'pos', protection, reversed ? 'b' : 'a');
  builder.wire(protection, reversed ? 'a' : 'b', load, 'a');
  builder.wire(load, 'b', source, 'neg');
  return { doc: builder.doc, protection, load };
}

function expectOpen(result: ReturnType<typeof simulate>, protection: string, load: string) {
  expect(result.status).toBe('ok');
  expect(result.components[protection].probe?.current).toBe(0);
  expect(Math.abs(result.components[protection].probe!.voltage)).toBeCloseTo(3, 5);
  expect(result.components[load].probe?.current).toBeCloseTo(0, 9);
  expect(Object.values(result.wireCurrents)).toEqual([0, 0, 0]);
}

const devices = [
  { def: fuse, fault: 'fuse-blown', normal: 'conducting', interrupted: 'blown', label: '已熔断' },
  { def: circuitBreaker, fault: 'breaker-tripped', normal: 'closed', interrupted: 'tripped', label: '已跳闸' },
];

describe.each(devices)('$def.type', ({ def, fault, normal, interrupted, label }) => {
  it('正常接通，电流达到（但未超过）额定值不动作', () => {
    const { doc, protection, load } = seriesCircuit(def.type);
    const initial = simulate(doc);
    const current = initial.components[protection].probe!.current;
    expect(initial.status).toBe('ok');
    expect(current).toBeCloseTo(0.3, 4);
    expect(initial.components[load].probe?.current).toBeCloseTo(current, 7);
    expect(initial.components[protection].probe?.voltage).toBe(0);
    expect(initial.components[protection].state).toMatchObject({ status: normal });
    expect(initial.faults).toEqual([]);
    expect(initial.newlyDamaged).toEqual([]);

    const atRating = simulate(setParam(doc, protection, 'ratedCurrent', current));
    expect(atRating.components[protection].probe?.current).toBe(current);
    expect(atRating.newlyDamaged).toEqual([]);
    expect(atRating.faults).toEqual([]);
  });

  it('反向过载触发锁定；过载排除后仍断开且保留专用故障', () => {
    const { doc, protection, load } = seriesCircuit(def.type, { resistance: 2, reversed: true });
    const overload = simulate(doc);
    expect(overload.components[protection].probe?.current).toBeCloseTo(-1.5, 3);
    expect(overload.newlyDamaged).toEqual([protection]);
    expect(doc.components.find(({ id }) => id === protection)?.damaged).toBeUndefined();

    const latched = setDamaged(doc, overload.newlyDamaged, true);
    const saferLoad = simulate(setParam(latched, load, 'resistance', 10));
    expectOpen(saferLoad, protection, load);
    expect(saferLoad.components[protection].state).toMatchObject({ status: interrupted });
    expect(saferLoad.components[protection].readings.find(({ key }) => key === 'I')?.label).toContain(label);
    expect(saferLoad.newlyDamaged).toEqual([]);
    expect(saferLoad.faults).toMatchObject([{ code: fault, componentId: protection }]);
  });

  it('保护优先断开，重新求解后灯泡未烧毁', () => {
    const builder = new CircuitBuilder();
    const source = builder.add('battery');
    const protection = builder.add(def.type);
    const lamp = builder.add('lamp', { ratedVoltage: 1, ratedPower: 0.75 });
    builder.wire(source, 'pos', protection, 'a');
    builder.wire(protection, 'b', lamp, 'a');
    builder.wire(lamp, 'b', source, 'neg');

    const initial = simulate(builder.doc);
    expect(initial.components[lamp].damage).toBe(true);
    expect(initial.newlyDamaged).toEqual([protection]);

    const latched = setDamaged(builder.doc, initial.newlyDamaged, true);
    const afterTrip = simulate(latched);
    expectOpen(afterTrip, protection, lamp);
    expect(afterTrip.components[protection].state).toMatchObject({ status: interrupted });
    expect(afterTrip.components[lamp].state).toMatchObject({ broken: false });
    expect(afterTrip.components[lamp].damage).toBe(false);
    expect(afterTrip.newlyDamaged).toEqual([]);
  });

  it('悬空时没有支路电流，不误报', () => {
    const { doc, protection } = seriesCircuit(def.type, { resistance: 2 });
    const dangling = simulate({ ...doc, wires: doc.wires.slice(0, 2) });
    expect(dangling.status).toBe('ok');
    expect(Math.abs(dangling.components[protection].probe!.current)).toBeLessThan(1e-9);
    expect(dangling.newlyDamaged).toEqual([]);
    expect(dangling.faults).toEqual([]);
  });

  it('闭合时属于近理想支路，短路触发保护；断开后短路消失', () => {
    const builder = new CircuitBuilder();
    const source = builder.add('battery');
    const protection = builder.add(def.type);
    builder.wire(source, 'pos', protection, 'a');
    builder.wire(protection, 'b', source, 'neg');
    const before = simulate(builder.doc);
    expect(before.faults).toContainEqual(expect.objectContaining({ code: 'source-short' }));
    expect(before.newlyDamaged).toEqual([protection]);
    const after = simulate(setDamaged(builder.doc, before.newlyDamaged, true));
    expect(after.faults).toMatchObject([{ code: fault }]);
    expect(after.components[protection].probe?.current).toBe(0);
  });
});

it('断路器默认合闸，可手动分闸 / 合闸，手动分闸不算跳闸', () => {
  expect(circuitBreaker.defaultParams.closed).toBe(true);
  const { doc, protection, load } = seriesCircuit(circuitBreaker.type);
  const openDoc = setParam(doc, protection, 'closed', false);
  const open = simulate(openDoc);
  expectOpen(open, protection, load);
  expect(open.components[protection].state).toMatchObject({ status: 'open' });
  expect(open.faults).toEqual([]);
  expect(open.newlyDamaged).toEqual([]);

  const closed = simulate(setParam(openDoc, protection, 'closed', true));
  expect(closed.components[protection].state).toMatchObject({ status: 'closed' });
  expect(closed.components[protection].probe?.current).toBeCloseTo(0.3, 4);
});

it('断路器复位恢复导通；提高负载电流后可再次跳闸', () => {
  const { doc, protection, load } = seriesCircuit(circuitBreaker.type, { resistance: 2 });
  const first = simulate(doc);
  expect(first.newlyDamaged).toEqual([protection]);
  const tripped = setDamaged(doc, first.newlyDamaged, true);
  expect(simulate(setDamaged(tripped, [protection], false)).newlyDamaged).toEqual([protection]);

  const corrected = setParam(tripped, load, 'resistance', 10);
  const reset = setDamaged(corrected, [protection], false);
  const safe = simulate(reset);
  expect(safe.components[protection].state).toMatchObject({ status: 'closed' });
  expect(safe.components[protection].probe?.current).toBeCloseTo(0.3, 4);
  expect(safe.newlyDamaged).toEqual([]);
  expect(safe.faults).toEqual([]);

  const next = setParam(reset, protection, 'ratedCurrent', 0.2);
  const second = simulate(next);
  expect(second.newlyDamaged).toEqual([protection]);
  expectOpen(simulate(setDamaged(next, second.newlyDamaged, true)), protection, load);
});

it.each(['realistic', 'schematic'] as const)('%s 视图显示状态，并区分正常操作与跳闸复位', (view) => {
  const builder = new CircuitBuilder();
  builder.add(fuse.type);
  builder.add(circuitBreaker.type);
  const [fuseComp, breakerComp] = builder.doc.components;
  const renderFuse = (damaged: boolean) => {
    const props = { comp: { ...fuseComp, damaged }, state: undefined, view };
    return renderToStaticMarkup(createElement(fuseRenderer[view], props));
  };
  const renderBreaker = (damaged: boolean, params: ParamRecord) => {
    const props = { comp: { ...breakerComp, damaged, params }, state: undefined, view };
    return renderToStaticMarkup(createElement(circuitBreakerRenderer[view], props));
  };

  expect(renderFuse(false)).toContain('导通');
  const blown = renderFuse(true);
  expect(blown).toContain('已熔断');
  expect(blown).not.toContain('data-action');
  expect(renderBreaker(false, {})).toMatch(/data-action="toggle".*>合闸</);
  expect(renderBreaker(false, { closed: false })).toMatch(/data-action="toggle".*>分闸</);
  expect(renderBreaker(true, { closed: true })).toMatch(/data-action="reset-breaker".*>已跳闸</);
});
