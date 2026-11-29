/**
 * Bridges the circuit document and the MNA engine:
 *   CircuitDoc → netlist (via component definitions) → solveDC → per-component analysis.
 *
 * Pure function: no React, no store, no DOM. The UI only consumes the result.
 */

import { solveDC, type SolveStatus } from '../engine/mna';
import type { NetElement, NonlinearModel } from '../engine/netlist';
import { R_IDEAL, type AnalyzeContext, type ComponentAnalysis, type Fault, type StampContext } from './definition';
import { getDefinition } from './registry';
import { terminalKey, type CircuitDoc } from './types';

export interface SimulationResult {
  status: SolveStatus;
  iterations: number;
  components: Record<string, ComponentAnalysis>;
  /** Current through each wire, positive from `wire.from` to `wire.to`. */
  wireCurrents: Record<string, number>;
  faults: Fault[];
  /** Components whose analysis requested latching damage. */
  newlyDamaged: string[];
  stats: { nodes: number; elements: number };
}

class DisjointSet {
  private parent = new Map<string, string>();
  find(x: string): string {
    let root = x;
    for (let p = this.parent.get(root); p !== undefined; p = this.parent.get(root)) root = p;
    // Path compression.
    while (x !== root) {
      const next = this.parent.get(x)!;
      this.parent.set(x, root);
      x = next;
    }
    return root;
  }
  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

export function simulate(doc: CircuitDoc): SimulationResult {
  const nodeOf = new Map<string, number>(); // terminal key / internal key → node
  let nodeCount = 0;
  const alloc = (key: string) => {
    let n = nodeOf.get(key);
    if (n === undefined) {
      n = nodeCount++;
      nodeOf.set(key, n);
    }
    return n;
  };

  const elements: NetElement[] = [];
  const ideal = new DisjointSet();
  const nodeKey = (n: number) => `n${n}`;
  const components = doc.components.filter((c) => getDefinition(c.type));

  // Terminal nodes first so wires can reference them.
  for (const comp of components) {
    for (const t of getDefinition(comp.type)!.terminals) alloc(terminalKey({ componentId: comp.id, terminalId: t.id }));
  }

  for (const comp of components) {
    const def = getDefinition(comp.type)!;
    const prefix = `${comp.id}/`;
    const ctx: StampContext = {
      node: (terminalId) => {
        const n = nodeOf.get(terminalKey({ componentId: comp.id, terminalId }));
        if (n === undefined) throw new Error(`${comp.type} has no terminal "${terminalId}"`);
        return n;
      },
      internalNode: (name) => alloc(`${comp.id}#${name}`),
      resistor: (localId, a, b, resistance, opts) => {
        elements.push({ kind: 'resistor', id: prefix + localId, a, b, resistance });
        if (opts?.ideal) ideal.union(nodeKey(a), nodeKey(b));
      },
      vsource: (localId, pos, neg, voltage) => {
        elements.push({ kind: 'vsource', id: prefix + localId, pos, neg, voltage });
      },
      nonlinear: (localId, a, b, model: NonlinearModel) => {
        elements.push({ kind: 'nonlinear', id: prefix + localId, a, b, model });
      },
    };
    def.stamp(comp, ctx);
  }

  const wireCount = new Map<string, number>();
  const validWires = doc.wires.filter((w) => {
    const a = nodeOf.get(terminalKey(w.from));
    const b = nodeOf.get(terminalKey(w.to));
    return a !== undefined && b !== undefined && a !== b;
  });
  for (const w of validWires) {
    const a = nodeOf.get(terminalKey(w.from))!;
    const b = nodeOf.get(terminalKey(w.to))!;
    elements.push({ kind: 'resistor', id: `wire/${w.id}`, a, b, resistance: R_IDEAL });
    ideal.union(nodeKey(a), nodeKey(b));
    for (const k of [terminalKey(w.from), terminalKey(w.to)]) wireCount.set(k, (wireCount.get(k) ?? 0) + 1);
  }

  const sol = solveDC({ nodeCount, elements });

  const results: Record<string, ComponentAnalysis> = {};
  const faults: Fault[] = [];
  const newlyDamaged: string[] = [];
  const protectiveTrips: string[] = [];

  for (const comp of components) {
    const def = getDefinition(comp.type)!;
    const prefix = `${comp.id}/`;
    const tn = (t: string) => {
      const n = nodeOf.get(terminalKey({ componentId: comp.id, terminalId: t }));
      if (n === undefined) throw new Error(`${comp.type} has no terminal "${t}"`);
      return n;
    };
    const ctx: AnalyzeContext = {
      current: (localId) => sol.currents.get(prefix + localId) ?? 0,
      hasElement: (localId) => sol.currents.has(prefix + localId),
      voltage: (t1, t2) => {
        const a = tn(t1);
        const b = tn(t2);
        return sol.nodeGroup[a] === sol.nodeGroup[b] ? sol.nodeVoltages[a] - sol.nodeVoltages[b] : 0;
      },
      wireCount: (t) => wireCount.get(terminalKey({ componentId: comp.id, terminalId: t })) ?? 0,
      shorted: (t1, t2) => ideal.find(nodeKey(tn(t1))) === ideal.find(nodeKey(tn(t2))),
      connected: (t1, t2) => sol.nodeGroup[tn(t1)] === sol.nodeGroup[tn(t2)],
    };
    const analysis = def.analyze(comp, ctx);
    results[comp.id] = analysis;
    faults.push(...analysis.faults);
    if (analysis.damage && !comp.damaged) {
      (def.latch?.protective ? protectiveTrips : newlyDamaged).push(comp.id);
    }
  }

  if (sol.status === 'singular') {
    faults.unshift({ code: 'solver-singular', severity: 'danger', message: '电路方程无解（可能存在理想电压源并联回路）。' });
  } else if (sol.status === 'not-converged') {
    faults.unshift({ code: 'solver-diverged', severity: 'warning', message: '非线性求解未完全收敛，读数可能不精确。' });
  }

  const wireCurrents: Record<string, number> = {};
  for (const w of validWires) {
    const i = sol.currents.get(`wire/${w.id}`) ?? 0;
    wireCurrents[w.id] = Math.abs(i) < 1e-12 ? 0 : i;
  }

  // Order faults: danger → warning → info.
  const rank = { danger: 0, warning: 1, info: 2 } as const;
  faults.sort((a, b) => rank[a.severity] - rank[b.severity]);

  return {
    status: sol.status,
    iterations: sol.iterations,
    components: results,
    wireCurrents,
    faults,
    newlyDamaged: protectiveTrips.length ? protectiveTrips : newlyDamaged,
    stats: { nodes: nodeCount, elements: elements.length },
  };
}
