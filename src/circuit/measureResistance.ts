import { solveDC } from '../engine/mna';
import { elementNodes, isEnergizedSource, type NetElement } from '../engine/netlist';
import type { ResistanceMeasurement } from './definition';
import { DisjointSet } from './disjointSet';

export function createResistanceProbe(
  elements: NetElement[], nodeGroup: Int32Array, idealConductors: ReadonlySet<string>,
): (pos: number, com: number) => ResistanceMeasurement {
  const poweredGroups = new Set<number>();
  const elementsByGroup = new Map<number, NetElement[]>();
  for (const element of elements) {
    const group = nodeGroup[elementNodes(element)[0]];
    if (isEnergizedSource(element)) poweredGroups.add(group);
    let groupElements = elementsByGroup.get(group);
    if (!groupElements) elementsByGroup.set(group, groupElements = []);
    groupElements.push(element);
  }

  return (pos, com) => {
    if (poweredGroups.has(nodeGroup[pos]) || poweredGroups.has(nodeGroup[com])) return { kind: 'live' };
    if (nodeGroup[pos] !== nodeGroup[com]) return { kind: 'open' };
    const groupElements = elementsByGroup.get(nodeGroup[pos]) ?? [];
    const ideal = new DisjointSet();
    for (const element of groupElements) {
      if (element.kind === 'vsource' || idealConductors.has(element.id)) ideal.union(...elementNodes(element));
    }
    if (ideal.find(pos) === ideal.find(com)) return { kind: 'value', resistance: 0 };

    const nodes = new Map<number, number>();
    const alloc = (node: number) => {
      const root = ideal.find(node);
      let index = nodes.get(root);
      if (index === undefined) nodes.set(root, index = nodes.size);
      return index;
    };
    const positive = alloc(pos);
    const common = alloc(com);
    const passivePaths = new DisjointSet();
    const testElements: NetElement[] = [];
    for (const element of groupElements) {
      if (element.kind !== 'resistor' && element.kind !== 'nonlinear') continue;
      const start = alloc(element.a);
      const end = alloc(element.b);
      if (start === end) continue;
      const resistance = element.kind === 'resistor' ? element.resistance : 1 / Math.max(element.model.conductance(0), 1e-12);
      testElements.push({ kind: 'resistor', id: element.id, a: start, b: end, resistance });
      passivePaths.union(start, end);
    }
    if (passivePaths.find(positive) !== passivePaths.find(common)) return { kind: 'open' };

    testElements.push({ kind: 'isource', id: 'measurement', a: common, b: positive, current: 1 });
    const test = solveDC({ nodeCount: nodes.size, elements: testElements });
    const resistance = test.nodeVoltages[positive] - test.nodeVoltages[common];
    return test.status === 'ok' && Number.isFinite(resistance) && resistance > 0
      ? { kind: 'value', resistance }
      : { kind: 'unavailable' };
  };
}
