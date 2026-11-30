import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { useEditor } from './editorStore';
import { deleteExperiment, getExperiment, listExperiments, loadAutosave, saveAutosave, saveExperiment } from './persistence';
import { parseExperimentFile, toExperimentFile } from '../circuit/serialize';
import { CircuitBuilder } from '../circuit/factory';
import { JUNCTION_TERMINAL, JUNCTION_TYPE } from '../circuit/components/junction';
import { getDefinition } from '../circuit/registry';

beforeEach(() => useEditor.getState().newExperiment());

describe('editor store', () => {
  it('undo / redo component edits', () => {
    const s = useEditor.getState();
    const id = s.addComponent('resistor', 100, 100);
    useEditor.getState().setParam(id, 'resistance', 47);
    expect(useEditor.getState().doc.components[0].params.resistance).toBe(47);
    useEditor.getState().undo();
    expect(useEditor.getState().doc.components[0].params.resistance).toBe(10);
    useEditor.getState().undo();
    expect(useEditor.getState().doc.components).toHaveLength(0);
    expect(useEditor.getState().selection).toBeNull();
    useEditor.getState().redo();
    useEditor.getState().redo();
    expect(useEditor.getState().doc.components[0].params.resistance).toBe(47);
  });

  it('a drag transaction is a single undo step', () => {
    const id = useEditor.getState().addComponent('lamp', 0, 0);
    const s = useEditor.getState();
    s.beginTransaction();
    for (let i = 1; i <= 10; i++) useEditor.getState().moveComponent(id, i * 20, 0);
    useEditor.getState().commitTransaction();
    expect(useEditor.getState().doc.components[0].x).toBe(200);
    expect(useEditor.getState().past).toHaveLength(2);
    useEditor.getState().undo();
    expect(useEditor.getState().doc.components[0].x).toBe(0);
  });

  it('empty transaction adds no history', () => {
    useEditor.getState().addComponent('lamp', 0, 0);
    useEditor.getState().beginTransaction();
    useEditor.getState().commitTransaction();
    expect(useEditor.getState().past).toHaveLength(1);
  });

  it('deleting a component removes its wires', () => {
    const s = useEditor.getState();
    const a = s.addComponent('battery', 0, 0);
    const b = useEditor.getState().addComponent('lamp', 200, 0);
    useEditor.getState().addWire({ componentId: a, terminalId: 'pos' }, { componentId: b, terminalId: 'a' });
    expect(useEditor.getState().doc.wires).toHaveLength(1);
    expect(useEditor.getState().doc.wires[0].color).toBe('red');
    useEditor.getState().removeComponent(b);
    expect(useEditor.getState().doc.wires).toHaveLength(0);
  });

  it('branches a bent wire in one undo step and preserves its route and color', () => {
    const editor = useEditor.getState();
    const source = editor.addComponent('battery', -240, -60);
    const load = editor.addComponent('resistor', 240, 60);
    const branchLoad = editor.addComponent('resistor', 220, 180);
    const from = { componentId: source, terminalId: 'pos' };
    const to = { componentId: load, terminalId: 'a' };
    const branchFrom = { componentId: branchLoad, terminalId: 'a' };
    const route = [{ x: -40, y: -60 }, { x: 0, y: 60 }, { x: 100, y: 60 }];
    const originalWire = editor.addWire(from, to, route)!;
    editor.setWireColor(originalWire, 'green');
    const original = useEditor.getState().doc;
    const historyLength = useEditor.getState().past.length;

    const branchPoints = [{ x: 60, y: 140 }];
    const branch = editor.connectToWire(branchFrom, originalWire, { x: 42, y: 64 }, branchPoints);
    const connected = useEditor.getState().doc;
    const junction = connected.components.find((comp) => comp.type === JUNCTION_TYPE)!;
    const node = { componentId: junction.id, terminalId: JUNCTION_TERMINAL };
    expect(junction).toMatchObject({ x: 42, y: 60, params: { automatic: true } });
    expect(connected.wires).toMatchObject([
      { id: originalWire, from, to: node, points: route.slice(0, 2), color: 'green' },
      { from: node, to, points: route.slice(2), color: 'green' },
      { id: branch, from: branchFrom, to: node, points: branchPoints },
    ]);
    expect(useEditor.getState().past).toHaveLength(historyLength + 1);
    expect(parseExperimentFile(JSON.stringify(toExperimentFile(connected, '分支实验'))).doc).toEqual(connected);

    editor.undo();
    expect(useEditor.getState().doc).toBe(original);
    editor.redo();
    expect(useEditor.getState().doc).toBe(connected);
    editor.select({ kind: 'component', id: junction.id });
    editor.removeWire(branch!);
    expect(useEditor.getState().doc).toEqual(original);
    expect(useEditor.getState().selection).toBeNull();
    editor.undo();
    expect(useEditor.getState().doc).toBe(connected);
    editor.removeComponent(junction.id);
    expect(useEditor.getState().doc.wires).toHaveLength(0);
  });

  it('inserts a junction at an existing bend without duplicating the bend or a terminal', () => {
    const editor = useEditor.getState();
    const source = editor.addComponent(JUNCTION_TYPE, 0, 0);
    const load = editor.addComponent('resistor', 180, 0);
    const from = { componentId: source, terminalId: JUNCTION_TERMINAL };
    const to = { componentId: load, terminalId: 'a' };
    const bend = { x: 60, y: 40 };
    const wireId = editor.addWire(from, to, [bend])!;
    const original = useEditor.getState().doc;

    editor.insertJunction(wireId, { x: 0, y: 0 });
    expect(editor.connectToWire(from, wireId, { x: 0, y: 0 })).toBeNull();
    expect(useEditor.getState().doc).toBe(original);

    editor.insertJunction(wireId, bend);
    const { doc, selection } = useEditor.getState();
    const junction = doc.components[2];
    const node = { componentId: junction.id, terminalId: JUNCTION_TERMINAL };
    expect(junction).toMatchObject({ type: JUNCTION_TYPE, params: { automatic: false }, ...bend });
    expect(selection).toEqual({ kind: 'component', id: junction.id });
    expect(doc.wires).toMatchObject([{ from, to: node, points: [] }, { from: node, to, points: [] }]);
    const branch = editor.addWire(node, { componentId: load, terminalId: 'b' });
    editor.removeWire(branch!);
    expect(useEditor.getState().doc).toEqual(doc);
  });

  it('joins a crossing only on request and keeps a node with three or more legs', () => {
    const editor = useEditor.getState();
    const left = { componentId: editor.addComponent('resistor', -240, 0), terminalId: 'b' };
    const right = { componentId: editor.addComponent('resistor', 240, 0), terminalId: 'a' };
    const top = { componentId: editor.addComponent('resistor', -60, -180), terminalId: 'b' };
    const bottom = { componentId: editor.addComponent('resistor', 60, 180), terminalId: 'a' };
    const extra = { componentId: editor.addComponent('resistor', -240, 180), terminalId: 'b' };
    const horizontal = editor.addWire(left, right)!;
    const vertical = editor.addWire(top, bottom)!;
    const original = useEditor.getState().doc;
    editor.joinWiresAt(horizontal, vertical, { x: 10, y: 0 });
    expect(useEditor.getState().doc).toBe(original);

    editor.joinWiresAt(horizontal, vertical, { x: 0, y: 0 });
    const connected = useEditor.getState().doc;
    const junction = connected.components.find((comp) => comp.type === JUNCTION_TYPE)!;
    const node = { componentId: junction.id, terminalId: JUNCTION_TERMINAL };
    expect(connected.wires).toMatchObject([{ from: left, to: node }, { from: node, to: right }, { from: top, to: node }, { from: node, to: bottom }]);
    const continuation = connected.wires[3];
    editor.addWire(extra, node);
    expect(useEditor.getState().doc.wires).toHaveLength(5);
    editor.removeComponent(extra.componentId);
    editor.removeWire(vertical);
    expect(useEditor.getState().doc.components).toContain(junction);
    expect(useEditor.getState().doc.wires).toHaveLength(3);
    editor.removeWire(continuation.id);
    expect(useEditor.getState().doc.components).not.toContain(junction);
    expect(useEditor.getState().doc.wires).toEqual([original.wires[0]]);
  });

  it('merges outgoing legs in route order without discarding the turn or retained color', () => {
    const editor = useEditor.getState();
    const left = { componentId: editor.addComponent('resistor', -240, 0), terminalId: 'b' };
    const right = { componentId: editor.addComponent('resistor', 240, 0), terminalId: 'a' };
    const bottom = { componentId: editor.addComponent('resistor', 60, 180), terminalId: 'a' };
    const turn = { x: 0, y: 20 };
    const tailBend = { x: 80, y: 20 };
    const original = editor.addWire(left, right, [turn, tailBend])!;
    editor.setWireColor(original, 'green');
    const branchRoute = [{ x: 0, y: 60 }, { x: -40, y: 120 }];
    editor.addWireBetween({ kind: 'wire', wireId: original, at: turn }, { kind: 'terminal', ref: bottom }, branchRoute);
    const continuation = useEditor.getState().doc.wires[1];

    editor.removeWire(original);
    expect(useEditor.getState().doc.wires).toEqual([
      { ...continuation, from: bottom, to: right, points: [...branchRoute].reverse().concat(turn, tailBend), color: 'green' },
    ]);
  });

  it('keeps a branch as a dangling wire after removing a component, then merges once it is deleted', () => {
    const editor = useEditor.getState();
    const removed = editor.addComponent('resistor', 0, 0);
    const left = { componentId: editor.addComponent('resistor', -240, 120), terminalId: 'b' };
    const right = { componentId: editor.addComponent('resistor', 240, 120), terminalId: 'a' };
    const stub = editor.addWire({ componentId: removed, terminalId: 'a' }, { componentId: removed, terminalId: 'b' })!;
    const trunk = editor.addWire(left, right)!;
    const originalTrunk = useEditor.getState().doc.wires[1];
    editor.addWireBetween({ kind: 'wire', wireId: stub, at: { x: 0, y: 0 } }, { kind: 'wire', wireId: trunk, at: { x: 0, y: 120 } });
    const branched = useEditor.getState().doc;
    expect(branched.wires).toHaveLength(5);

    editor.removeComponent(removed);
    const kept = useEditor.getState().doc;
    // the user-drawn branch survives with a loose end; the trunk keeps its branch node
    expect(kept.components.filter((comp) => comp.type === JUNCTION_TYPE)).toHaveLength(2);
    expect(kept.wires).toHaveLength(3);
    const branch = kept.wires.find((wire) => wire.from.componentId !== left.componentId && wire.to.componentId !== right.componentId)!;
    editor.removeWire(branch.id);
    expect(useEditor.getState().doc.components).toHaveLength(2);
    expect(useEditor.getState().doc.wires).toEqual([originalTrunk]);
    editor.undo();
    editor.undo();
    expect(useEditor.getState().doc).toBe(branched);
  });

  it('meter range switching rewires the positive terminal', () => {
    const s = useEditor.getState();
    const e = s.addComponent('battery', 0, 0);
    const m = useEditor.getState().addComponent('ammeter', 200, 0);
    useEditor.getState().addWire({ componentId: e, terminalId: 'pos' }, { componentId: m, terminalId: '0.6' });
    useEditor.getState().switchMeterRange(m, '0.6', '3');
    expect(useEditor.getState().doc.wires[0].to.terminalId).toBe('3');
  });
});

describe('persistence (IndexedDB)', () => {
  it('saves, lists, loads and deletes experiments', async () => {
    const b = new CircuitBuilder();
    b.add('battery');
    const rec = await saveExperiment({ name: '串联电路', doc: b.doc });
    const again = await saveExperiment({ id: rec.id, name: '串联电路 v2', doc: b.doc });
    expect(again.id).toBe(rec.id);
    expect(again.createdAt).toBe(rec.createdAt);
    const list = await listExperiments();
    expect(list.map((r) => r.name)).toContain('串联电路 v2');
    expect((await getExperiment(rec.id))?.doc.components).toHaveLength(1);
    await deleteExperiment(rec.id);
    expect(await getExperiment(rec.id)).toBeUndefined();
  });

  it('autosave round-trip', async () => {
    const b = new CircuitBuilder();
    b.add('lamp');
    await saveAutosave(b.doc, null, 'draft');
    const a = await loadAutosave();
    expect(a?.name).toBe('draft');
    expect(a?.doc.components[0].type).toBe('lamp');
  });
});

describe('import / export', () => {
  it('round-trips through the file format', () => {
    const b = new CircuitBuilder();
    const e = b.add('battery');
    const l = b.add('lamp', { ratedVoltage: 3.8 });
    b.wire(e, 'pos', l, 'a', [{ x: 40, y: -40 }]);
    const text = JSON.stringify(toExperimentFile(b.doc, '测试'));
    const { name, doc } = parseExperimentFile(text);
    expect(name).toBe('测试');
    expect(doc).toEqual(b.doc);
  });

  it('保留扩展元件的接线、档位、示波刻度和锁定状态', () => {
    const builder = new CircuitBuilder();
    builder.add('spdt', { position: 2 });
    builder.add('dpdt', { position: 2 });
    builder.add('resistanceBox', { thousands: 1, ones: 7 });
    builder.add('led', { forwardVoltage: 2.2 });
    builder.add('buzzer', { ratedVoltage: 3 });
    builder.add('oscilloscope', { voltsPerDiv: 0.5, secondsPerDiv: 1 });
    builder.add('fuse', { ratedCurrent: 0.4 });
    builder.add('circuitBreaker', { ratedCurrent: 0.6 });
    builder.add('motor', { ratedVoltage: 6, ratedCurrent: 0.4, load: 75 });
    builder.add('heater', { resistance: 20 });
    builder.add('electromagnet', { turns: 150, coilResistance: 20, ironCore: false });
    builder.add('bell', { ratedVoltage: 4.5 });
    builder.add('resistanceWire', { material: 'copper', length: 2, area: 0.3 });
    const components = builder.doc.components;
    for (const [index, comp] of components.entries()) {
      comp.rotation = 90;
      if (comp.type === 'fuse' || comp.type === 'circuitBreaker') comp.damaged = true;
      const next = components[(index + 1) % components.length];
      const to = getDefinition(next.type)!.terminals[0].id;
      for (const terminal of getDefinition(comp.type)!.terminals) builder.wire(comp.id, terminal.id, next.id, to);
    }
    const file = JSON.stringify(toExperimentFile(builder.doc, '接线实验'));
    expect(parseExperimentFile(file).doc).toEqual(builder.doc);
  });

  it('rejects garbage and drops dangling wires', () => {
    expect(() => parseExperimentFile('nope')).toThrow();
    expect(() => parseExperimentFile(JSON.stringify({ version: 1, components: [{ id: 'x', type: 'warp-drive' }], wires: [] }))).toThrow();
    const { doc } = parseExperimentFile(
      JSON.stringify({
        version: 1,
        components: [{ id: 'l', type: 'lamp', x: 0, y: 0, rotation: 45, params: { ratedVoltage: 'high' } }],
        wires: [{ id: 'w', from: { componentId: 'l', terminalId: 'a' }, to: { componentId: 'ghost', terminalId: 'a' }, points: [] }],
      }),
    );
    expect(doc.wires).toHaveLength(0);
    expect(doc.components[0].rotation).toBe(0);
    expect(doc.components[0].params.ratedVoltage).toBe(2.5);
  });
});
