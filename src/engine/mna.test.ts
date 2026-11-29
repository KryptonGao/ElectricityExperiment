import { describe, expect, it } from 'vitest';
import { solveDC } from './mna';
import { DenseMatrix, SingularMatrixError, solveLinearSystem } from './linalg';
import type { NetElement } from './netlist';

describe('linalg', () => {
  it('solves a pivoting-required system', () => {
    const A = new DenseMatrix(3);
    const rows = [
      [0, 2, 1],
      [1, -2, -3],
      [-1, 1, 2],
    ];
    rows.forEach((r, i) => r.forEach((v, j) => A.add(i, j, v)));
    const x = solveLinearSystem(A, new Float64Array([-8, 0, 3]));
    // check A·x = b with original matrix
    const b = rows.map((r) => r.reduce((s, v, j) => s + v * x[j], 0));
    expect(b[0]).toBeCloseTo(-8, 10);
    expect(b[1]).toBeCloseTo(0, 10);
    expect(b[2]).toBeCloseTo(3, 10);
  });

  it('detects singular matrices', () => {
    const A = new DenseMatrix(2);
    A.add(0, 0, 1);
    A.add(0, 1, 2);
    A.add(1, 0, 2);
    A.add(1, 1, 4);
    expect(() => solveLinearSystem(A, new Float64Array([1, 2]))).toThrow(SingularMatrixError);
  });
});

describe('MNA solver', () => {
  it('voltage divider', () => {
    const els: NetElement[] = [
      { kind: 'vsource', id: 'V', pos: 1, neg: 0, voltage: 12 },
      { kind: 'resistor', id: 'R1', a: 1, b: 2, resistance: 1000 },
      { kind: 'resistor', id: 'R2', a: 2, b: 0, resistance: 2000 },
    ];
    const r = solveDC({ nodeCount: 3, elements: els });
    expect(r.status).toBe('ok');
    expect(r.nodeVoltages[1] - r.nodeVoltages[0]).toBeCloseTo(12, 9);
    expect(r.nodeVoltages[2] - r.nodeVoltages[0]).toBeCloseTo(8, 9);
    expect(r.currents.get('R1')).toBeCloseTo(0.004, 12);
    // source delivers power → negative current through the source pos→neg
    expect(r.currents.get('V')).toBeCloseTo(-0.004, 12);
  });

  it('obeys KCL at every node of a bridge network', () => {
    const els: NetElement[] = [
      { kind: 'vsource', id: 'V', pos: 1, neg: 0, voltage: 10 },
      { kind: 'resistor', id: 'a', a: 1, b: 2, resistance: 10 },
      { kind: 'resistor', id: 'b', a: 1, b: 3, resistance: 20 },
      { kind: 'resistor', id: 'c', a: 2, b: 3, resistance: 30 },
      { kind: 'resistor', id: 'd', a: 2, b: 0, resistance: 40 },
      { kind: 'resistor', id: 'e', a: 3, b: 0, resistance: 50 },
      { kind: 'isource', id: 'I', a: 0, b: 2, current: 0.05 },
    ];
    const r = solveDC({ nodeCount: 4, elements: els });
    for (let n = 0; n < 4; n++) {
      let sum = 0;
      for (const e of els) {
        const i = r.currents.get(e.id)!;
        const [a, b] = e.kind === 'vsource' ? [e.pos, e.neg] : [e.a, e.b];
        if (a === n) sum += i;
        if (b === n) sum -= i;
      }
      expect(Math.abs(sum)).toBeLessThan(1e-9);
    }
  });

  it('handles floating sub-circuits without singularity', () => {
    const els: NetElement[] = [
      { kind: 'vsource', id: 'V', pos: 1, neg: 0, voltage: 3 },
      { kind: 'resistor', id: 'R', a: 2, b: 3, resistance: 10 },
    ];
    const r = solveDC({ nodeCount: 5, elements: els });
    expect(r.status).toBe('ok');
    expect(r.currents.get('R')).toBe(0);
    expect(r.nodeGroup[2]).not.toBe(r.nodeGroup[0]);
    expect(Number.isFinite(r.nodeVoltages[4])).toBe(true);
  });

  it('reports parallel ideal voltage sources as singular', () => {
    const els: NetElement[] = [
      { kind: 'vsource', id: 'V1', pos: 1, neg: 0, voltage: 3 },
      { kind: 'vsource', id: 'V2', pos: 1, neg: 0, voltage: 5 },
    ];
    expect(solveDC({ nodeCount: 2, elements: els }).status).toBe('singular');
  });

  it('converges with a nonlinear element (Newton)', () => {
    // I = k·V³ + V/100 in series with 10 Ω from 5 V
    const k = 0.01;
    const els: NetElement[] = [
      { kind: 'vsource', id: 'V', pos: 1, neg: 0, voltage: 5 },
      { kind: 'resistor', id: 'R', a: 1, b: 2, resistance: 10 },
      {
        kind: 'nonlinear',
        id: 'N',
        a: 2,
        b: 0,
        model: { current: (v) => k * v ** 3 + v / 100, conductance: (v) => 3 * k * v * v + 0.01 },
      },
    ];
    const r = solveDC({ nodeCount: 3, elements: els });
    expect(r.status).toBe('ok');
    const vn = r.nodeVoltages[2];
    const iR = (5 - vn) / 10;
    expect(iR).toBeCloseTo(k * vn ** 3 + vn / 100, 9);
  });

  it('rejects invalid netlists', () => {
    expect(() => solveDC({ nodeCount: 1, elements: [{ kind: 'resistor', id: 'r', a: 0, b: 1, resistance: 1 }] })).toThrow();
    expect(() => solveDC({ nodeCount: 2, elements: [{ kind: 'resistor', id: 'r', a: 0, b: 1, resistance: 0 }] })).toThrow();
  });
});
