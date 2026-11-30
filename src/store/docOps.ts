/**
 * Pure, immutable document operations. The store composes these with history.
 */
import { JUNCTION_TERMINAL, JUNCTION_TYPE } from '../circuit/components/junction';
import { createComponent, createWire } from '../circuit/factory';
import { pointsCoincide, projectOntoPolyline, terminalRefPosition, wirePolyline } from '../circuit/geometry';
import type { CircuitDoc, ParamValue, Point, Rotation, TerminalRef, Wire, WireAttachment, WireColor, WireEnd } from '../circuit/types';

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
  const comp = doc.components.find((item) => item.id === id);
  if (!comp || comp.type === JUNCTION_TYPE) return doc;
  return {
    ...doc,
    components: doc.components.map((c) =>
      c.id === id ? { ...c, rotation: (((c.rotation + delta) % 360) + 360) % 360 as Rotation } : c,
    ),
  };
}

export function removeComponents(doc: CircuitDoc, ids: string[]): CircuitDoc {
  const set = new Set(ids);
  const components = doc.components.filter((comp) => !set.has(comp.id));
  if (components.length === doc.components.length) return doc;
  const removed = doc.wires.filter((wire) => set.has(wire.from.componentId) || set.has(wire.to.componentId));
  return removeWires({ ...doc, components }, removed.map((wire) => wire.id));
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
  if (sameRef(from, to) || !terminalRefPosition(doc, from) || !terminalRefPosition(doc, to)) return { doc, id: null };
  const w = createWire(doc, from, to, points);
  return { doc: { ...doc, wires: [...doc.wires, w] }, id: w.id };
}

export function locateWireSplit(doc: CircuitDoc, wireId: string, at: Point) {
  const wire = doc.wires.find((item) => item.id === wireId);
  if (!wire) return null;
  const polyline = wirePolyline(doc, wire);
  if (!polyline) return null;
  const projection = projectOntoPolyline(polyline, at);
  if (!projection) return null;
  const { point, segmentIndex } = projection;
  const endpoint = pointsCoincide(point, polyline[0]) ? wire.from
    : pointsCoincide(point, polyline[polyline.length - 1]) ? wire.to : undefined;
  return { wire, point, segmentIndex, endpoint };
}

type WireSplit = NonNullable<ReturnType<typeof locateWireSplit>>;

function splitAt(doc: CircuitDoc, location: WireSplit, automatic: boolean, shared?: TerminalRef): { doc: CircuitDoc; node: TerminalRef } {
  const { wire, point, segmentIndex, endpoint } = location;
  if (endpoint) return { doc, node: endpoint };

  const junction = shared ? null : createComponent(doc, JUNCTION_TYPE, point.x, point.y, { automatic });
  const node = junction ? { componentId: junction.id, terminalId: JUNCTION_TERMINAL } : shared!;
  let beforeEnd = segmentIndex;
  let afterStart = segmentIndex;
  while (beforeEnd > 0 && pointsCoincide(wire.points[beforeEnd - 1], point)) beforeEnd--;
  while (afterStart < wire.points.length && pointsCoincide(wire.points[afterStart], point)) afterStart++;
  const before = { ...wire, to: node, points: wire.points.slice(0, beforeEnd) };
  const after = createWire(doc, node, wire.to, wire.points.slice(afterStart), wire.color);
  const wires = doc.wires.slice();
  wires.splice(wires.indexOf(wire), 1, before, after);
  return { doc: { ...doc, components: junction ? [...doc.components, junction] : doc.components, wires }, node };
}

export function splitWireAt(doc: CircuitDoc, wireId: string, at: Point): { doc: CircuitDoc; node: TerminalRef | null } {
  const location = locateWireSplit(doc, wireId, at);
  return location ? splitAt(doc, location, false) : { doc, node: null };
}

export function joinWiresAt(doc: CircuitDoc, firstId: string, secondId: string, at: Point): { doc: CircuitDoc; node: TerminalRef | null } {
  if (firstId === secondId) return { doc, node: null };
  const first = locateWireSplit(doc, firstId, at);
  const second = locateWireSplit(doc, secondId, at);
  if (!first || !second || !pointsCoincide(first.point, at) || !pointsCoincide(second.point, at) || (first.endpoint && second.endpoint)) {
    return { doc, node: null };
  }
  const split = splitAt(doc, first, true, second.endpoint);
  return splitAt(split.doc, second, true, split.node);
}

export function resolveAttachment(doc: CircuitDoc, attachment: WireAttachment): { doc: CircuitDoc; node: TerminalRef } | null {
  if (attachment.kind === 'terminal') return terminalRefPosition(doc, attachment.ref) ? { doc, node: attachment.ref } : null;
  if (attachment.kind === 'point') {
    // A free end: an automatic node that lives as long as at least one wire uses it.
    const junction = createComponent(doc, JUNCTION_TYPE, attachment.at.x, attachment.at.y, { automatic: true });
    return { doc: { ...doc, components: [...doc.components, junction] }, node: { componentId: junction.id, terminalId: JUNCTION_TERMINAL } };
  }
  const location = locateWireSplit(doc, attachment.wireId, attachment.at);
  return location ? splitAt(doc, location, true) : null;
}

export function addWireBetween(doc: CircuitDoc, from: WireAttachment, to: WireAttachment, points: Point[] = []): { doc: CircuitDoc; id: string | null } {
  if (from.kind === 'wire' && to.kind === 'wire') {
    if (from.wireId === to.wireId) return { doc, id: null };
    if (!points.length && pointsCoincide(from.at, to.at)) {
      const joined = joinWiresAt(doc, from.wireId, to.wireId, from.at);
      return { doc: joined.doc, id: joined.node ? from.wireId : null };
    }
  }
  const start = resolveAttachment(doc, from);
  const finish = start && resolveAttachment(start.doc, to);
  if (!start || !finish || sameRef(start.node, finish.node)) return { doc, id: null };
  return addWire(finish.doc, start.node, finish.node, points);
}

export function reconnectWireEnd(doc: CircuitDoc, wireId: string, end: WireEnd, attachment: WireAttachment): { doc: CircuitDoc; id: string | null } {
  const wire = doc.wires.find((item) => item.id === wireId);
  if (!wire || (attachment.kind === 'wire' && attachment.wireId === wireId)) return { doc, id: null };
  const target = resolveAttachment(doc, attachment);
  if (!target || sameRef(wire.from, target.node) || sameRef(wire.to, target.node)) return { doc, id: null };
  const wires = target.doc.wires.map((item) => item.id === wireId ? { ...item, [end]: target.node } : item);
  return { doc: pruneAutomaticJunctions({ ...target.doc, wires }, [wire[end].componentId]), id: wireId };
}

export function mergeAtJunction(doc: CircuitDoc, first: Wire, second: Wire, junctionId: string, position: Point): Wire | null {
  const [head, tail] = first.to.componentId === junctionId ? [first, second] : [second, first];
  const reverseHead = head.from.componentId === junctionId;
  const reverseTail = tail.to.componentId === junctionId;
  const from = reverseHead ? head.to : head.from;
  const to = reverseTail ? tail.from : tail.to;
  if (from.componentId === junctionId || to.componentId === junctionId || sameRef(from, to)) return null;
  const before = reverseHead ? [...head.points].reverse() : head.points;
  const after = reverseTail ? [...tail.points].reverse() : tail.points;
  const previous = before[before.length - 1] ?? terminalRefPosition(doc, from);
  const next = after[0] ?? terminalRefPosition(doc, to);
  const projection = previous && next && projectOntoPolyline([previous, next], position);
  const bend = projection && pointsCoincide(projection.point, position) ? [] : [{ x: position.x, y: position.y }];
  return { ...first, from, to, points: [...before, ...bend, ...after] };
}

/**
 * Tidies automatic nodes after an edit:
 * - no wire left → the node is removed;
 * - two wires → they are merged back into one wire through a bend (when that is possible);
 * - one wire → the node stays as a dangling end, so user-drawn loose wires are never deleted;
 * - three or more → it is a real branch node and stays.
 * Nodes placed by the user (automatic = false) are never touched.
 */
export function pruneAutomaticJunctions(doc: CircuitDoc, affected: Iterable<string>): CircuitDoc {
  let next = doc;
  for (const id of new Set(affected)) {
    const junction = next.components.find((comp) => comp.id === id);
    if (junction?.type !== JUNCTION_TYPE || junction.params.automatic !== true) continue;
    const attached = next.wires.filter((wire) => wire.from.componentId === id || wire.to.componentId === id);
    if (attached.length === 1 || attached.length >= 3) continue;
    if (attached.length === 0) {
      next = { ...next, components: next.components.filter((comp) => comp.id !== id) };
      continue;
    }
    const merged = mergeAtJunction(next, attached[0], attached[1], id, junction);
    if (!merged) continue;
    const wires = next.wires.flatMap((wire) => (!attached.includes(wire) ? [wire] : merged.id === wire.id ? [merged] : []));
    next = { ...next, wires, components: next.components.filter((comp) => comp.id !== id) };
  }
  return next;
}

export function removeWires(doc: CircuitDoc, ids: string[]): CircuitDoc {
  const set = new Set(ids);
  const removed = doc.wires.filter((wire) => set.has(wire.id));
  if (!removed.length) return doc;
  const wires = doc.wires.filter((wire) => !set.has(wire.id));
  return pruneAutomaticJunctions({ ...doc, wires }, removed.flatMap((wire) => [wire.from.componentId, wire.to.componentId]));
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
