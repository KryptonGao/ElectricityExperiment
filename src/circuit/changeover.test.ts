import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { dpdtRenderer, resistanceBoxRenderer, spdtRenderer } from '../ui/renderers/changeover';
import type { ComponentRenderer } from '../ui/renderers/types';
import { boxResistance, type ChangeoverState, type ResistanceBoxState } from './components/changeover';
import { CircuitBuilder, createComponent } from './factory';
import { simulate } from './simulate';
import { emptyDoc, type ComponentInstance } from './types';

vi.mock('./registry', async (importOriginal) => {
  const registry = await importOriginal<typeof import('./registry')>();
  const { spdt, dpdt, resistanceBox } = await import('./components/changeover');
  const definitions = new Map([spdt, dpdt, resistanceBox].map((def) => [def.type, def] as const));
  return { ...registry, getDefinition: (type: string) => definitions.get(type) ?? registry.getDefinition(type) };
});

const current = (result: ReturnType<typeof simulate>, id: string) => result.components[id].probe!.current;

function addBranches(builder: CircuitBuilder, source: string, sw: string, common: string, throws: string[], resistances: number[]) {
  builder.wire(source, 'pos', sw, common);
  return throws.map((terminal, index) => {
    const load = builder.add('resistor', { resistance: resistances[index] });
    builder.wire(sw, terminal, load, 'a');
    builder.wire(load, 'b', source, 'neg');
    return load;
  });
}

function expectBranchCurrents(result: ReturnType<typeof simulate>, loads: string[], expected: number[]) {
  loads.forEach((load, index) => expect(current(result, load)).toBeCloseTo(expected[index], expected[index] === 0 ? 9 : 4));
}

describe('changeover switches', () => {
  it('SPDT sends current only through the selected throw, and switching cuts the previous branch', () => {
    const builder = new CircuitBuilder();
    const source = builder.add('powerSupply', { voltage: 6 });
    const sw = builder.add('spdt');
    const comp = builder.doc.components.find(({ id }) => id === sw)!;
    const loads = addBranches(builder, source, sw, 'com', ['1', '2'], [10, 20]);

    const first = simulate(builder.doc);
    expect(first.status).toBe('ok');
    expectBranchCurrents(first, loads, [0.6, 0]);
    expect(first.components[sw].probe?.voltage).toBe(0);
    expect(current(first, sw)).toBeCloseTo(0.6, 4);
    expect((first.components[sw].state as ChangeoverState).poles[0].openVoltage).toBeCloseTo(6, 3);

    comp.params.position = 2;
    const second = simulate(builder.doc);
    expect(second.status).toBe('ok');
    expect((second.components[sw].state as ChangeoverState).position).toBe(2);
    expectBranchCurrents(second, loads, [0, 0.3]);
    expect(current(second, sw)).toBeCloseTo(0.3, 4);
  });

  it.each([
    { position: 1, expected: [0.6, 0, 0.1, 0] },
    { position: 2, expected: [0, 0.3, 0, 0.075] },
  ])('DPDT throw $position moves both poles without a conductive path between them', ({ position, expected }) => {
    const builder = new CircuitBuilder();
    const sourceA = builder.add('powerSupply', { voltage: 6 });
    const sourceB = builder.add('battery');
    const sw = builder.add('dpdt', { position });
    const loads = [
      ...addBranches(builder, sourceA, sw, 'A', ['A1', 'A2'], [10, 20]),
      ...addBranches(builder, sourceB, sw, 'B', ['B1', 'B2'], [30, 40]),
    ];
    const bridge = builder.add('resistor', { resistance: 30 });
    builder.wire(sw, 'A', bridge, 'a');
    builder.wire(bridge, 'b', sourceB, 'neg');

    const result = simulate(builder.doc);
    expect(result.status).toBe('ok');
    expectBranchCurrents(result, loads, expected);
    expect(current(result, bridge)).toBeCloseTo(0, 9);
    const state = result.components[sw].state as ChangeoverState;
    expect(state.position).toBe(position);
    expect(state.poles[0].current).toBeCloseTo(expected[0] + expected[1], 4);
    expect(state.poles[1].current).toBeCloseTo(expected[2] + expected[3], 4);
    expect(result.components[sw].probe).toBeUndefined();
  });
});

describe('resistance box', () => {
  it('sums the decimal weights and keeps each digit in the integer range 0–9', () => {
    const comp = createComponent(emptyDoc(), 'resistanceBox', 0, 0);
    expect(boxResistance(comp)).toBe(10);
    comp.params = { thousands: 1, hundreds: 2, tens: 3, ones: 4 };
    expect(boxResistance(comp)).toBe(1234);
    comp.params = { thousands: 9, hundreds: 9, tens: 9, ones: 9 };
    expect(boxResistance(comp)).toBe(9999);
    comp.params = { thousands: 12, hundreds: -2, tens: 3.6, ones: '7' };
    expect(boxResistance(comp)).toBe(9040);
  });

  it('0 Ω conducts with no reported drop; changing digits updates current and voltage', () => {
    const builder = new CircuitBuilder();
    const source = builder.add('powerSupply', { voltage: 6 });
    const box = builder.add('resistanceBox', { tens: 0 });
    const load = builder.add('resistor', { resistance: 10 });
    builder.wire(source, 'pos', box, 'a');
    builder.wire(box, 'b', load, 'a');
    builder.wire(load, 'b', source, 'neg');

    const zero = simulate(builder.doc);
    expect(zero.status).toBe('ok');
    expect(zero.components[box].state).toMatchObject({ resistance: 0, voltage: 0, power: 0, shorted: false });
    expect(zero.components[box].probe?.voltage).toBe(0);
    expect(current(zero, load)).toBeCloseTo(0.6, 4);
    expect(current(zero, box)).toBeCloseTo(0.6, 4);
    expect(zero.faults).toHaveLength(0);

    const comp = builder.doc.components.find(({ id }) => id === box)!;
    Object.assign(comp.params, { tens: 2, ones: 5 });
    const adjusted = simulate(builder.doc);
    expect(adjusted.status).toBe('ok');
    const state = adjusted.components[box].state as ResistanceBoxState;
    expect(state.resistance).toBe(25);
    expect(current(adjusted, box)).toBeCloseTo(6 / 35, 4);
    expect(state.voltage).toBeCloseTo(25 * 6 / 35, 4);
    expect(adjusted.components[box].readings).toContainEqual(expect.objectContaining({ key: 'R', value: 25, unit: 'Ω' }));
  });

  it('only the 0 Ω setting is marked as an ideal short across a battery', () => {
    const builder = new CircuitBuilder();
    const source = builder.add('battery');
    const box = builder.add('resistanceBox', { tens: 0 });
    builder.wire(source, 'pos', box, 'a');
    builder.wire(box, 'b', source, 'neg');

    expect(simulate(builder.doc).faults.map(({ code }) => code)).toContain('source-short');
    builder.doc.components.find(({ id }) => id === box)!.params.ones = 1;
    expect(simulate(builder.doc).faults.map(({ code }) => code)).not.toContain('source-short');
  });
});

function draw<State>(renderer: ComponentRenderer<State>, view: keyof ComponentRenderer<State>, comp: ComponentInstance) {
  const props = { comp, view, state: undefined };
  return renderToStaticMarkup(createElement(renderer[view], props));
}

describe('changeover SVGs', () => {
  it.each([
    { type: 'spdt', renderer: spdtRenderer, first: [-20], second: [20] },
    { type: 'dpdt', renderer: dpdtRenderer, first: [-60, 20], second: [-20, 60] },
  ])('$type blades are actionable and follow the same throw in both views', ({ type, renderer, first, second }) => {
    const comp = createComponent(emptyDoc(), type, 0, 0);
    for (const view of ['realistic', 'schematic'] as const) {
      const tips = (svg: string) => Array.from(svg.matchAll(/y2="(-?\d+)" stroke="transparent" stroke-width="18"/g), (match) => Number(match[1]));
      comp.params.position = 1;
      const initial = draw(renderer, view, comp);
      expect(initial.match(/data-action="cycle:position"/g)).toHaveLength(first.length);
      expect(tips(initial)).toEqual(first);
      comp.params.position = 2;
      expect(tips(draw(renderer, view, comp))).toEqual(second);
    }
  });

  it('shows the same resistance in both views and identifies all four realistic dials', () => {
    const comp = createComponent(emptyDoc(), 'resistanceBox', 0, 0, { thousands: 1, hundreds: 2, tens: 3, ones: 4 });
    const realistic = draw(resistanceBoxRenderer, 'realistic', comp);
    expect(realistic).toContain('1234 Ω');
    expect(draw(resistanceBoxRenderer, 'schematic', comp)).toContain('1234 Ω');
    expect(Array.from(realistic.matchAll(/data-action="([^"]+)"/g), (match) => match[1]))
      .toEqual(['cycle:thousands', 'cycle:hundreds', 'cycle:tens', 'cycle:ones']);
  });
});
