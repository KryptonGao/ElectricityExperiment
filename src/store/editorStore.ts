import { create } from 'zustand';
import { emptyDoc, type CircuitDoc, type ParamValue, type Point, type TerminalRef, type WireAttachment, type WireColor, type WireEnd } from '../circuit/types';
import * as ops from './docOps';
import * as wireOps from './wireOps';
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../ui/canvas/snapEngine';

export type Selection = { kind: 'component'; id: string } | { kind: 'wire'; id: string } | null;
export type ViewMode = 'realistic' | 'schematic';
export type EditorTool = 'select' | 'wire';
/** straight: one straight leg per click; orthogonal: horizontal + vertical legs; free: any angle, no direction locks. */
export type WireDrawMode = 'straight' | 'orthogonal' | 'free';
export const WIRE_DRAW_MODES: WireDrawMode[] = ['straight', 'orthogonal', 'free'];

const SNAP_STORAGE_KEY = 'electricity-lab:snap-settings';

function loadSnapSettings(): SnapSettings {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(SNAP_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SNAP_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<SnapSettings>;
    const clean = { ...DEFAULT_SNAP_SETTINGS };
    for (const key of Object.keys(clean) as (keyof SnapSettings)[]) {
      if (typeof parsed[key] === typeof clean[key]) (clean as Record<string, unknown>)[key] = parsed[key];
    }
    clean.threshold = Math.min(40, Math.max(4, clean.threshold));
    clean.lengthStep = Math.min(200, Math.max(5, clean.lengthStep));
    clean.angleStep = [15, 30, 45, 90].includes(clean.angleStep) ? clean.angleStep : 45;
    return clean;
  } catch {
    return { ...DEFAULT_SNAP_SETTINGS };
  }
}

function storeSnapSettings(settings: SnapSettings) {
  try {
    localStorage.setItem(SNAP_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* storage unavailable: settings stay for this session */
  }
}

export type SidePanel = 'library' | 'properties' | 'assistant';
export type PanelVisibility = Record<SidePanel, boolean>;
const PANELS_STORAGE_KEY = 'electricity-lab:panels';

function loadPanels(): PanelVisibility {
  const panels: PanelVisibility = { library: true, properties: true, assistant: false };
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(PANELS_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<PanelVisibility>) : {};
    for (const key of Object.keys(panels) as SidePanel[]) if (typeof parsed[key] === 'boolean') panels[key] = parsed[key];
  } catch {
    /* unreadable: show both panels */
  }
  return panels;
}

function storePanels(panels: PanelVisibility) {
  try {
    localStorage.setItem(PANELS_STORAGE_KEY, JSON.stringify(panels));
  } catch {
    /* storage unavailable: visibility stays for this session */
  }
}

export interface Viewport {
  /** screen = world · zoom + offset */
  x: number;
  y: number;
  zoom: number;
}

export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 3;
const HISTORY_LIMIT = 200;

interface HistoryOpt {
  history?: boolean;
}

interface MoveOpt extends HistoryOpt {
  /** Re-route attached wires to keep their style (default true). Loose-end drags just stretch. */
  reroute?: boolean;
}

export interface EditorState {
  doc: CircuitDoc;
  experimentSession: number;
  past: CircuitDoc[];
  future: CircuitDoc[];
  /** Doc captured at the start of a drag; committed to history when the drag ends. */
  txnBase: CircuitDoc | null;
  selection: Selection;
  view: ViewMode;
  /** Grid snapping (mirrors snapSettings.grid; kept for the toolbar's grid button). */
  snap: boolean;
  snapSettings: SnapSettings;
  tool: EditorTool;
  wireMode: WireDrawMode;
  /** Colour for newly drawn wires; 'auto' follows the terminal polarity / the wire being extended. */
  drawColor: WireColor | 'auto';
  showCurrent: boolean;
  showLabels: boolean;
  buzzerMuted: boolean;
  /** Which floating side panels are shown over the canvas. */
  panels: PanelVisibility;
  /** Show voltage / current tags next to components on the canvas. */
  showProbes: boolean;
  viewport: Viewport;
  experiment: { id: string | null; name: string; dirty: boolean };

  // history
  beginTransaction(): void;
  commitTransaction(): void;
  undo(): void;
  redo(): void;

  // document
  addComponent(type: string, x: number, y: number): string;
  moveComponent(id: string, x: number, y: number, opt?: MoveOpt): void;
  rotateComponent(id: string, delta?: 90 | -90): void;
  removeSelection(): void;
  removeComponent(id: string): void;
  setParam(id: string, key: string, value: ParamValue, opt?: HistoryOpt): void;
  setLabel(id: string, label: string): void;
  repairComponent(id: string): void;
  latchDamage(ids: string[]): void;
  addWire(from: TerminalRef, to: TerminalRef, points?: Point[]): string | null;
  addWireBetween(from: WireAttachment, to: WireAttachment, points?: Point[]): string | null;
  connectToWire(from: TerminalRef, wireId: string, at: Point, points?: Point[]): string | null;
  reconnectWireEnd(wireId: string, end: WireEnd, attachment: WireAttachment): string | null;
  insertJunction(wireId: string, at: Point): void;
  joinWiresAt(firstId: string, secondId: string, at: Point): void;
  removeWire(id: string): void;
  setWirePoints(id: string, points: Point[], opt?: HistoryOpt): void;
  setWireColor(id: string, color: WireColor): void;
  switchMeterRange(componentId: string, from: string, to: string): void;
  /** Commits one drawn segment; returns where to continue drawing from. */
  drawWireSegment(from: WireAttachment, to: WireAttachment, points?: Point[]): { wireId: string | null; next: WireAttachment | null };
  translateWire(id: string, delta: Point): void;
  attachDanglingEnd(nodeId: string, attachment: WireAttachment): string | null;
  dissolveJunction(id: string): void;
  orthogonalizeWire(id: string): void;
  simplifyWire(id: string): void;
  splitWire(id: string): void;

  /** Replaces the whole doc as one undoable step (used by the AI assistant). */
  applyDoc(doc: CircuitDoc): void;

  // session
  loadDoc(doc: CircuitDoc, experiment: { id: string | null; name: string }): void;
  newExperiment(): void;
  markSaved(id: string, name: string): void;
  renameExperiment(name: string): void;

  // view
  select(sel: Selection): void;
  setView(v: ViewMode): void;
  toggleSnap(): void;
  setSnapSettings(patch: Partial<SnapSettings>): void;
  setTool(tool: EditorTool): void;
  setWireMode(mode: WireDrawMode): void;
  setDrawColor(color: WireColor | 'auto'): void;
  toggleCurrent(): void;
  toggleLabels(): void;
  toggleProbes(): void;
  toggleBuzzerMuted(): void;
  togglePanel(panel: SidePanel): void;
  setViewport(v: Viewport): void;
}

export const useEditor = create<EditorState>((set, get) => {
  /** Apply a doc transformation, optionally recording an undo step. */
  const apply = (fn: (d: CircuitDoc) => CircuitDoc, opt: HistoryOpt = {}) => {
    const { doc, past, txnBase } = get();
    const next = fn(doc);
    if (next === doc) return;
    const record = opt.history !== false && txnBase === null;
    set({
      doc: next,
      past: record ? [...past, doc].slice(-HISTORY_LIMIT) : past,
      future: record ? [] : get().future,
      experiment: { ...get().experiment, dirty: true },
    });
  };

  const applyWire = (edit: (doc: CircuitDoc) => { doc: CircuitDoc; id: string | null }) => {
    const { doc, id } = edit(get().doc);
    apply(() => doc);
    if (id) set({ selection: { kind: 'wire', id } });
    return id;
  };

  const applyJunction = (edit: (doc: CircuitDoc) => { doc: CircuitDoc; node: TerminalRef | null }) => {
    const original = get().doc;
    const { doc, node } = edit(original);
    if (!node || doc === original) return;
    apply(() => doc);
    set({ selection: { kind: 'component', id: node.componentId } });
  };

  const initialSnap = loadSnapSettings();

  return {
    doc: emptyDoc(),
    experimentSession: 0,
    past: [],
    future: [],
    txnBase: null,
    selection: null,
    view: 'realistic',
    snap: initialSnap.grid,
    snapSettings: initialSnap,
    tool: 'select',
    wireMode: 'straight',
    drawColor: 'auto',
    showCurrent: true,
    showLabels: true,
    showProbes: true,
    buzzerMuted: false,
    panels: loadPanels(),
    viewport: { x: 0, y: 0, zoom: 1 },
    experiment: { id: null, name: '未命名实验', dirty: false },

    beginTransaction() {
      if (get().txnBase === null) set({ txnBase: get().doc });
    },
    commitTransaction() {
      const { txnBase, doc, past } = get();
      if (txnBase === null) return;
      if (txnBase !== doc) set({ past: [...past, txnBase].slice(-HISTORY_LIMIT), future: [], txnBase: null });
      else set({ txnBase: null });
    },
    undo() {
      const { past, doc, future } = get();
      if (!past.length) return;
      set({
        doc: past[past.length - 1],
        past: past.slice(0, -1),
        future: [doc, ...future],
        txnBase: null,
        experiment: { ...get().experiment, dirty: true },
      });
      get().select(validSelection(get()));
    },
    redo() {
      const { past, doc, future } = get();
      if (!future.length) return;
      set({
        doc: future[0],
        past: [...past, doc],
        future: future.slice(1),
        txnBase: null,
        experiment: { ...get().experiment, dirty: true },
      });
      get().select(validSelection(get()));
    },

    addComponent(type, x, y) {
      let id = '';
      apply((d) => {
        const r = ops.addComponent(d, type, x, y);
        id = r.id;
        return r.doc;
      });
      set({ selection: { kind: 'component', id } });
      return id;
    },
    moveComponent(id, x, y, opt) {
      apply((d) => {
        const moved = ops.moveComponent(d, id, x, y);
        if (moved === d || opt?.reroute === false) return moved;
        // rebuild attached routes from the drag start so long drags never accumulate drift
        return wireOps.rerouteMovedWires(get().txnBase ?? d, moved, [id]);
      }, opt);
    },
    rotateComponent(id, delta = 90) {
      apply((d) => wireOps.rerouteMovedWires(d, ops.rotateComponent(d, id, delta), [id]));
    },
    removeSelection() {
      const sel = get().selection;
      if (!sel) return;
      if (sel.kind === 'component') get().removeComponent(sel.id);
      else get().removeWire(sel.id);
    },
    removeComponent(id) {
      apply((d) => ops.removeComponents(d, [id]));
      if (!validSelection(get())) set({ selection: null });
    },
    setParam(id, key, value, opt) {
      apply((d) => ops.setParam(d, id, key, value), opt);
    },
    setLabel(id, label) {
      apply((d) => ops.setLabel(d, id, label));
    },
    repairComponent(id) {
      apply((doc) => {
        const comp = doc.components.find((item) => item.id === id);
        if (!comp?.damaged) return doc;
        const restored = ops.setDamaged(doc, [id], false);
        return comp.type === 'circuitBreaker' ? ops.setParam(restored, id, 'closed', true) : restored;
      });
    },
    latchDamage(ids) {
      // Damage is a consequence of the simulation, recorded without its own undo step,
      // but it travels with the current history entry.
      apply((d) => ops.setDamaged(d, ids, true), { history: false });
    },
    addWire(from, to, points = []) {
      return applyWire((doc) => ops.addWire(doc, from, to, points));
    },
    addWireBetween(from, to, points = []) {
      return applyWire((doc) => ops.addWireBetween(doc, from, to, points));
    },
    connectToWire(from, wireId, at, points = []) {
      return get().addWireBetween({ kind: 'terminal', ref: from }, { kind: 'wire', wireId, at }, points);
    },
    reconnectWireEnd(wireId, end, attachment) {
      return applyWire((doc) => ops.reconnectWireEnd(doc, wireId, end, attachment));
    },
    insertJunction(wireId, at) {
      applyJunction((doc) => ops.splitWireAt(doc, wireId, at));
    },
    joinWiresAt(firstId, secondId, at) {
      applyJunction((doc) => ops.joinWiresAt(doc, firstId, secondId, at));
    },
    removeWire(id) {
      apply((d) => ops.removeWires(d, [id]));
      if (!validSelection(get())) set({ selection: null });
    },
    setWirePoints(id, points, opt) {
      apply((d) => ops.setWirePoints(d, id, points), opt);
    },
    setWireColor(id, color) {
      apply((d) => ops.setWireColor(d, id, color));
    },
    switchMeterRange(componentId, from, to) {
      apply((d) => ops.moveWireEnds(d, componentId, from, to));
    },
    drawWireSegment(from, to, points = []) {
      const color = get().drawColor;
      const result = wireOps.drawWireSegment(get().doc, from, to, points, color === 'auto' ? undefined : color);
      if (!result.wireId) return { wireId: null, next: null };
      apply(() => result.doc);
      set({ selection: null });
      return { wireId: result.wireId, next: result.next };
    },
    translateWire(id, delta) {
      const base = get().txnBase ?? get().doc;
      apply(() => (base.wires.some((w) => w.id === id) ? wireOps.translateWire(base, id, delta) : get().doc));
    },
    attachDanglingEnd(nodeId, attachment) {
      return applyWire((doc) => wireOps.attachDanglingEnd(doc, nodeId, attachment));
    },
    dissolveJunction(id) {
      apply((d) => wireOps.dissolveJunction(d, id));
      if (!validSelection(get())) set({ selection: null });
    },
    orthogonalizeWire(id) {
      apply((d) => wireOps.orthogonalizeWire(d, id));
    },
    simplifyWire(id) {
      apply((d) => wireOps.simplifyWire(d, id));
    },
    splitWire(id) {
      const at = wireOps.splitWireMiddle(get().doc, id);
      if (at) get().insertJunction(id, at);
    },

    applyDoc(doc) {
      if (get().txnBase !== null) get().commitTransaction();
      apply(() => doc);
      if (!validSelection(get())) set({ selection: null });
    },

    loadDoc(doc, experiment) {
      set({
        doc,
        experimentSession: get().experimentSession + 1,
        past: [],
        future: [],
        txnBase: null,
        selection: null,
        experiment: { ...experiment, dirty: false },
      });
    },
    newExperiment() {
      get().loadDoc(emptyDoc(), { id: null, name: '未命名实验' });
    },
    markSaved(id, name) {
      set({ experiment: { id, name, dirty: false } });
    },
    renameExperiment(name) {
      set({ experiment: { ...get().experiment, name, dirty: true } });
    },

    select(selection) {
      set({ selection });
    },
    setView(view) {
      set({ view });
    },
    toggleSnap() {
      get().setSnapSettings({ grid: !get().snapSettings.grid });
    },
    setSnapSettings(patch) {
      const snapSettings = { ...get().snapSettings, ...patch };
      storeSnapSettings(snapSettings);
      set({ snapSettings, snap: snapSettings.grid });
    },
    setTool(tool) {
      if (tool !== get().tool) set({ tool });
    },
    setWireMode(wireMode) {
      set({ wireMode });
    },
    setDrawColor(drawColor) {
      set({ drawColor });
    },
    toggleCurrent() {
      set({ showCurrent: !get().showCurrent });
    },
    toggleLabels() {
      set({ showLabels: !get().showLabels });
    },
    toggleProbes() {
      set({ showProbes: !get().showProbes });
    },
    toggleBuzzerMuted() {
      set({ buzzerMuted: !get().buzzerMuted });
    },
    togglePanel(panel) {
      const panels = { ...get().panels, [panel]: !get().panels[panel] };
      storePanels(panels);
      set({ panels });
    },
    setViewport(viewport) {
      set({ viewport });
    },
  };
});

function validSelection(s: EditorState): Selection {
  const sel = s.selection;
  if (!sel) return null;
  const exists = sel.kind === 'component' ? s.doc.components.some((c) => c.id === sel.id) : s.doc.wires.some((w) => w.id === sel.id);
  return exists ? sel : null;
}
