import { describe, expect, it } from 'vitest';
import { CircuitBuilder } from './factory';
import { simulate } from './simulate';
import { JUNCTION_TERMINAL, JUNCTION_TYPE } from './components/junction';
import type { MeterState } from './components/meters';
import type { LampState } from './components/lamp';
import type { RheostatState, TwoTerminalState } from './components/passive';
import type { SourceState } from './components/sources';

const meter = (r: ReturnType<typeof simulate>, id: string) => r.components[id].state as MeterState;
const codes = (r: ReturnType<typeof simulate>) => r.faults.map((f) => f.code);

/** battery(+) → switch → R → ammeter(0.6) … ammeter(−) → battery(−) */
function seriesCircuit(resistance = 10, closed = true) {
  const b = new CircuitBuilder();
  const E = b.add('battery');
  const S = b.add('switch', { closed });
  const R = b.add('resistor', { resistance });
  const A = b.add('ammeter');
  b.wire(E, 'pos', S, 'a');
  b.wire(S, 'b', R, 'a');
  b.wire(R, 'b', A, '0.6');
  b.wire(A, 'neg', E, 'neg');
  return { b, E, S, R, A };
}

describe('series circuit', () => {
  it("follows Ohm's law (3 V / 10 Ω ≈ 0.3 A)", () => {
    const { b, A, R } = seriesCircuit();
    const r = simulate(b.doc);
    expect(r.status).toBe('ok');
    expect(meter(r, A).value).toBeCloseTo(0.3, 3);
    expect(meter(r, A).activeRange).toBe(0);
    expect((r.components[R].state as TwoTerminalState).voltage).toBeCloseTo(3, 2);
    expect(r.faults.filter((f) => f.severity !== 'info')).toHaveLength(0);
  });

  it('open switch → no current', () => {
    const { b, A, S } = seriesCircuit(10, false);
    const r = simulate(b.doc);
    expect(meter(r, A).value).toBeCloseTo(0, 9);
    // open switch holds the whole source voltage
    expect(Math.abs((r.components[S].state as { voltage: number }).voltage)).toBeCloseTo(3, 4);
  });

  it('wire currents point in conventional current direction', () => {
    const { b } = seriesCircuit();
    const r = simulate(b.doc);
    for (const w of b.doc.wires) expect(r.wireCurrents[w.id]).toBeGreaterThan(0.29);
  });

  it('ammeter over range and range switch', () => {
    const { b, A } = seriesCircuit(2); // 1.5 A
    const r = simulate(b.doc);
    expect(meter(r, A).overRange).toBe(true);
    expect(codes(r)).toContain('meter-overrange');
    // move the wire to the 3 A terminal
    b.doc.wires.find((w) => w.to.terminalId === '0.6')!.to.terminalId = '3';
    const r2 = simulate(b.doc);
    expect(meter(r2, A).activeRange).toBe(1);
    expect(meter(r2, A).value).toBeCloseTo(1.5, 2);
    expect(meter(r2, A).deflection).toBeCloseTo(0.5, 2);
    expect(codes(r2)).not.toContain('meter-overrange');
  });

  it('reversed ammeter deflects backwards', () => {
    const b = new CircuitBuilder();
    const E = b.add('battery');
    const R = b.add('resistor', { resistance: 10 });
    const A = b.add('ammeter');
    b.wire(E, 'pos', A, 'neg');
    b.wire(A, '0.6', R, 'a');
    b.wire(R, 'b', E, 'neg');
    const r = simulate(b.doc);
    expect(meter(r, A).reversed).toBe(true);
    expect(meter(r, A).value).toBeCloseTo(-0.3, 3);
    expect(codes(r)).toContain('meter-reversed');
  });
});

describe('parallel and mixed circuits', () => {
  it('a junction conducts between its attached wires, not wires that merely cross', () => {
    const circuit = new CircuitBuilder();
    const source = circuit.add('battery', {}, -240, 0);
    const junction = circuit.add(JUNCTION_TYPE);
    const first = circuit.add('resistor', {}, 180, 0);
    const second = circuit.add('resistor', { resistance: 20 }, 180, 160);
    const openLoad = circuit.add('resistor', {}, -120, -160);
    const feed = circuit.wire(source, 'pos', junction, JUNCTION_TERMINAL);
    const firstBranch = circuit.wire(junction, JUNCTION_TERMINAL, first, 'a');
    const secondBranch = circuit.wire(junction, JUNCTION_TERMINAL, second, 'a');
    circuit.wire(first, 'b', source, 'neg', [{ x: 240, y: -220 }, { x: -320, y: -220 }]);
    circuit.wire(second, 'b', source, 'neg', [{ x: 240, y: 240 }, { x: -320, y: 240 }]);
    const crossing = circuit.wire(openLoad, 'b', source, 'neg', [{ x: -60, y: 160 }]);

    const result = simulate(circuit.doc);
    expect(result.status).toBe('ok');
    expect(codes(result)).not.toContain('source-short');
    expect(result.components[junction].readings[0].value).toBe(3);
    expect(result.wireCurrents[crossing]).toBe(0);
    expect(result.wireCurrents[firstBranch]).toBeCloseTo(0.3, 3);
    expect(result.wireCurrents[secondBranch]).toBeCloseTo(0.15, 3);
    expect(result.wireCurrents[feed]).toBeCloseTo(result.wireCurrents[firstBranch] + result.wireCurrents[secondBranch], 8);
  });

  it('two resistors in parallel share the voltage, currents add up (KCL)', () => {
    const b = new CircuitBuilder();
    const P = b.add('powerSupply', { voltage: 6 });
    const R1 = b.add('resistor', { resistance: 10 });
    const R2 = b.add('resistor', { resistance: 30 });
    const Am = b.add('ammeter');
    const V = b.add('voltmeter');
    b.wire(P, 'pos', Am, '3');
    b.wire(Am, 'neg', R1, 'a');
    b.wire(Am, 'neg', R2, 'a');
    b.wire(R1, 'b', P, 'neg');
    b.wire(R2, 'b', P, 'neg');
    b.wire(R2, 'a', V, '15');
    b.wire(R2, 'b', V, 'neg');
    const r = simulate(b.doc);
    const i1 = (r.components[R1].state as TwoTerminalState).current;
    const i2 = (r.components[R2].state as TwoTerminalState).current;
    expect(i1).toBeCloseTo(0.6, 3);
    expect(i2).toBeCloseTo(0.2, 3);
    expect(meter(r, Am).value).toBeCloseTo(i1 + i2, 4);
    expect(meter(r, V).value).toBeCloseTo(6, 2);
  });

  it('mixed circuit: R1 + (R2 ∥ R3)', () => {
    const b = new CircuitBuilder();
    const P = b.add('powerSupply', { voltage: 9 });
    const R1 = b.add('resistor', { resistance: 4 });
    const R2 = b.add('resistor', { resistance: 6 });
    const R3 = b.add('resistor', { resistance: 3 });
    b.wire(P, 'pos', R1, 'a');
    b.wire(R1, 'b', R2, 'a');
    b.wire(R1, 'b', R3, 'a');
    b.wire(R2, 'b', P, 'neg');
    b.wire(R3, 'b', P, 'neg');
    const r = simulate(b.doc);
    // Rtotal = 4 + 2 = 6 Ω → I = 1.5 A, U23 = 3 V
    expect((r.components[R1].state as TwoTerminalState).current).toBeCloseTo(1.5, 3);
    expect((r.components[R2].state as TwoTerminalState).voltage).toBeCloseTo(3, 3);
    expect((r.components[R3].state as TwoTerminalState).current).toBeCloseTo(1, 3);
  });
});

describe('sliding rheostat', () => {
  function rheostatCircuit(lower: 'A' | 'B', upper: 'C' | 'D', position: number) {
    const b = new CircuitBuilder();
    const P = b.add('powerSupply', { voltage: 6 });
    const RP = b.add('rheostat', { maxResistance: 20, position });
    const R = b.add('resistor', { resistance: 10 });
    b.wire(P, 'pos', RP, upper);
    b.wire(RP, lower, R, 'a');
    b.wire(R, 'b', P, 'neg');
    return { r: simulate(b.doc), R, RP };
  }

  it.each([
    ['A', 'C', 0, 0.6],
    ['A', 'C', 1, 0.2],
    ['A', 'D', 0.5, 0.3],
    ['B', 'C', 1, 0.6],
    ['B', 'D', 0, 0.2],
  ] as const)('lower %s / upper %s, slider %d → I = %d A', (lower, upper, pos, expected) => {
    const { r, R } = rheostatCircuit(lower, upper, pos);
    expect((r.components[R].state as TwoTerminalState).current).toBeCloseTo(expected, 3);
  });

  it('A+B connection acts as a fixed resistor', () => {
    const b = new CircuitBuilder();
    const P = b.add('powerSupply', { voltage: 6 });
    const RP = b.add('rheostat', { maxResistance: 20, position: 0.3 });
    b.wire(P, 'pos', RP, 'A');
    b.wire(RP, 'B', P, 'neg');
    const r = simulate(b.doc);
    const s = r.components[RP].state as RheostatState;
    expect(s.mode).toBe('fixed');
    expect(s.effective).toBe(20);
    expect(s.maxSectionCurrent).toBeCloseTo(0.3, 4);
  });

  it('over rated current is reported', () => {
    const b = new CircuitBuilder();
    const P = b.add('powerSupply', { voltage: 12, maxCurrent: 5 });
    const RP = b.add('rheostat', { maxResistance: 20, position: 0.1, ratedCurrent: 2 });
    b.wire(P, 'pos', RP, 'C');
    b.wire(RP, 'A', P, 'neg');
    const r = simulate(b.doc);
    expect(codes(r)).toContain('rheostat-overcurrent');
  });
});

describe('lamp', () => {
  function lampCircuit(volts: number, temperatureDependent = false) {
    const b = new CircuitBuilder();
    const P = b.add('powerSupply', { voltage: volts });
    const L = b.add('lamp', { ratedVoltage: 2.5, ratedPower: 0.75, temperatureDependent });
    b.wire(P, 'pos', L, 'a');
    b.wire(L, 'b', P, 'neg');
    return { b, L };
  }

  it('dissipates rated power at rated voltage (both models)', () => {
    for (const td of [false, true]) {
      const { b, L } = lampCircuit(2.5, td);
      const r = simulate(b.doc);
      const s = r.components[L].state as LampState;
      expect(s.power).toBeCloseTo(0.75, 3);
      expect(s.brightness).toBeCloseTo(1, 3);
    }
  });

  it('filament resistance rises with voltage when temperature dependent', () => {
    const R = (v: number) => {
      const { b, L } = lampCircuit(v, true);
      return (simulate(b.doc).components[L].state as LampState).resistance;
    };
    expect(R(0.5)).toBeLessThan(R(1.5));
    expect(R(1.5)).toBeLessThan(R(2.5));
  });

  it('burns out far above rated power', () => {
    const { b, L } = lampCircuit(6);
    const r = simulate(b.doc);
    expect(r.newlyDamaged).toContain(L);
    b.doc.components.find((c) => c.id === L)!.damaged = true;
    const r2 = simulate(b.doc);
    expect((r2.components[L].state as LampState).current).toBe(0);
    expect(codes(r2)).toContain('lamp-broken');
  });

  it('is reported as shorted when bypassed by a wire', () => {
    const { b, L } = lampCircuit(2);
    // add a series resistor so the supply is not shorted
    const R = b.add('resistor', { resistance: 10 });
    b.doc.wires = b.doc.wires.filter((w) => w.to.componentId !== L || w.to.terminalId !== 'a');
    const P = b.doc.components[0].id;
    b.wire(P, 'pos', R, 'a');
    b.wire(R, 'b', L, 'a');
    b.wire(L, 'a', L, 'b'); // bypass
    const r = simulate(b.doc);
    expect((r.components[L].state as LampState).shorted).toBe(true);
    expect((r.components[L].state as LampState).brightness).toBeLessThan(1e-6);
    expect(codes(r)).not.toContain('source-short');
  });
});

describe('faults', () => {
  it('detects a source short circuit through a wire', () => {
    const b = new CircuitBuilder();
    const E = b.add('battery');
    b.wire(E, 'pos', E, 'neg');
    const r = simulate(b.doc);
    expect(codes(r)).toContain('source-short');
    expect((r.components[E].state as SourceState).current).toBeGreaterThan(100);
  });

  it('detects an ammeter connected directly across the source', () => {
    const b = new CircuitBuilder();
    const E = b.add('battery');
    const A = b.add('ammeter');
    b.wire(E, 'pos', A, '3');
    b.wire(A, 'neg', E, 'neg');
    const r = simulate(b.doc);
    expect(codes(r)).toContain('source-short');
    expect(meter(r, A).overRange).toBe(true);
  });

  it('voltmeter in series reads ≈ source voltage and the lamp stays dark', () => {
    const b = new CircuitBuilder();
    const E = b.add('battery');
    const L = b.add('lamp');
    const V = b.add('voltmeter');
    b.wire(E, 'pos', V, '3');
    b.wire(V, 'neg', L, 'a');
    b.wire(L, 'b', E, 'neg');
    const r = simulate(b.doc);
    expect(meter(r, V).value).toBeCloseTo(3, 3);
    expect((r.components[L].state as LampState).brightness).toBeLessThan(1e-6);
  });

  it('voltmeter over range', () => {
    const b = new CircuitBuilder();
    const P = b.add('powerSupply', { voltage: 6 });
    const V = b.add('voltmeter');
    b.wire(P, 'pos', V, '3');
    b.wire(V, 'neg', P, 'neg');
    const r = simulate(b.doc);
    expect(meter(r, V).overRange).toBe(true);
    expect(meter(r, V).deflection).toBeCloseTo(2, 3);
  });

  it('power supply turned off delivers nothing', () => {
    const b = new CircuitBuilder();
    const P = b.add('powerSupply', { voltage: 6, on: false });
    const R = b.add('resistor');
    b.wire(P, 'pos', R, 'a');
    b.wire(R, 'b', P, 'neg');
    const r = simulate(b.doc);
    expect((r.components[R].state as TwoTerminalState).current).toBe(0);
  });

  it('empty and dangling documents simulate cleanly', () => {
    const b = new CircuitBuilder();
    expect(simulate(b.doc).status).toBe('ok');
    b.add('lamp');
    b.add('voltmeter');
    b.doc.wires.push({
      id: 'dangling',
      from: { componentId: 'missing', terminalId: 'a' },
      to: { componentId: b.doc.components[0].id, terminalId: 'a' },
      points: [],
      color: 'red',
    });
    const r = simulate(b.doc);
    expect(r.status).toBe('ok');
    expect(r.faults.filter((f) => f.severity === 'danger')).toHaveLength(0);
  });
});

describe('probe (voltage across / current through)', () => {
  it('series: probes obey KVL and share the same current', () => {
    const b = new CircuitBuilder();
    const P = b.add('powerSupply', { voltage: 6 });
    const S = b.add('switch', { closed: true });
    const R = b.add('resistor', { resistance: 10 });
    const L = b.add('lamp', { ratedVoltage: 2.5, ratedPower: 0.625 }); // 10 Ω
    const RP = b.add('rheostat', { maxResistance: 20, position: 0.5 }); // A–P = 10 Ω
    b.wire(P, 'pos', S, 'a');
    b.wire(S, 'b', R, 'a');
    b.wire(R, 'b', L, 'a');
    b.wire(L, 'b', RP, 'A');
    b.wire(RP, 'C', P, 'neg');
    const r = simulate(b.doc);
    const probe = (id: string) => r.components[id].probe!;
    for (const id of [R, L, RP, S]) expect(Math.abs(probe(id).current)).toBeCloseTo(0.2, 3);
    expect(probe(R).voltage).toBeCloseTo(2, 3);
    expect(probe(L).voltage).toBeCloseTo(2, 3);
    expect(probe(RP).voltage).toBeCloseTo(2, 3);
    expect(probe(S).voltage).toBeCloseTo(0, 3);
    expect(probe(P).voltage).toBeCloseTo(6, 3);
    expect(probe(P).current).toBeCloseTo(0.2, 3);
    expect(r.components[RP].readings.find((x) => x.key === 'U')?.value).toBeCloseTo(2, 3);
  });

  it('rheostat B-side and fixed connections', () => {
    const b = new CircuitBuilder();
    const P = b.add('powerSupply', { voltage: 6 });
    const RP = b.add('rheostat', { maxResistance: 20, position: 0.25 }); // P–B = 15 Ω
    b.wire(P, 'pos', RP, 'D');
    b.wire(RP, 'B', P, 'neg');
    let r = simulate(b.doc);
    expect(r.components[RP].probe!.voltage).toBeCloseTo(6, 3);
    expect(r.components[RP].probe!.current).toBeCloseTo(0.4, 3);
    b.doc.wires[0].to.terminalId = 'A'; // A + B → fixed 20 Ω
    r = simulate(b.doc);
    expect(r.components[RP].probe!.current).toBeCloseTo(0.3, 3);
  });

  it('meters have no probe; an open switch shows the source voltage', () => {
    const { b, A, S } = seriesCircuit(10, false);
    const r = simulate(b.doc);
    expect(r.components[A].probe).toBeUndefined();
    expect(Math.abs(r.components[S].probe!.voltage)).toBeCloseTo(3, 3);
    expect(r.components[S].probe!.current).toBe(0);
  });
});
