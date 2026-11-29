/**
 * Bridges the circuit document and the MNA engine:
 *   CircuitDoc → netlist (via component definitions) → solveDC → per-component analysis.
 *
 * Pure function: no React, no store, no DOM. The UI only consumes the result.
 */

import { solveDC, type SolveStatus } from '../engine/mna';
import { elementNodes, isEnergizedSource, type NetElement, type NonlinearModel } from '../engine/netlist';
import { R_IDEAL, type AnalyzeContext, type ComponentAnalysis, type ComponentDefinition, type Fault, type StampContext } from './definition';
import { DisjointSet } from './disjointSet';
import { createResistanceProbe } from './measureResistance';
import { getDefinition } from './registry';
import { terminalKey, type CircuitDoc, type ComponentInstance, type Wire } from './types';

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

interface RegisteredComponent {
  comp: ComponentInstance;
  def: ComponentDefinition;
}

interface TestSupply {
  pos: number;
  neg: number;
  connect(): void;
}

function connectTestSupplies(elements: NetElement[], supplies: TestSupply[]) {
  if (!supplies.length) return;
  const networks = new DisjointSet();
  for (const element of elements) networks.union(...elementNodes(element));
  const live = new Set(elements.filter(isEnergizedSource).map((element) => networks.find(elementNodes(element)[0])));
  const candidates = supplies.map((supply) => ({
    supply, groups: [...new Set([networks.find(supply.pos), networks.find(supply.neg)])],
  })).filter(({ groups }) => groups.every((group) => !live.has(group)));
  const owners = new Map<number, number>();
  for (const { groups } of candidates) {
    for (const group of groups) owners.set(group, (owners.get(group) ?? 0) + 1);
  }
  for (const { supply, groups } of candidates) {
    if (groups.every((group) => owners.get(group) === 1)) supply.connect();
  }
}

function stampCircuit(components: RegisteredComponent[], wires: Wire[], activated: ReadonlySet<string>) {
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
  const testSupplies: TestSupply[] = [];
  const ideal = new DisjointSet();
  const idealConductors = new Set<string>();
  const terminalNode = (comp: ComponentInstance, terminalId: string) => {
    const node = nodeOf.get(terminalKey({ componentId: comp.id, terminalId }));
    if (node === undefined) throw new Error(`${comp.type} has no terminal "${terminalId}"`);
    return node;
  };

  // Terminal nodes first so wires can reference them.
  for (const { comp, def } of components) {
    for (const t of def.terminals) alloc(terminalKey({ componentId: comp.id, terminalId: t.id }));
  }

  for (const { comp, def } of components) {
    const prefix = `${comp.id}/`;
    const ctx: StampContext = {
      activated: activated.has(comp.id),
      node: (terminalId) => terminalNode(comp, terminalId),
      internalNode: (name) => alloc(`${comp.id}#${name}`),
      resistor: (localId, a, b, resistance, opts) => {
        const id = prefix + localId;
        elements.push({ kind: 'resistor', id, a, b, resistance });
        if (opts?.ideal) {
          ideal.union(a, b);
          if (resistance === R_IDEAL) idealConductors.add(id);
        }
      },
      vsource: (localId, pos, neg, voltage) => {
        elements.push({ kind: 'vsource', id: prefix + localId, pos, neg, voltage });
      },
      testSupply: (localId, pos, neg, voltage, seriesResistance) => {
        testSupplies.push({
          pos, neg,
          connect() {
            const inner = ctx.internalNode(`${localId}-positive`);
            ctx.vsource(localId, inner, neg, voltage);
            ctx.resistor(`${localId}-limiter`, inner, pos, seriesResistance);
          },
        });
      },
      nonlinear: (localId, a, b, model: NonlinearModel) => {
        elements.push({ kind: 'nonlinear', id: prefix + localId, a, b, model });
      },
    };
    def.stamp(comp, ctx);
  }

  const wireCount = new Map<string, number>();
  const validWires = wires.filter((w) => {
    const a = nodeOf.get(terminalKey(w.from));
    const b = nodeOf.get(terminalKey(w.to));
    return a !== undefined && b !== undefined && a !== b;
  });
  for (const w of validWires) {
    const a = nodeOf.get(terminalKey(w.from))!;
    const b = nodeOf.get(terminalKey(w.to))!;
    const id = `wire/${w.id}`;
    elements.push({ kind: 'resistor', id, a, b, resistance: R_IDEAL });
    ideal.union(a, b);
    idealConductors.add(id);
    for (const k of [terminalKey(w.from), terminalKey(w.to)]) wireCount.set(k, (wireCount.get(k) ?? 0) + 1);
  }
  connectTestSupplies(elements, testSupplies);
  return { nodeCount, elements, terminalNode, ideal, idealConductors, validWires, wireCount };
}

export function simulate(doc: CircuitDoc): SimulationResult {
  const components = doc.components.flatMap((comp) => {
    const def = getDefinition(comp.type);
    return def ? [{ comp, def }] : [];
  });
  const controls = components.filter(({ def }) => def.activateWhen !== undefined);
  let circuit = stampCircuit(components, doc.wires, new Set());
  let sol = solveDC(circuit);
  const voltage = (comp: ComponentInstance, first: string, second: string) => {
    const firstNode = circuit.terminalNode(comp, first);
    const secondNode = circuit.terminalNode(comp, second);
    return sol.nodeGroup[firstNode] === sol.nodeGroup[secondNode] ? sol.nodeVoltages[firstNode] - sol.nodeVoltages[secondNode] : 0;
  };
  let configuration = '0'.repeat(controls.length);
  const visited = new Set([configuration]);
  const maxPasses = Math.max(32, 2 * controls.length + 1);
  let unsettled = false;
  for (let pass = 1; controls.length > 0 && sol.status !== 'singular'; pass++) {
    const activated = new Set<string>();
    for (const { comp, def } of controls) {
      if (def.activateWhen!(comp, { voltage: (first, second) => voltage(comp, first, second) })) activated.add(comp.id);
    }
    const next = controls.map(({ comp }) => activated.has(comp.id) ? '1' : '0').join('');
    if (next === configuration) break;
    if (visited.has(next) || pass === maxPasses) {
      unsettled = true;
      break;
    }
    visited.add(next);
    configuration = next;
    circuit = stampCircuit(components, doc.wires, activated);
    sol = solveDC(circuit);
  }

  const { nodeCount, elements, terminalNode, ideal, idealConductors, validWires, wireCount } = circuit;
  let resistanceProbe: ReturnType<typeof createResistanceProbe> | undefined;
  const results: Record<string, ComponentAnalysis> = {};
  const faults: Fault[] = [];
  const newlyDamaged: string[] = [];
  const protectiveTrips: string[] = [];

  for (const { comp, def } of components) {
    const prefix = `${comp.id}/`;
    const tn = (t: string) => terminalNode(comp, t);
    const ctx: AnalyzeContext = {
      solveStatus: sol.status,
      measureResistance: (t1, t2) => {
        resistanceProbe ??= createResistanceProbe(elements, sol.nodeGroup, idealConductors);
        return resistanceProbe(tn(t1), tn(t2));
      },
      current: (localId) => sol.currents.get(prefix + localId) ?? 0,
      hasElement: (localId) => sol.currents.has(prefix + localId),
      voltage: (t1, t2) => voltage(comp, t1, t2),
      wireCount: (t) => wireCount.get(terminalKey({ componentId: comp.id, terminalId: t })) ?? 0,
      shorted: (t1, t2) => ideal.find(tn(t1)) === ideal.find(tn(t2)),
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

  if (unsettled) {
    faults.push({ code: 'relay-feedback', severity: 'warning', message: '继电器反馈导致触点无法稳定，显示最后一次求解的触点位置。' });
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
    status: unsettled ? 'not-converged' : sol.status,
    iterations: sol.iterations,
    components: results,
    wireCurrents,
    faults,
    newlyDamaged: protectiveTrips.length ? protectiveTrips : newlyDamaged,
    stats: { nodes: nodeCount, elements: elements.length },
  };
}
