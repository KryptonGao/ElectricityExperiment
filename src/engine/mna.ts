/**
 * Modified Nodal Analysis (MNA) DC solver.
 *
 * Unknowns: the voltage of every non-reference node plus the branch current of
 * every ideal voltage source. Each electrically connected group of nodes gets
 * its own reference node (0 V), so floating sub-circuits never make the matrix
 * singular. Nonlinear elements are handled with damped Newton–Raphson using
 * the standard companion model (conductance + equivalent current source).
 */

import { DenseMatrix, SingularMatrixError, solveLinearSystem } from './linalg';
import { elementNodes, type NetElement, type Netlist } from './netlist';

export interface SolveOptions {
  maxIterations?: number;
  /** Absolute voltage tolerance for Newton convergence. */
  vTol?: number;
  /** Conductance added from every node to its reference, keeps isolated nodes defined. */
  gmin?: number;
  /** Largest voltage change a nonlinear element may take per iteration. */
  maxStep?: number;
  /** Starting node voltages (e.g. the previous solution) to speed up convergence. */
  initialGuess?: Float64Array;
}

export type SolveStatus = 'ok' | 'not-converged' | 'singular';

export interface SolveResult {
  status: SolveStatus;
  iterations: number;
  /** Voltage of every node, relative to its group's reference node. */
  nodeVoltages: Float64Array;
  /** Group id of each node: nodes with different ids are not electrically connected. */
  nodeGroup: Int32Array;
  /** Branch current per element id (a→b through the element). */
  currents: Map<string, number>;
}

class UnionFind {
  parent: Int32Array;
  constructor(n: number) {
    this.parent = new Int32Array(n);
    for (let i = 0; i < n; i++) this.parent[i] = i;
  }
  find(x: number): number {
    while (this.parent[x] !== x) {
      this.parent[x] = this.parent[this.parent[x]];
      x = this.parent[x];
    }
    return x;
  }
  union(a: number, b: number): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb);
  }
}

function validate(netlist: Netlist): void {
  const ids = new Set<string>();
  for (const el of netlist.elements) {
    if (ids.has(el.id)) throw new Error(`Duplicate element id "${el.id}"`);
    ids.add(el.id);
    for (const n of elementNodes(el)) {
      if (!Number.isInteger(n) || n < 0 || n >= netlist.nodeCount) {
        throw new Error(`Element "${el.id}" references invalid node ${n}`);
      }
    }
    if (el.kind === 'resistor' && !(el.resistance > 0 && Number.isFinite(el.resistance))) {
      throw new Error(`Resistor "${el.id}" must have a positive finite resistance`);
    }
  }
}

export function solveDC(netlist: Netlist, options: SolveOptions = {}): SolveResult {
  validate(netlist);
  // Exact solve first; only if the matrix is singular (e.g. a node held only by a
  // current source) retry with a tiny shunt conductance on every node.
  const exact = solveOnce(netlist, { ...options, gmin: options.gmin ?? 0 });
  if (exact.status !== 'singular' || options.gmin !== undefined) return exact;
  const withGmin = solveOnce(netlist, { ...options, gmin: 1e-12 });
  return withGmin.status === 'singular' ? exact : withGmin;
}

function solveOnce(netlist: Netlist, options: SolveOptions): SolveResult {
  const { maxIterations = 200, vTol = 1e-10, gmin = 0, maxStep = 2 } = options;
  const N = netlist.nodeCount;
  const elements = netlist.elements;

  // 1. Connectivity groups → one reference node per group.
  const uf = new UnionFind(N);
  for (const el of elements) {
    const [a, b] = elementNodes(el);
    uf.union(a, b);
  }
  const nodeGroup = new Int32Array(N);
  const unknownIndex = new Int32Array(N); // -1 → reference node
  let nu = 0;
  for (let i = 0; i < N; i++) {
    const root = uf.find(i);
    nodeGroup[i] = root;
    unknownIndex[i] = root === i ? -1 : nu++;
  }

  const vsources = elements.filter((e) => e.kind === 'vsource');
  const vsIndex = new Map<string, number>();
  vsources.forEach((e, k) => vsIndex.set(e.id, nu + k));
  const size = nu + vsources.length;
  const nonlinear = elements.filter((e) => e.kind === 'nonlinear');

  // Node voltages for the Newton loop (index by node).
  const v = new Float64Array(N);
  if (options.initialGuess && options.initialGuess.length === N) v.set(options.initialGuess);
  for (let i = 0; i < N; i++) if (unknownIndex[i] < 0) v[i] = 0;

  let x: Float64Array = new Float64Array(size);
  let status: SolveStatus = 'ok';
  let iterations = 0;

  const stampG = (A: DenseMatrix, a: number, b: number, g: number) => {
    const ia = unknownIndex[a];
    const ib = unknownIndex[b];
    if (ia >= 0) A.add(ia, ia, g);
    if (ib >= 0) A.add(ib, ib, g);
    if (ia >= 0 && ib >= 0) {
      A.add(ia, ib, -g);
      A.add(ib, ia, -g);
    }
  };
  /** Current `i` flowing from a to b through a branch (moved to the RHS). */
  const stampI = (rhs: Float64Array, a: number, b: number, i: number) => {
    const ia = unknownIndex[a];
    const ib = unknownIndex[b];
    if (ia >= 0) rhs[ia] -= i;
    if (ib >= 0) rhs[ib] += i;
  };

  const maxIter = nonlinear.length ? maxIterations : 1;
  for (iterations = 1; iterations <= maxIter; iterations++) {
    const A = new DenseMatrix(size);
    const rhs = new Float64Array(size);
    if (gmin > 0) for (let i = 0; i < nu; i++) A.add(i, i, gmin);

    for (const el of elements) {
      switch (el.kind) {
        case 'resistor':
          stampG(A, el.a, el.b, 1 / el.resistance);
          break;
        case 'isource':
          stampI(rhs, el.a, el.b, el.current);
          break;
        case 'vsource': {
          const k = vsIndex.get(el.id)!;
          const ip = unknownIndex[el.pos];
          const ineg = unknownIndex[el.neg];
          if (ip >= 0) {
            A.add(ip, k, 1);
            A.add(k, ip, 1);
          }
          if (ineg >= 0) {
            A.add(ineg, k, -1);
            A.add(k, ineg, -1);
          }
          rhs[k] = el.voltage;
          break;
        }
        case 'nonlinear': {
          const vd = v[el.a] - v[el.b];
          const g = Math.max(el.model.conductance(vd), 1e-12);
          const ieq = el.model.current(vd) - g * vd;
          stampG(A, el.a, el.b, g);
          stampI(rhs, el.a, el.b, ieq);
          break;
        }
      }
    }

    try {
      x = solveLinearSystem(A, rhs);
    } catch (err) {
      if (err instanceof SingularMatrixError) {
        status = 'singular';
        break;
      }
      throw err;
    }

    // New node voltages from the solution vector.
    const vNew = new Float64Array(N);
    for (let i = 0; i < N; i++) vNew[i] = unknownIndex[i] >= 0 ? x[unknownIndex[i]] : 0;

    if (!nonlinear.length) {
      v.set(vNew);
      break;
    }

    // Damping: limit the voltage change across any nonlinear element.
    let worst = 0;
    for (const el of nonlinear) {
      const dOld = v[el.a] - v[el.b];
      const dNew = vNew[el.a] - vNew[el.b];
      worst = Math.max(worst, Math.abs(dNew - dOld));
    }
    const alpha = worst > maxStep ? maxStep / worst : 1;
    let maxDelta = 0;
    for (let i = 0; i < N; i++) {
      const d = (vNew[i] - v[i]) * alpha;
      maxDelta = Math.max(maxDelta, Math.abs(d));
      v[i] += d;
    }
    if (alpha === 1 && maxDelta < vTol * (1 + maxAbs(v))) break;
    if (iterations === maxIter) status = 'not-converged';
  }

  if (status === 'singular') {
    v.fill(0);
  }

  // Branch currents.
  const currents = new Map<string, number>();
  for (const el of elements) currents.set(el.id, status === 'singular' ? 0 : branchCurrent(el, v, x, vsIndex));

  return { status, iterations: Math.min(iterations, maxIter), nodeVoltages: v, nodeGroup, currents };
}

function maxAbs(a: Float64Array): number {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i]));
  return m;
}

function branchCurrent(el: NetElement, v: Float64Array, x: Float64Array, vsIndex: Map<string, number>): number {
  switch (el.kind) {
    case 'resistor':
      return (v[el.a] - v[el.b]) / el.resistance;
    case 'isource':
      return el.current;
    case 'vsource':
      return x[vsIndex.get(el.id)!];
    case 'nonlinear':
      return el.model.current(v[el.a] - v[el.b]);
  }
}
