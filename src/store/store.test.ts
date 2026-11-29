import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { useEditor } from './editorStore';
import { deleteExperiment, getExperiment, listExperiments, loadAutosave, saveAutosave, saveExperiment } from './persistence';
import { parseExperimentFile, toExperimentFile } from '../circuit/serialize';
import { CircuitBuilder } from '../circuit/factory';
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
