import { describe, expect, it } from 'vitest';
import type { RelayState } from './components/relay';
import { CircuitBuilder } from './factory';
import { simulate } from './simulate';

const stateOf = (result: ReturnType<typeof simulate>, id: string) => result.components[id].state as RelayState;

describe('relay', () => {
  it.each([
    [0, false, false],
    [3.6, false, false],
    [4, false, true],
    [5, true, true],
  ])('uses the magnitude of coil voltage (%s V, reversed: %s) and transfers both contacts in the same solve', (voltage, reversed, energized) => {
    const builder = new CircuitBuilder();
    const coilSupply = builder.add('powerSupply', { voltage });
    const contactSupply = builder.add('battery');
    const contact = builder.add('relay');
    const ncLoad = builder.add('resistor', { resistance: 10 });
    const noLoad = builder.add('resistor', { resistance: 10 });
    builder.wire(coilSupply, 'pos', contact, reversed ? 'coilB' : 'coilA');
    builder.wire(coilSupply, 'neg', contact, reversed ? 'coilA' : 'coilB');
    builder.wire(contactSupply, 'pos', contact, 'com');
    const nc = builder.wire(contact, 'nc', ncLoad, 'a');
    const no = builder.wire(contact, 'no', noLoad, 'a');
    builder.wire(ncLoad, 'b', contactSupply, 'neg');
    builder.wire(noLoad, 'b', contactSupply, 'neg');

    const result = simulate(builder.doc);
    expect(result.status).toBe('ok');
    expect(stateOf(result, contact).energized).toBe(energized);
    expect(result.wireCurrents[nc]).toBeCloseTo(energized ? 0 : 0.3, 4);
    expect(result.wireCurrents[no]).toBeCloseTo(energized ? 0.3 : 0, 4);
    expect(result.components[contact].readings.find(({ key }) => key === 'Icoil')?.value)
      .toBeCloseTo((reversed ? -voltage : voltage) / 70, 6);
  });

  it('does not pick up when a series resistor drops the solved coil voltage', () => {
    const builder = new CircuitBuilder();
    const supply = builder.add('powerSupply', { voltage: 5 });
    const resistor = builder.add('resistor', { resistance: 70 });
    const contact = builder.add('relay');
    builder.wire(supply, 'pos', resistor, 'a');
    builder.wire(resistor, 'b', contact, 'coilA');
    builder.wire(contact, 'coilB', supply, 'neg');

    const result = simulate(builder.doc);
    expect(stateOf(result, contact).energized).toBe(false);
    expect(result.components[contact].readings.find(({ key }) => key === 'Ucoil')?.value).toBeCloseTo(2.5, 4);
  });

  it('settles a relay chain and releases it when the coil supply turns off', () => {
    const builder = new CircuitBuilder();
    const supply = builder.add('powerSupply', { voltage: 5 });
    const contacts = Array.from({ length: 4 }, () => builder.add('relay'));
    const load = builder.add('resistor', { resistance: 20 });
    for (const [index, contact] of contacts.entries()) {
      builder.wire(index === 0 ? supply : contacts[index - 1], index === 0 ? 'pos' : 'no', contact, 'coilA');
      builder.wire(contact, 'coilB', supply, 'neg');
      builder.wire(supply, 'pos', contact, 'com');
    }
    builder.wire(contacts[contacts.length - 1], 'no', load, 'a');
    builder.wire(load, 'b', supply, 'neg');

    const running = simulate(builder.doc);
    expect(contacts.map((id) => stateOf(running, id).energized)).toEqual([true, true, true, true]);
    expect(running.components[load].probe?.current).toBeCloseTo(0.25, 4);
    expect(running.faults).toEqual([]);

    builder.doc.components.find(({ id }) => id === supply)!.params.on = false;
    const stopped = simulate(builder.doc);
    expect(contacts.map((id) => stateOf(stopped, id).energized)).toEqual([false, false, false, false]);
    expect(stopped.components[load].probe?.current).toBeCloseTo(0, 9);
  });

  it('reports feedback without looping, preserves a solved contact position, and leaves the document unchanged', () => {
    const builder = new CircuitBuilder();
    const supply = builder.add('powerSupply', { voltage: 5 });
    const contact = builder.add('relay');
    builder.wire(supply, 'pos', contact, 'com');
    const nc = builder.wire(contact, 'nc', contact, 'coilA');
    builder.wire(contact, 'coilB', supply, 'neg');
    const before = structuredClone(builder.doc);

    const result = simulate(builder.doc);
    expect(result.status).toBe('not-converged');
    expect(result.faults).toContainEqual(expect.objectContaining({ code: 'relay-feedback', severity: 'warning' }));
    expect(result.wireCurrents[nc]).toBeCloseTo(stateOf(result, contact).energized ? 0 : 5 / 70, 5);
    expect(builder.doc).toEqual(before);
    expect(simulate(builder.doc)).toEqual(result);
  });
});
