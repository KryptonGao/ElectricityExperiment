import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { useEditor } from './editorStore';
import { JUNCTION_TERMINAL, JUNCTION_TYPE } from '../circuit/components/junction';
import { CircuitBuilder } from '../circuit/factory';
import { terminalRefPosition, wirePolyline } from '../circuit/geometry';
import { parseExperimentFile, toExperimentFile } from '../circuit/serialize';
import { simulate } from '../circuit/simulate';
import type { CircuitDoc, Point, WireAttachment } from '../circuit/types';
import { findCrossings, isOrthogonal, orthogonalize, rerouteStart, simplifyPolyline } from '../circuit/wireGeometry';
import { dissolveJunction, drawWireSegment, isDanglingEnd, rerouteMovedWires, translateWire, wiresAt } from './wireOps';

beforeEach(() => useEditor.getState().newExperiment());

const point = (x: number, y: number): WireAttachment => ({ kind: 'point', at: { x, y } });
const editor = () => useEditor.getState();
const junctions = (doc: CircuitDoc) => doc.components.filter((comp) => comp.type === JUNCTION_TYPE);
const polyline = (doc: CircuitDoc, id: string) => wirePolyline(doc, doc.wires.find((wire) => wire.id === id)!)!;

/** Electrical topology only: which node pairs are joined by wires (ids sorted, geometry ignored). */
function topology(doc: CircuitDoc) {
  return doc.wires.map((wire) => [`${wire.from.componentId}:${wire.from.terminalId}`, `${wire.to.componentId}:${wire.to.terminalId}`].sort().join('—')).sort();
}

describe('continuous drawing', () => {
  it('draws free segments as one wire with loose ends, one undo step per segment', () => {
    const first = editor().drawWireSegment(point(0, 0), point(100, 0));
    expect(first.next?.kind).toBe('terminal');
    const second = editor().drawWireSegment(first.next!, point(100, 80));
    const { doc } = editor();
    expect(doc.wires).toHaveLength(1);
    expect(second.wireId).toBe(doc.wires[0].id);
    expect(polyline(doc, doc.wires[0].id)).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }]);
    expect(junctions(doc)).toHaveLength(2);
    expect(junctions(doc).every((node) => isDanglingEnd(doc, node.id))).toBe(true);

    editor().undo();
    expect(editor().doc.wires).toHaveLength(1);
    expect(polyline(editor().doc, editor().doc.wires[0].id)).toHaveLength(2);
    editor().undo();
    expect(editor().doc.wires).toHaveLength(0);
    expect(editor().doc.components).toHaveLength(0);
  });

  it('extends a loose end later and keeps the wire colour', () => {
    const { next } = editor().drawWireSegment(point(0, 0), point(60, 0));
    const wireId = editor().doc.wires[0].id;
    editor().setWireColor(wireId, 'green');
    editor().drawWireSegment(next!, point(60, 60));
    const { doc } = editor();
    expect(doc.wires).toEqual([expect.objectContaining({ id: wireId, color: 'green', points: [{ x: 60, y: 0 }] })]);
  });

  it('commits orthogonal legs as bends and ignores zero-length segments', () => {
    expect(editor().drawWireSegment(point(0, 0), point(0, 0)).wireId).toBeNull();
    editor().drawWireSegment(point(0, 0), point(80, 60), [{ x: 80, y: 0 }]);
    const wire = editor().doc.wires[0];
    expect(wire.points).toEqual([{ x: 80, y: 0 }]);
    expect(isOrthogonal(polyline(editor().doc, wire.id))).toBe(true);
  });

  it('continues from the branch node after ending a segment on a wire', () => {
    const b = new CircuitBuilder();
    const left = b.add('resistor', {}, -200, 0);
    const right = b.add('resistor', {}, 200, 0);
    const trunk = b.wire(left, 'b', right, 'a');
    editor().loadDoc(b.doc, { id: null, name: 't' });
    const result = editor().drawWireSegment(point(0, -100), { kind: 'wire', wireId: trunk, at: { x: 0, y: 0 } });
    const node = junctions(editor().doc).find((comp) => wiresAt(editor().doc, comp.id).length === 3)!;
    expect(node).toMatchObject({ x: 0, y: 0, params: { automatic: true } });
    expect(result.next).toEqual({ kind: 'terminal', ref: { componentId: node.id, terminalId: JUNCTION_TERMINAL } });
  });

  it('continues along the merged wire when a segment ends on another loose end', () => {
    const a = drawWireSegment(editor().doc, point(0, 0), point(100, 0));
    const b = drawWireSegment(a.doc, point(100, 100), point(200, 100));
    const loose = junctions(b.doc).find((comp) => comp.x === 100 && comp.y === 0)!;
    const joined = drawWireSegment(b.doc, { kind: 'terminal', ref: { componentId: junctions(b.doc).find((c) => c.x === 100 && c.y === 100)!.id, terminalId: JUNCTION_TERMINAL } }, { kind: 'terminal', ref: { componentId: loose.id, terminalId: JUNCTION_TERMINAL } });
    expect(joined.doc.wires).toHaveLength(1);
    expect(junctions(joined.doc)).toHaveLength(2);
    expect(joined.next).toMatchObject({ kind: 'wire', at: { x: 100, y: 0 } });
  });

  it('branches into the second half of a wire that was just split by the segment start', () => {
    const b = new CircuitBuilder();
    const left = b.add('resistor', {}, -200, 0);
    const right = b.add('resistor', {}, 200, 0);
    const trunk = b.wire(left, 'b', right, 'a', [{ x: -100, y: 0 }, { x: -100, y: 100 }, { x: 100, y: 100 }, { x: 100, y: 0 }]);
    const result = drawWireSegment(b.doc, { kind: 'wire', wireId: trunk, at: { x: -100, y: 50 } }, { kind: 'wire', wireId: trunk, at: { x: 100, y: 50 } });
    expect(result.wireId).not.toBeNull();
    const nodes = junctions(result.doc);
    expect(nodes.map((node) => [node.x, node.y])).toEqual([[-100, 50], [100, 50]]);
    expect(nodes.every((node) => wiresAt(result.doc, node.id).length === 3)).toBe(true);
  });
});

describe('network connections', () => {
  function crossingDoc() {
    const b = new CircuitBuilder();
    const battery = b.add('battery', { voltage: 3 }, -300, 0);
    const lamp = b.add('resistor', { resistance: 10 }, 300, 0);
    const top = b.add('resistor', { resistance: 10 }, 0, -200, 90);
    const bottom = b.add('resistor', { resistance: 10 }, 0, 200, 90);
    const horizontal = b.wire(battery, 'pos', lamp, 'a');
    const vertical = b.wire(top, 'b', bottom, 'a');
    b.wire(lamp, 'b', battery, 'neg', [{ x: 360, y: 120 }, { x: -360, y: 120 }]);
    const ret = b.wire(bottom, 'b', battery, 'neg', [{ x: 0, y: 300 }, { x: -380, y: 300 }, { x: -380, y: 140 }]);
    return { doc: b.doc, horizontal, vertical, top, bottom, ret };
  }

  it('never connects crossings by itself and can join / disconnect them on request', () => {
    const { doc, horizontal, vertical, ret } = crossingDoc();
    editor().loadDoc(doc, { id: null, name: 'x' });
    const paths = doc.wires.map((wire) => ({ id: wire.id, pts: wirePolyline(doc, wire)! }));
    expect(findCrossings(paths).map((c) => c.at)).toContainEqual({ x: 0, y: 0 });
    expect(simulate(doc).wireCurrents[ret]).toBeCloseTo(0);

    editor().joinWiresAt(horizontal, vertical, { x: 0, y: 0 });
    const joined = editor().doc;
    const node = junctions(joined)[0];
    expect(wiresAt(joined, node.id)).toHaveLength(4);
    expect(Math.abs(simulate(joined).wireCurrents[ret])).toBeCloseTo(0.3, 2);

    editor().dissolveJunction(node.id);
    const apart = editor().doc;
    expect(junctions(apart)).toHaveLength(0);
    expect(simulate(apart).wireCurrents[ret]).toBeCloseTo(0);
    expect(topology(apart)).toEqual(topology(doc));
    // the routes still cross at the same place, still insulated
    expect(polyline(apart, horizontal)).toEqual(polyline(doc, horizontal));
    editor().undo();
    expect(editor().doc).toBe(joined);
  });

  it('pairs a connected crossing straight through even when wires were added in another order', () => {
    const { doc, horizontal, vertical } = crossingDoc();
    const result = drawWireSegment(doc, { kind: 'wire', wireId: vertical, at: { x: 0, y: -50 } }, { kind: 'wire', wireId: horizontal, at: { x: 0, y: 0 } });
    const node = junctions(result.doc).find((comp) => comp.x === 0 && comp.y === 0)!;
    expect(wiresAt(result.doc, node.id)).toHaveLength(3);
    expect(dissolveJunction(result.doc, node.id)).toBe(result.doc); // a T junction cannot be "disconnected"
  });

  it('tidies a branch node after deleting the branch but keeps loose user wires', () => {
    const { doc, horizontal } = crossingDoc();
    editor().loadDoc(doc, { id: null, name: 'x' });
    const branch = editor().drawWireSegment({ kind: 'wire', wireId: horizontal, at: { x: -100, y: 0 } }, point(-100, -80));
    expect(junctions(editor().doc)).toHaveLength(2);
    // deleting the wire the loose branch hangs from keeps the branch itself
    const pieces = wiresAt(editor().doc, junctions(editor().doc).find((comp) => comp.y === 0)!.id).filter((wire) => wire.id !== branch.wireId);
    editor().removeWire(pieces[0].id);
    // the branch node is no longer needed and merges away, but the loose branch survives
    const after = editor().doc;
    expect(junctions(after)).toHaveLength(1);
    expect(isDanglingEnd(after, junctions(after)[0].id)).toBe(true);
    expect(junctions(after)[0]).toMatchObject({ x: -100, y: -80 });
    editor().undo();
    editor().removeWire(branch.wireId!);
    expect(editor().doc.wires).toEqual(doc.wires);
    expect(junctions(editor().doc)).toHaveLength(0);
  });

  it('connects a loose end by dropping it on a terminal and removes the loose node', () => {
    const b = new CircuitBuilder();
    const battery = b.add('battery', { voltage: 3 }, -200, 0);
    const load = b.add('resistor', { resistance: 10 }, 200, 0);
    b.wire(load, 'b', battery, 'neg', [{ x: 260, y: 100 }, { x: -260, y: 100 }]);
    editor().loadDoc(b.doc, { id: null, name: 'x' });
    editor().drawWireSegment({ kind: 'terminal', ref: { componentId: battery, terminalId: 'pos' } }, point(0, -60));
    const loose = junctions(editor().doc)[0];
    expect(simulate(editor().doc).wireCurrents[editor().doc.wires[1].id]).toBeCloseTo(0);
    editor().attachDanglingEnd(loose.id, { kind: 'terminal', ref: { componentId: load, terminalId: 'a' } });
    const { doc } = editor();
    expect(junctions(doc)).toHaveLength(0);
    expect(Math.abs(simulate(doc).wireCurrents[doc.wires[1].id])).toBeCloseTo(0.3, 2);
  });

  it('merges two wires through a node on request and splits a wire at its middle', () => {
    editor().drawWireSegment(point(0, 0), point(200, 0));
    const wireId = editor().doc.wires[0].id;
    editor().splitWire(wireId);
    const node = junctions(editor().doc).find((comp) => comp.params.automatic === false)!;
    expect(node).toMatchObject({ x: 100, y: 0 });
    expect(editor().doc.wires).toHaveLength(2);
    editor().dissolveJunction(node.id);
    expect(editor().doc.wires).toHaveLength(1);
    expect(editor().doc.components.some((comp) => comp.id === node.id)).toBe(false);
  });
});

describe('route editing keeps topology', () => {
  function lDoc() {
    const b = new CircuitBuilder();
    const a = b.add('resistor', {}, 0, 0);
    const c = b.add('resistor', {}, 300, 200, 90);
    const wire = b.wire(a, 'b', c, 'a', [{ x: 300, y: 0 }]);
    return { doc: b.doc, a, c, wire };
  }

  it('orthogonalizes, straightens and cleans routes without touching connections', () => {
    const { doc, wire } = lDoc();
    editor().loadDoc(doc, { id: null, name: 'x' });
    editor().setWirePoints(wire, [{ x: 150, y: 40 }, { x: 150, y: 40 }, { x: 300, y: 80 }]);
    const reference = topology(editor().doc);
    editor().orthogonalizeWire(wire);
    expect(isOrthogonal(polyline(editor().doc, wire))).toBe(true);
    editor().setWirePoints(wire, [{ x: 100, y: 0 }, { x: 200, y: 0 }, { x: 300, y: 0 }]);
    editor().simplifyWire(wire);
    expect(editor().doc.wires[0].points).toEqual([{ x: 300, y: 0 }]);
    editor().translateWire(wire, { x: 0, y: 40 });
    expect(topology(editor().doc)).toEqual(reference);
    expect(simplifyPolyline([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 5, y: 5 }, { x: 10, y: 10 }])).toEqual([{ x: 0, y: 0 }, { x: 10, y: 10 }]);
  });

  it('keeps an L route orthogonal when a component moves, without drift over a long drag', () => {
    const { doc, a, wire } = lDoc();
    editor().loadDoc(doc, { id: null, name: 'x' });
    editor().beginTransaction();
    for (let step = 1; step <= 6; step++) editor().moveComponent(a, -step * 7, step * 13);
    editor().commitTransaction();
    const moved = editor().doc;
    expect(isOrthogonal(polyline(moved, wire))).toBe(true);
    const direct = rerouteMovedWires(doc, { ...doc, components: doc.components.map((c) => (c.id === a ? { ...c, x: -42, y: 78 } : c)) }, [a]);
    expect(moved.wires[0].points).toEqual(direct.wires[0].points);
    expect(editor().past).toHaveLength(1);
  });

  it('turns a straight orthogonal wire into a Z route and translates routes moved as a whole', () => {
    expect(rerouteStart([{ x: 0, y: 0 }, { x: 200, y: 0 }], { x: 0, y: 60 })).toEqual([
      { x: 0, y: 60 }, { x: 100, y: 60 }, { x: 100, y: 0 }, { x: 200, y: 0 },
    ]);
    const b = new CircuitBuilder();
    const r = b.add('resistor', {}, 0, 0);
    const loop = b.wire(r, 'a', r, 'b', [{ x: -60, y: 80 }, { x: 60, y: 80 }]);
    const shifted = rerouteMovedWires(b.doc, { ...b.doc, components: [{ ...b.doc.components[0], x: 20, y: 20 }] }, [r]);
    expect(shifted.wires.find((w) => w.id === loop)!.points).toEqual([{ x: -40, y: 100 }, { x: 80, y: 100 }]);
  });

  it('re-routes wires when a component rotates', () => {
    const b = new CircuitBuilder();
    const r = b.add('resistor', {}, 0, 0);
    const other = b.add('resistor', {}, 300, 200);
    b.wire(r, 'b', other, 'a', [{ x: 200, y: 0 }, { x: 200, y: 200 }]);
    editor().loadDoc(b.doc, { id: null, name: 'x' });
    editor().rotateComponent(r);
    const pts = polyline(editor().doc, editor().doc.wires[0].id);
    expect(pts[0]).toEqual(terminalRefPosition(editor().doc, editor().doc.wires[0].from));
    expect(isOrthogonal(pts)).toBe(true);
  });

  it('moves a whole wire: loose ends follow, fixed ends get perpendicular legs', () => {
    const b = new CircuitBuilder();
    const left = b.add('resistor', {}, -200, 0);
    const right = b.add('resistor', {}, 200, 0);
    const wire = b.wire(left, 'b', right, 'a');
    const fixed = translateWire(b.doc, wire, { x: 10, y: 60 });
    const pts = polyline(fixed, wire);
    expect(isOrthogonal(pts)).toBe(true);
    expect(pts.slice(1, -1).every((p: Point) => p.y === 60)).toBe(true);
    expect(topology(fixed)).toEqual(topology(b.doc));

    const loose = drawWireSegment(b.doc, point(0, 100), point(100, 100));
    const looseWire = loose.doc.wires[1].id;
    const moved = translateWire(loose.doc, looseWire, { x: 20, y: 20 });
    expect(polyline(moved, looseWire)).toEqual([{ x: 20, y: 120 }, { x: 120, y: 120 }]);
  });

  it('orthogonalizes alternating turns', () => {
    expect(orthogonalize([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 140, y: 60 }])).toEqual([
      { x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }, { x: 140, y: 60 },
    ]);
  });
});

describe('compatibility', () => {
  it('round-trips loose ends and branch nodes through the file format', () => {
    editor().drawWireSegment(point(0, 0), point(120, 0));
    const doc = editor().doc;
    const parsed = parseExperimentFile(JSON.stringify(toExperimentFile(doc, '悬空导线'))).doc;
    expect(parsed).toEqual(doc);
    expect(junctions(parsed).every((node) => isDanglingEnd(parsed, node.id))).toBe(true);
    // a lone loose wire does not disturb the solver
    expect(simulate(parsed).status).toBe('ok');
  });

  it('loads old archives with automatic junctions unchanged', () => {
    const b = new CircuitBuilder();
    const left = b.add('resistor', {}, -200, 0);
    const right = b.add('resistor', {}, 200, 0);
    const node = b.add(JUNCTION_TYPE, { automatic: true }, 0, 0);
    b.wire(left, 'b', node, JUNCTION_TERMINAL);
    b.wire(node, JUNCTION_TERMINAL, right, 'a');
    b.wire(node, JUNCTION_TERMINAL, left, 'a', [{ x: 0, y: 80 }]);
    const legacy = JSON.parse(JSON.stringify(b.doc));
    const parsed = parseExperimentFile(JSON.stringify(legacy)).doc;
    expect(parsed).toEqual(b.doc);
  });
});
