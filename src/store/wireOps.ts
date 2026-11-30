/**
 * Wire-network editing: continuous drawing, dangling ends, branch / crossing nodes and route clean-up.
 *
 * Electrical topology lives only in each wire's `from` / `to` node references. Every operation that
 * merely reshapes a route (bends, straightening, moving) leaves those references untouched, so it can
 * never connect or disconnect anything.
 */
import { JUNCTION_TYPE } from '../circuit/components/junction';
import { createWire, defaultWireColor } from '../circuit/factory';
import { pointsCoincide, projectOntoPolyline, terminalRefPosition, wirePolyline } from '../circuit/geometry';
import type { CircuitDoc, ComponentInstance, Point, TerminalRef, Wire, WireAttachment, WireColor, WireEnd } from '../circuit/types';
import { axisOf, orthogonalize, rerouteEnd, rerouteStart, simplifyPolyline } from '../circuit/wireGeometry';
import { mergeAtJunction, pruneAutomaticJunctions, reconnectWireEnd, resolveAttachment } from './docOps';

export function isJunction(comp: ComponentInstance | undefined): comp is ComponentInstance {
  return comp?.type === JUNCTION_TYPE;
}

export function wiresAt(doc: CircuitDoc, componentId: string): Wire[] {
  return doc.wires.filter((wire) => wire.from.componentId === componentId || wire.to.componentId === componentId);
}

/** An automatic node with exactly one wire: the loose end of a wire that is not connected yet. */
export function isDanglingEnd(doc: CircuitDoc, componentId: string): boolean {
  const comp = doc.components.find((item) => item.id === componentId);
  return isJunction(comp) && comp.params.automatic === true && wiresAt(doc, componentId).length === 1;
}

function sameRef(a: TerminalRef, b: TerminalRef) {
  return a.componentId === b.componentId && a.terminalId === b.terminalId;
}

/** Finds the wire whose route passes through `at` (used after merges renamed or removed a wire). */
function wireThrough(doc: CircuitDoc, at: Point, prefer?: string): Wire | undefined {
  let best: Wire | undefined;
  let bestDistance = 1e-6;
  for (const wire of doc.wires) {
    const pts = wirePolyline(doc, wire);
    const projection = pts && projectOntoPolyline(pts, at);
    if (!projection) continue;
    const distance = projection.distanceSquared - (wire.id === prefer ? 1e-9 : 0);
    if (distance <= bestDistance) {
      best = wire;
      bestDistance = distance;
    }
  }
  return best;
}

/** After `before` → `after` split wires, re-aims a wire attachment at whichever piece now holds its point. */
function retarget(before: CircuitDoc, after: CircuitDoc, attachment: WireAttachment): WireAttachment {
  if (attachment.kind !== 'wire' || before === after) return attachment;
  if (after.wires.some((wire) => wire.id === attachment.wireId)) {
    const original = before.wires.find((wire) => wire.id === attachment.wireId);
    const now = after.wires.find((wire) => wire.id === attachment.wireId);
    if (original === now) return attachment;
  }
  const known = new Set(before.wires.map((wire) => wire.id));
  const candidates = after.wires.filter((wire) => wire.id === attachment.wireId || !known.has(wire.id));
  let best: { id: string; d: number } | null = null;
  for (const wire of candidates) {
    const pts = wirePolyline(after, wire);
    const projection = pts && projectOntoPolyline(pts, attachment.at);
    if (projection && projection.distanceSquared < (best?.d ?? Infinity)) best = { id: wire.id, d: projection.distanceSquared };
  }
  return best ? { ...attachment, wireId: best.id } : attachment;
}

function attachmentColor(doc: CircuitDoc, attachment: WireAttachment, node: TerminalRef): WireColor {
  if (attachment.kind === 'wire') return doc.wires.find((wire) => wire.id === attachment.wireId)?.color ?? 'blue';
  const comp = doc.components.find((item) => item.id === node.componentId);
  if (isJunction(comp)) {
    // continuing a loose end keeps the colour of the wire being extended
    const attached = wiresAt(doc, comp.id);
    if (attached.length === 1) return attached[0].color;
  }
  return defaultWireColor(node, doc);
}

export interface SegmentResult {
  doc: CircuitDoc;
  /** The wire that now contains the new segment (it may have been merged into the wire it extends). */
  wireId: string | null;
  /** Where to continue drawing from: the node at the end of the segment, or the wire passing through it. */
  next: WireAttachment | null;
}

/**
 * Commits one drawn segment from `from` to `to` through optional bends.
 * Free points become dangling end nodes; points on a wire become branch nodes. Extending a dangling
 * end merges the two pieces back into a single wire, so a continuously drawn route stays one wire.
 */
export function drawWireSegment(
  doc: CircuitDoc,
  from: WireAttachment,
  to: WireAttachment,
  points: Point[] = [],
  color?: WireColor,
): SegmentResult {
  const fail = { doc, wireId: null, next: null };
  if (from.kind === 'point' && to.kind === 'point' && !points.length && pointsCoincide(from.at, to.at)) return fail;
  const start = resolveAttachment(doc, from);
  if (!start) return fail;
  const finish = resolveAttachment(start.doc, retarget(doc, start.doc, to));
  if (!finish || sameRef(start.node, finish.node)) return fail;
  const a = terminalRefPosition(finish.doc, start.node)!;
  const b = terminalRefPosition(finish.doc, finish.node)!;
  const bends = simplifyPolyline([a, ...points, b]).slice(1, -1);
  if (!bends.length && pointsCoincide(a, b)) return fail;

  const wire = createWire(finish.doc, start.node, finish.node, bends, color ?? attachmentColor(doc, from, start.node));
  const added = { ...finish.doc, wires: [...finish.doc.wires, wire] };
  const pruned = pruneAutomaticJunctions(added, [start.node.componentId, finish.node.componentId]);

  const probe = bends[0] ?? b;
  const mid = { x: (a.x + probe.x) / 2, y: (a.y + probe.y) / 2 };
  const holder = pruned.wires.some((item) => item.id === wire.id) ? wire.id : wireThrough(pruned, mid)?.id ?? null;
  const endStill = pruned.components.some((comp) => comp.id === finish.node.componentId);
  const through = endStill ? null : wireThrough(pruned, b, holder ?? undefined);
  const next: WireAttachment | null = endStill ? { kind: 'terminal', ref: finish.node } : through ? { kind: 'wire', wireId: through.id, at: b } : null;
  return { doc: pruned, wireId: holder, next };
}

/** Straight-through pairs of the wires meeting at a node, most opposite directions first. */
function pairStraightThrough(doc: CircuitDoc, junction: ComponentInstance, wires: Wire[]): [Wire, Wire][] | null {
  const direction = (wire: Wire) => {
    const pts = wirePolyline(doc, wire)!;
    const ordered = wire.from.componentId === junction.id ? pts : [...pts].reverse();
    const next = ordered.find((p) => !pointsCoincide(p, junction)) ?? ordered[1];
    const dx = next.x - junction.x;
    const dy = next.y - junction.y;
    const length = Math.hypot(dx, dy) || 1;
    return { x: dx / length, y: dy / length };
  };
  const left = wires.map((wire) => ({ wire, dir: direction(wire) }));
  const pairs: [Wire, Wire][] = [];
  while (left.length >= 2) {
    let best: [number, number] | null = null;
    let bestDot = Infinity;
    for (let i = 0; i < left.length; i++)
      for (let j = i + 1; j < left.length; j++) {
        const dot = left[i].dir.x * left[j].dir.x + left[i].dir.y * left[j].dir.y;
        if (dot < bestDot) {
          bestDot = dot;
          best = [i, j];
        }
      }
    const [i, j] = best!;
    pairs.push([left[i].wire, left[j].wire]);
    left.splice(j, 1);
    left.splice(i, 1);
  }
  return left.length ? null : pairs;
}

/**
 * Dissolves a node: two wires are merged into one; four or more (an even number) are paired straight
 * through, which turns a connected crossing back into an insulated one. Returns the doc unchanged if
 * the node cannot be dissolved.
 */
export function dissolveJunction(doc: CircuitDoc, junctionId: string): CircuitDoc {
  const junction = doc.components.find((comp) => comp.id === junctionId);
  if (!isJunction(junction)) return doc;
  const attached = wiresAt(doc, junctionId);
  if (attached.length < 2 || attached.length % 2) return doc;
  const pairs = pairStraightThrough(doc, junction, attached);
  if (!pairs) return doc;
  const merged = new Map<string, Wire>();
  for (const [first, second] of pairs) {
    const wire = mergeAtJunction(doc, first, second, junctionId, junction);
    if (!wire) return doc;
    merged.set(first.id, wire);
  }
  const wires = doc.wires.flatMap((wire) => (merged.has(wire.id) ? [merged.get(wire.id)!] : attached.includes(wire) ? [] : [wire]));
  const others = new Set(pairs.flatMap(([a, b]) => [a, b]).flatMap((wire) => [wire.from.componentId, wire.to.componentId]));
  others.delete(junctionId);
  return pruneAutomaticJunctions({ ...doc, wires, components: doc.components.filter((comp) => comp.id !== junctionId) }, others);
}

/** Connects a dangling end node to a terminal, node or wire; the loose end node disappears. */
export function attachDanglingEnd(doc: CircuitDoc, nodeId: string, attachment: WireAttachment): { doc: CircuitDoc; id: string | null } {
  if (!isDanglingEnd(doc, nodeId) || attachment.kind === 'point') return { doc, id: null };
  if (attachment.kind === 'terminal' && attachment.ref.componentId === nodeId) return { doc, id: null };
  const [wire] = wiresAt(doc, nodeId);
  const end: WireEnd = wire.from.componentId === nodeId ? 'from' : 'to';
  return reconnectWireEnd(doc, wire.id, end, attachment);
}

function withPoints(doc: CircuitDoc, id: string, edit: (pts: Point[]) => Point[]): CircuitDoc {
  const wire = doc.wires.find((item) => item.id === id);
  const pts = wire && wirePolyline(doc, wire);
  if (!wire || !pts) return doc;
  const next = edit(pts).slice(1, -1);
  if (next.length === wire.points.length && next.every((p, i) => pointsCoincide(p, wire.points[i]))) return doc;
  return { ...doc, wires: doc.wires.map((item) => (item.id === id ? { ...item, points: next } : item)) };
}

export function orthogonalizeWire(doc: CircuitDoc, id: string): CircuitDoc {
  return withPoints(doc, id, orthogonalize);
}

export function simplifyWire(doc: CircuitDoc, id: string): CircuitDoc {
  return withPoints(doc, id, (pts) => simplifyPolyline(pts));
}

/**
 * Re-routes wires whose end nodes moved between `base` and `next` (moving or rotating components or
 * nodes). Routes are rebuilt from `base`, so a long drag never accumulates drift:
 * - both ends moved by the same offset → the whole route is translated;
 * - otherwise each moved end keeps its first leg horizontal / vertical where it was.
 */
export function rerouteMovedWires(base: CircuitDoc, next: CircuitDoc, componentIds: Iterable<string>): CircuitDoc {
  const moved = new Set(componentIds);
  if (!moved.size) return next;
  const baseWires = new Map(base.wires.map((wire) => [wire.id, wire]));
  let changed = false;
  const wires = next.wires.map((wire) => {
    if (!moved.has(wire.from.componentId) && !moved.has(wire.to.componentId)) return wire;
    const original = baseWires.get(wire.id);
    if (!original || !sameRef(original.from, wire.from) || !sameRef(original.to, wire.to)) return wire;
    const a0 = terminalRefPosition(base, original.from);
    const b0 = terminalRefPosition(base, original.to);
    const a1 = terminalRefPosition(next, wire.from);
    const b1 = terminalRefPosition(next, wire.to);
    if (!a0 || !b0 || !a1 || !b1) return wire;
    const da = { x: a1.x - a0.x, y: a1.y - a0.y };
    const db = { x: b1.x - b0.x, y: b1.y - b0.y };
    let points: Point[];
    if (!da.x && !da.y && !db.x && !db.y) points = original.points;
    else if (Math.abs(da.x - db.x) < 1e-9 && Math.abs(da.y - db.y) < 1e-9) points = original.points.map((p) => ({ x: p.x + da.x, y: p.y + da.y }));
    else {
      let pts: Point[] = [a0, ...original.points, b0];
      if (da.x || da.y) pts = rerouteStart(pts, a1);
      if (db.x || db.y) pts = rerouteEnd(pts, b1);
      points = pts.slice(1, -1);
    }
    if (points.length === wire.points.length && points.every((p, i) => pointsCoincide(p, wire.points[i]))) return wire;
    changed = true;
    return { ...wire, points };
  });
  return changed ? { ...next, wires } : next;
}

/** Orthogonal legs joining a fixed end to its shifted neighbour, leaving the end perpendicular to `axis`. */
function joinLegs(fixed: Point, shifted: Point, axis: 'h' | 'v' | null): Point[] {
  if (!axis || pointsCoincide(fixed, shifted)) return [];
  return [axis === 'h' ? { x: fixed.x, y: shifted.y } : { x: shifted.x, y: fixed.y }];
}

/**
 * Moves a whole wire by `delta` (relative to `base`). Its bends move; loose ends move with it; ends
 * on terminals or shared nodes stay put and are joined to the moved route by perpendicular legs, so
 * an orthogonal wire stays orthogonal.
 */
export function translateWire(base: CircuitDoc, id: string, delta: Point): CircuitDoc {
  const wire = base.wires.find((item) => item.id === id);
  const pts = wire && wirePolyline(base, wire);
  if (!wire || !pts || (!delta.x && !delta.y)) return base;
  const shift = (p: Point) => ({ x: p.x + delta.x, y: p.y + delta.y });
  const freeFrom = isDanglingEnd(base, wire.from.componentId);
  const freeTo = isDanglingEnd(base, wire.to.componentId);
  const first = pts[0];
  const last = pts[pts.length - 1];
  const moved = pts.map(shift);
  const head = freeFrom ? [] : [first, ...joinLegs(first, moved[0], axisOf(first, pts[1]))];
  const tail = freeTo ? [] : [...joinLegs(last, moved[moved.length - 1], axisOf(last, pts[pts.length - 2])).reverse(), last];
  const route = simplifyPolyline([...head, ...moved, ...tail]);
  const moveNode = (comp: ComponentInstance) =>
    (freeFrom && comp.id === wire.from.componentId) || (freeTo && comp.id === wire.to.componentId) ? { ...comp, ...shift(comp) } : comp;
  return {
    ...base,
    components: freeFrom || freeTo ? base.components.map(moveNode) : base.components,
    wires: base.wires.map((item) => (item.id === id ? { ...item, points: route.slice(1, -1) } : item)),
  };
}

/** Splits a wire at its midpoint with a kept (manual) node. */
export function splitWireMiddle(doc: CircuitDoc, id: string): Point | null {
  const wire = doc.wires.find((item) => item.id === id);
  const pts = wire && wirePolyline(doc, wire);
  if (!pts) return null;
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  let walked = 0;
  for (let i = 1; i < pts.length; i++) {
    const length = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    if (walked + length >= total / 2 && length > 0) {
      const t = (total / 2 - walked) / length;
      return { x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t };
    }
    walked += length;
  }
  return null;
}
