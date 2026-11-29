/**
 * Pure, immutable document operations. The store composes these with history.
 */
import { createComponent, createWire } from '../circuit/factory';
import type { CircuitDoc, ParamValue, Point, Rotation, TerminalRef, WireColor } from '../circuit/types';

export function addComponent(doc: CircuitDoc, type: string, x: number, y: number): { doc: CircuitDoc; id: string } {
  const c = createComponent(doc, type, x, y);
  return { doc: { ...doc, components: [...doc.components, c] }, id: c.id };
}

export function moveComponent(doc: CircuitDoc, id: string, x: number, y: number): CircuitDoc {
  const c = doc.components.find((c) => c.id === id);
  if (!c || (c.x === x && c.y === y)) return doc;
  return { ...doc, components: doc.components.map((c) => (c.id === id ? { ...c, x, y } : c)) };
}

export function rotateComponent(doc: CircuitDoc, id: string, delta: 90 | -90 = 90): CircuitDoc {
  return {
    ...doc,
    components: doc.components.map((c) =>
      c.id === id ? { ...c, rotation: (((c.rotation + delta) % 360) + 360) % 360 as Rotation } : c,
    ),
  };
}

export function removeComponents(doc: CircuitDoc, ids: string[]): CircuitDoc {
  const set = new Set(ids);
  return {
    ...doc,
    components: doc.components.filter((c) => !set.has(c.id)),
    wires: doc.wires.filter((w) => !set.has(w.from.componentId) && !set.has(w.to.componentId)),
  };
}

export function setParam(doc: CircuitDoc, id: string, key: string, value: ParamValue): CircuitDoc {
  const c = doc.components.find((c) => c.id === id);
  if (!c || c.params[key] === value) return doc;
  return {
    ...doc,
    components: doc.components.map((c) => (c.id === id ? { ...c, params: { ...c.params, [key]: value } } : c)),
  };
}

export function setLabel(doc: CircuitDoc, id: string, label: string): CircuitDoc {
  return { ...doc, components: doc.components.map((c) => (c.id === id ? { ...c, label } : c)) };
}

export function setDamaged(doc: CircuitDoc, ids: string[], damaged: boolean): CircuitDoc {
  const set = new Set(ids);
  return {
    ...doc,
    components: doc.components.map((c) => (set.has(c.id) ? { ...c, damaged: damaged || undefined } : c)),
  };
}

function sameRef(a: TerminalRef, b: TerminalRef) {
  return a.componentId === b.componentId && a.terminalId === b.terminalId;
}

export function addWire(
  doc: CircuitDoc,
  from: TerminalRef,
  to: TerminalRef,
  points: Point[] = [],
): { doc: CircuitDoc; id: string | null } {
  if (sameRef(from, to)) return { doc, id: null };
  const w = createWire(doc, from, to, points);
  return { doc: { ...doc, wires: [...doc.wires, w] }, id: w.id };
}

export function removeWires(doc: CircuitDoc, ids: string[]): CircuitDoc {
  const set = new Set(ids);
  return { ...doc, wires: doc.wires.filter((w) => !set.has(w.id)) };
}

export function setWirePoints(doc: CircuitDoc, id: string, points: Point[]): CircuitDoc {
  return { ...doc, wires: doc.wires.map((w) => (w.id === id ? { ...w, points } : w)) };
}

export function setWireColor(doc: CircuitDoc, id: string, color: WireColor): CircuitDoc {
  return { ...doc, wires: doc.wires.map((w) => (w.id === id ? { ...w, color } : w)) };
}

/** Moves every wire end attached to `from` onto terminal `to` of the same component. */
export function moveWireEnds(doc: CircuitDoc, componentId: string, from: string, to: string): CircuitDoc {
  const fix = (r: TerminalRef) => (r.componentId === componentId && r.terminalId === from ? { componentId, terminalId: to } : r);
  return { ...doc, wires: doc.wires.map((w) => ({ ...w, from: fix(w.from), to: fix(w.to) })) };
}
