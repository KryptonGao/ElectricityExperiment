import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getDefinition } from '../../circuit/registry';
import { JUNCTION_TYPE } from '../../circuit/components/junction';
import { RHEOSTAT_TRACK } from '../../circuit/components/passive';
import { componentBounds, GRID, projectOntoPolyline, rotatePoint, snap as snapTo, terminalRefPosition, unrotatePoint, wirePolyline } from '../../circuit/geometry';
import { findCrossings, orthogonalCorner, polylineLength, preferHorizontalFirst } from '../../circuit/wireGeometry';
import { terminalKey, type Point, type TerminalRef, type Wire, type WireAttachment, type WireEnd } from '../../circuit/types';
import { MAX_ZOOM, MIN_ZOOM, useEditor, WIRE_DRAW_MODES } from '../../store/editorStore';
import { wiresAt } from '../../store/wireOps';
import { useSimulation } from '../simulation';
import { componentCaption } from '../renderers';
import { ComponentBody } from './ComponentView';
import { TerminalView } from './TerminalView';
import { WIRE_COLORS, WireView, roundedPath } from './WireView';
import { ProbeTag } from './ProbeTag';
import { visibleCanvasRect } from '../layout';
import { findWireCrossing, wiringHit, type WirePath, type WireSnap } from './wireSnapping';
import { computeSnap, SNAP_AID_LABEL, type SnapRequest, type SnapResult, type SnapScene } from './snapEngine';

export const DND_MIME = 'application/x-lab-component';

type Drag =
  | { kind: 'component'; id: string; offset: Point; startClient: Point; moved: boolean; action: string | null }
  | { kind: 'node'; id: string; offset: Point; startClient: Point; moved: boolean; dangling: boolean; anchor: Point | null; skipWires: Set<string>; base: Point }
  | { kind: 'slider'; id: string }
  | { kind: 'bend'; wireId: string; index: number; base: Point }
  | { kind: 'wireMove'; wireId: string; startWorld: Point; startClient: Point; moved: boolean }
  | { kind: 'pan'; startClient: Point; vp0: { x: number; y: number }; moved: boolean }
  | { kind: 'wire'; origin: WiringOrigin; clickFrom?: TerminalRef; startClient: Point; moved: boolean };

type WiringOrigin = { kind: 'new'; from: WireAttachment } | { kind: 'reconnect'; wireId: string; end: WireEnd };

/** Quick connect started from a terminal in the select tool (legacy click-to-wire flow). */
interface Wiring {
  origin: WiringOrigin;
  points: Point[];
  cursor: Point;
  target: WireSnap | null;
}

/** Continuous drawing with the wire tool: the start of the segment currently being previewed. */
interface Drawing {
  start: WireAttachment;
  startPos: Point;
}

function wireEndAt(wire: Wire | undefined, key: string): WireEnd | undefined {
  if (wire && terminalKey(wire.from) === key) return 'from';
  if (wire && terminalKey(wire.to) === key) return 'to';
}

export const canvasApi: { fit: () => void; zoomBy: (f: number) => void; center: () => Point; reconnect: (wireId: string, end: WireEnd) => void } = {
  fit: () => {},
  zoomBy: () => {},
  center: () => ({ x: 0, y: 0 }),
  reconnect: () => {},
};

const MODE_LABEL = { straight: '直线', orthogonal: '正交', free: '自由折线' } as const;

export function Canvas() {
  const svgRef = useRef<SVGSVGElement>(null);
  const doc = useEditor((s) => s.doc);
  const view = useEditor((s) => s.view);
  const viewport = useEditor((s) => s.viewport);
  const selection = useEditor((s) => s.selection);
  const snapSettings = useEditor((s) => s.snapSettings);
  const tool = useEditor((s) => s.tool);
  const wireMode = useEditor((s) => s.wireMode);
  const drawColor = useEditor((s) => s.drawColor);
  const showCurrent = useEditor((s) => s.showCurrent);
  const showLabels = useEditor((s) => s.showLabels);
  const showProbes = useEditor((s) => s.showProbes);
  const experimentSession = useEditor((s) => s.experimentSession);
  const sim = useSimulation();
  const [draft, setWiring] = useState<Wiring | null>(null);
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  /** Latest snap result under the pointer: drives the preview, guides and highlights. */
  const [pointer, setPointer] = useState<{ world: Point; snap: SnapResult } | null>(null);
  const [orthoFlip, setOrthoFlip] = useState(false);
  const [altDown, setAltDown] = useState(false);
  const [hoverTerminal, setHoverTerminal] = useState<string | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const drag = useRef<Drag | null>(null);
  const lastSnap = useRef<SnapResult | null>(null);
  const wireTool = tool === 'wire';
  const snapGridOn = snapSettings.enabled && snapSettings.grid;

  useEffect(() => {
    setWiring(null);
    setDrawing(null);
    setHoverTerminal(null);
    setPointer(null);
    if (drag.current?.kind === 'wire') drag.current = null;
  }, [experimentSession]);

  useEffect(() => {
    if (!wireTool) setDrawing(null);
    else setWiring(null);
    setPointer(null);
    lastSnap.current = null;
  }, [wireTool]);

  // Undo / redo or deletion may remove the node a drawing continues from.
  useEffect(() => {
    if (!drawing) return;
    const start = drawing.start;
    const valid = start.kind === 'point' || (start.kind === 'terminal' ? !!terminalRefPosition(doc, start.ref) : doc.wires.some((wire) => wire.id === start.wireId));
    if (!valid) setDrawing(null);
  }, [doc, drawing]);

  const api = useEditor.getState;
  const snapV = useCallback((v: number) => (snapGridOn && !altDown ? snapTo(v) : v), [snapGridOn, altDown]);

  const toWorld = useCallback((clientX: number, clientY: number): Point => {
    const rect = svgRef.current!.getBoundingClientRect();
    const vp = api().viewport;
    return { x: (clientX - rect.left - vp.x) / vp.zoom, y: (clientY - rect.top - vp.y) / vp.zoom };
  }, [api]);

  // ---------- viewport helpers ----------
  const zoomAt = useCallback((factor: number, sx: number, sy: number) => {
    const vp = api().viewport;
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, vp.zoom * factor));
    const wx = (sx - vp.x) / vp.zoom;
    const wy = (sy - vp.y) / vp.zoom;
    api().setViewport({ zoom, x: sx - wx * zoom, y: sy - wy * zoom });
  }, [api]);

  useEffect(() => {
    canvasApi.zoomBy = (f) => {
      const r = svgRef.current?.getBoundingClientRect();
      if (r) zoomAt(f, r.width / 2, r.height / 2);
    };
    canvasApi.center = () => {
      const r = svgRef.current?.getBoundingClientRect();
      const vp = api().viewport;
      if (!r) return { x: 0, y: 0 };
      const v = visibleCanvasRect(r.width, r.height, api().panels);
      return { x: (v.x + v.width / 2 - vp.x) / vp.zoom, y: (v.y + v.height / 2 - vp.y) / vp.zoom };
    };
    canvasApi.reconnect = (wireId, end) => {
      const current = api().doc;
      const wire = current.wires.find((item) => item.id === wireId);
      const cursor = wire && terminalRefPosition(current, wire[end]);
      if (!cursor) return;
      api().setTool('select');
      setWiring({ origin: { kind: 'reconnect', wireId, end }, points: [], cursor, target: null });
    };
    canvasApi.fit = () => {
      const r = svgRef.current?.getBoundingClientRect();
      const d = api().doc;
      if (!r) return;
      // Fit into the part of the canvas the floating side panels leave visible.
      const v = visibleCanvasRect(r.width, r.height, api().panels);
      const cx = v.x + v.width / 2;
      const cy = v.y + v.height / 2;
      if (!d.components.length) {
        api().setViewport({ x: cx, y: cy, zoom: 1 });
        return;
      }
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const c of d.components) {
        const b = componentBounds(c);
        x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y);
        x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h + 44);
      }
      for (const w of d.wires) for (const p of w.points) {
        x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
      }
      const pad = 60;
      const zoom = Math.min(1.4, Math.max(MIN_ZOOM, Math.min((v.width - pad * 2) / (x1 - x0 || 1), (v.height - pad * 2) / (y1 - y0 || 1))));
      api().setViewport({ zoom, x: cx - ((x0 + x1) / 2) * zoom, y: cy - ((y0 + y1) / 2) * zoom });
    };
  }, [api, zoomAt]);

  // Wheel: zoom around the cursor; two-finger horizontal scroll pans.
  useEffect(() => {
    const el = svgRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      if (!e.ctrlKey && Math.abs(e.deltaX) > 0.5) {
        const vp = api().viewport;
        api().setViewport({ ...vp, x: vp.x - e.deltaX, y: vp.y - e.deltaY });
        return;
      }
      const k = e.ctrlKey ? 0.01 : 0.0015;
      zoomAt(Math.exp(-e.deltaY * k), e.clientX - rect.left, e.clientY - rect.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [api, zoomAt]);

  // Keyboard bits that belong to the canvas: tools, drawing modes, cancel, space-to-pan, Alt bypass.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Alt') setAltDown(true);
      if ((e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable]')) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (e.key === 'Escape') {
        setWiring(null);
        setDrawing(null);
        setPointer(null);
        if (drag.current?.kind === 'wire') drag.current = null;
        api().setTool('select');
      } else if (!mod && !e.altKey && k === 'w') {
        api().setTool(api().tool === 'wire' ? 'select' : 'wire');
      } else if (!mod && !e.altKey && k === 'v') {
        api().setTool('select');
      } else if (!mod && !e.altKey && k === 'm' && api().tool === 'wire') {
        const current = WIRE_DRAW_MODES.indexOf(api().wireMode);
        api().setWireMode(WIRE_DRAW_MODES[(current + 1) % WIRE_DRAW_MODES.length]);
      } else if (!mod && !e.altKey && k === 'f' && api().tool === 'wire') {
        setOrthoFlip((flip) => !flip);
      }
      if (e.code === 'Space' && !(e.target as HTMLElement)?.closest('button,summary')) {
        setSpaceDown(true);
        e.preventDefault();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false);
      if (e.key === 'Alt') setAltDown(false);
    };
    const blur = () => {
      setAltDown(false);
      setSpaceDown(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, [api]);

  // ---------- derived geometry ----------
  const terminals = useMemo(() => {
    const counts = new Map<string, number>();
    for (const w of doc.wires) for (const k of [terminalKey(w.from), terminalKey(w.to)]) counts.set(k, (counts.get(k) ?? 0) + 1);
    return doc.components.flatMap((comp) => {
      const def = getDefinition(comp.type);
      if (!def) return [];
      return def.terminals.map((t) => {
        const off = rotatePoint({ x: t.x, y: t.y }, comp.rotation);
        const len = Math.hypot(off.x, off.y) || 1;
        const ref = { componentId: comp.id, terminalId: t.id };
        const key = terminalKey(ref);
        const count = counts.get(key) ?? 0;
        const junction = comp.type === JUNCTION_TYPE;
        return {
          comp,
          def: t,
          ref,
          key,
          pos: { x: comp.x + off.x, y: comp.y + off.y },
          inward: { x: -off.x / len, y: -off.y / len },
          count,
          junction,
          dangling: junction && comp.params.automatic === true && count <= 1,
        };
      });
    });
  }, [doc]);

  /** Components with at least one wire attached (U / I tags are only shown for those). */
  const wiredComponents = useMemo(() => {
    const set = new Set<string>();
    for (const w of doc.wires) {
      set.add(w.from.componentId);
      set.add(w.to.componentId);
    }
    return set;
  }, [doc]);

  const wirePolys = useMemo<WirePath[]>(() => doc.wires.flatMap((wire) => {
    const pts = wirePolyline(doc, wire);
    return pts ? [{ wire, pts }] : [];
  }), [doc]);

  const scene = useMemo<SnapScene>(() => ({
    nodes: terminals.map((t) => ({ key: t.key, ref: t.ref, pos: t.pos, junction: t.junction })),
    wires: wirePolys.map(({ wire, pts }) => ({ id: wire.id, pts })),
    guidePoints: [
      ...doc.components.filter((comp) => comp.type !== JUNCTION_TYPE).map((comp) => ({ x: comp.x, y: comp.y })),
      ...terminals.map((t) => t.pos),
      ...doc.wires.flatMap((wire) => wire.points),
    ],
  }), [doc, terminals, wirePolys]);

  const crossings = useMemo(() => findCrossings(wirePolys.map(({ wire, pts }) => ({ id: wire.id, pts }))), [wirePolys]);

  const selectedWire = selection?.kind === 'wire' ? doc.wires.find((wire) => wire.id === selection.id) : undefined;
  const origin = draft?.origin;
  const from = origin?.kind === 'new' ? origin.from : undefined;
  const reconnecting = origin?.kind === 'reconnect' ? wirePolys.find(({ wire }) => wire.id === origin.wireId) : undefined;
  const originWire = from?.kind === 'wire' ? wirePolys.find(({ wire }) => wire.id === from.wireId) : undefined;
  const anchor = origin?.kind === 'reconnect' && reconnecting
    ? reconnecting.pts[origin.end === 'to' ? 0 : reconnecting.pts.length - 1]
    : from?.kind === 'terminal' ? terminalRefPosition(doc, from.ref)
      : from?.kind === 'wire' && originWire ? projectOntoPolyline(originWire.pts, from.at)?.point : null;
  const wiring = anchor ? draft : null;

  // ---------- snapping ----------
  const snapAt = (world: Point, request: Partial<SnapRequest> & { electrical: boolean }, alt: boolean) => {
    const result = computeSnap({
      scene,
      cursor: world,
      zoom: api().viewport.zoom,
      settings: api().snapSettings,
      bypass: alt,
      previous: lastSnap.current,
      ...request,
    });
    lastSnap.current = result;
    return result;
  };

  /** Snap for the legacy quick-connect flow (select tool). */
  const findSnap = (source: WiringOrigin, at: Point, element: Element | null, alt: boolean, points: Point[] = []): WireSnap | null => {
    if (!element || !svgRef.current?.contains(element)) return null;
    const moved = source.kind === 'reconnect' ? doc.wires.find((wire) => wire.id === source.wireId) : undefined;
    const fixedTerminal = source.kind === 'reconnect' ? moved?.[source.end === 'from' ? 'to' : 'from']
      : source.from.kind === 'terminal' ? source.from.ref : undefined;
    const skipWire = source.kind === 'reconnect' ? source.wireId : source.from.kind === 'wire' ? source.from.wireId : undefined;
    const last = points[points.length - 1] ?? anchor;
    const result = snapAt(at, {
      electrical: true,
      hit: wiringHit(element),
      anchor: last,
      skipKeys: fixedTerminal ? new Set([terminalKey(fixedTerminal)]) : undefined,
      skipWires: skipWire ? new Set([skipWire]) : undefined,
    }, alt);
    setPointer({ world: at, snap: result });
    return result.attachment ? { attachment: result.attachment, pos: result.pos } : null;
  };

  const finishWire = (source: WiringOrigin, target: WireSnap, points: Point[]) => {
    const wireId = source.kind === 'new'
      ? api().addWireBetween(source.from, target.attachment, points)
      : api().reconnectWireEnd(source.wireId, source.end, target.attachment);
    if (wireId) {
      setWiring(null);
      setPointer(null);
    }
  };

  /** Snap for the wire tool, relative to the segment being drawn. */
  const drawSnap = (world: Point, element: Element | null, alt: boolean) => {
    const inCanvas = !!element && !!svgRef.current?.contains(element);
    const start = drawing?.start;
    return snapAt(world, {
      electrical: true,
      hit: inCanvas ? wiringHit(element) : null,
      anchor: drawing?.startPos ?? null,
      freeAngle: wireMode === 'free' || wireMode === 'orthogonal',
      skipKeys: start?.kind === 'terminal' ? new Set([terminalKey(start.ref)]) : undefined,
    }, alt);
  };

  const orthogonalBends = (a: Point, b: Point) => {
    if (wireMode !== 'orthogonal' || Math.abs(a.x - b.x) < 1e-6 || Math.abs(a.y - b.y) < 1e-6) return [];
    return [orthogonalCorner(a, b, preferHorizontalFirst(a, b) !== orthoFlip)];
  };

  const commitSegment = (snap: SnapResult) => {
    if (!drawing) return;
    const end = snap.pos;
    if (Math.hypot(end.x - drawing.startPos.x, end.y - drawing.startPos.y) < 1e-6) return;
    const target: WireAttachment = snap.attachment ?? { kind: 'point', at: end };
    const result = api().drawWireSegment(drawing.start, target, orthogonalBends(drawing.startPos, end));
    if (result.next) {
      setDrawing({ start: result.next, startPos: end });
      lastSnap.current = null;
    }
  };

  const toggleCrossingAt = (world: Point, hitKey: string | null) => {
    const node = hitKey ? terminals.find((t) => t.key === hitKey) : undefined;
    if (node?.junction && node.count >= 4 && node.count % 2 === 0) {
      api().dissolveJunction(node.comp.id);
      return true;
    }
    const crossing = findWireCrossing(wirePolys, world, api().snapSettings.threshold / api().viewport.zoom);
    if (crossing) {
      api().joinWiresAt(crossing.firstId, crossing.secondId, crossing.at);
      return true;
    }
    return false;
  };

  // ---------- pointer handling ----------
  const onPointerDown = (e: React.PointerEvent) => {
    const target = e.target as Element;
    const world = toWorld(e.clientX, e.clientY);
    const client = { x: e.clientX, y: e.clientY };
    const hit = wiringHit(target);

    if (e.button === 2) {
      if (drawing) {
        // right-click ends the run; confirmed segments stay
        setDrawing(null);
        setPointer(null);
      } else if (wiring) {
        if (wiring.points.length) setWiring({ ...wiring, points: wiring.points.slice(0, -1) });
        else setWiring(null);
      }
      return;
    }

    if (e.button === 1 || spaceDown) {
      drag.current = { kind: 'pan', startClient: client, vp0: { ...api().viewport }, moved: false };
      svgRef.current!.setPointerCapture(e.pointerId);
      return;
    }

    if (e.shiftKey && !drawing && !wiring && toggleCrossingAt(world, hit?.kind === 'terminal' ? hit.key : null)) return;

    if (wireTool) {
      const snap = drawSnap(world, target, e.altKey);
      if (!drawing) {
        api().select(null);
        setDrawing({ start: snap.attachment ?? { kind: 'point', at: snap.pos }, startPos: snap.pos });
        lastSnap.current = null;
        setPointer({ world, snap });
      } else commitSegment(snap);
      return;
    }

    if (wiring) {
      const snapped = findSnap(wiring.origin, world, target, e.altKey, wiring.points);
      if (snapped) finishWire(wiring.origin, snapped, wiring.points);
      else if (wiring.origin.kind === 'new' && !hit) {
        const last = wiring.points[wiring.points.length - 1] ?? anchor;
        const bend = snapAt(world, { electrical: false, anchor: last }, e.altKey).pos;
        setWiring({ ...wiring, points: [...wiring.points, bend], cursor: world, target: null });
      }
      return;
    }

    if (hit?.kind === 'terminal') {
      const terminal = terminals.find((item) => item.key === hit.key);
      if (!terminal) return;
      const end = wireEndAt(selectedWire, hit.key);
      const source: WiringOrigin = selectedWire && end ? { kind: 'reconnect', wireId: selectedWire.id, end }
        : { kind: 'new', from: { kind: 'terminal', ref: terminal.ref } };
      drag.current = { kind: 'wire', origin: source, clickFrom: terminal.ref, startClient: client, moved: false };
      svgRef.current!.setPointerCapture(e.pointerId);
      return;
    }

    const bend = target.closest('[data-bend]')?.getAttribute('data-bend');
    if (bend) {
      const [wireId, idx] = bend.split('|');
      const base = api().doc.wires.find((wire) => wire.id === wireId)?.points[Number(idx)];
      if (!base) return;
      api().beginTransaction();
      drag.current = { kind: 'bend', wireId, index: Number(idx), base };
      lastSnap.current = null;
      svgRef.current!.setPointerCapture(e.pointerId);
      return;
    }

    const compEl = target.closest('[data-component]');
    if (compEl) {
      const id = compEl.getAttribute('data-component')!;
      const comp = api().doc.components.find((c) => c.id === id)!;
      const action = target.closest('[data-action]')?.getAttribute('data-action') ?? null;
      api().select({ kind: 'component', id });
      api().beginTransaction();
      lastSnap.current = null;
      if (action === 'slider') {
        drag.current = { kind: 'slider', id };
        updateSlider(id, world);
      } else if (comp.type === JUNCTION_TYPE) {
        const attached = wiresAt(api().doc, id);
        const dangling = comp.params.automatic === true && attached.length === 1;
        let neighbour: Point | null = null;
        if (dangling) {
          const pts = wirePolyline(api().doc, attached[0]);
          if (pts) neighbour = attached[0].from.componentId === id ? pts[1] : pts[pts.length - 2];
        }
        drag.current = {
          kind: 'node', id, offset: { x: world.x - comp.x, y: world.y - comp.y }, startClient: client, moved: false,
          dangling, anchor: neighbour, skipWires: new Set(attached.map((wire) => wire.id)), base: { x: comp.x, y: comp.y },
        };
      } else {
        drag.current = { kind: 'component', id, offset: { x: world.x - comp.x, y: world.y - comp.y }, startClient: client, moved: false, action };
      }
      svgRef.current!.setPointerCapture(e.pointerId);
      return;
    }

    if (hit?.kind === 'wire') {
      if (selection?.kind === 'wire' && selection.id === hit.id) {
        // dragging the body of the selected wire moves the whole route (capture only once it moves,
        // so a double-click still reaches the wire)
        drag.current = { kind: 'wireMove', wireId: hit.id, startWorld: world, startClient: client, moved: false };
        return;
      }
      api().select({ kind: 'wire', id: hit.id });
      const poly = wirePolys.find(({ wire }) => wire.id === hit.id);
      const projection = poly && projectOntoPolyline(poly.pts, world);
      if (projection) {
        const source: WiringOrigin = { kind: 'new', from: { kind: 'wire', wireId: hit.id, at: projection.point } };
        drag.current = { kind: 'wire', origin: source, startClient: client, moved: false };
      }
      return;
    }

    api().select(null);
    drag.current = { kind: 'pan', startClient: client, vp0: { ...api().viewport }, moved: false };
    svgRef.current!.setPointerCapture(e.pointerId);
  };

  const updateSlider = (id: string, world: Point) => {
    const comp = api().doc.components.find((c) => c.id === id);
    if (!comp) return;
    const local = unrotatePoint({ x: world.x - comp.x, y: world.y - comp.y }, comp.rotation);
    const pos = Math.max(0, Math.min(1, (local.x + RHEOSTAT_TRACK / 2) / RHEOSTAT_TRACK));
    api().setParam(id, 'position', Math.round(pos * 1000) / 1000, { history: false });
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const world = toWorld(e.clientX, e.clientY);
    const d = drag.current;
    const under = () => document.elementFromPoint(e.clientX, e.clientY);
    if (d?.kind === 'wire' && !d.moved) {
      if (e.buttons === 0) {
        drag.current = null;
        return;
      }
      if (Math.hypot(e.clientX - d.startClient.x, e.clientY - d.startClient.y) <= 6) return;
      d.moved = true;
      svgRef.current?.setPointerCapture(e.pointerId);
      if (d.origin.kind === 'new') api().select(null);
      lastSnap.current = null;
      const target = findSnap(d.origin, world, under(), e.altKey);
      setWiring({ origin: d.origin, points: [], cursor: world, target });
      return;
    }
    if (wireTool && !d) {
      setPointer({ world, snap: drawSnap(world, under(), e.altKey) });
      return;
    }
    if (wiring) {
      const target = findSnap(wiring.origin, world, under(), e.altKey, wiring.points);
      setWiring((active) => active && { ...active, cursor: world, target });
    } else if (!d) {
      const t = (e.target as Element).closest('[data-terminal]')?.getAttribute('data-terminal') ?? null;
      if (t !== hoverTerminal) setHoverTerminal(t);
    }
    if (!d) return;
    switch (d.kind) {
      case 'component': {
        if (!d.moved && Math.hypot(e.clientX - d.startClient.x, e.clientY - d.startClient.y) < 4) return;
        d.moved = true;
        api().moveComponent(d.id, snapV(world.x - d.offset.x), snapV(world.y - d.offset.y));
        break;
      }
      case 'node': {
        if (!d.moved && Math.hypot(e.clientX - d.startClient.x, e.clientY - d.startClient.y) < 4) return;
        d.moved = true;
        const node = terminals.find((t) => t.comp.id === d.id);
        const snap = snapAt({ x: world.x - d.offset.x, y: world.y - d.offset.y }, {
          electrical: d.dangling,
          anchor: d.anchor,
          skipKeys: node ? new Set([node.key]) : undefined,
          skipWires: d.skipWires,
          skipGuidePoints: [d.base],
        }, e.altKey);
        setPointer({ world, snap });
        api().moveComponent(d.id, snap.pos.x, snap.pos.y, { reroute: !d.dangling });
        break;
      }
      case 'slider':
        updateSlider(d.id, world);
        break;
      case 'bend': {
        const w = api().doc.wires.find((w) => w.id === d.wireId);
        if (!w) return;
        const pts = w.points.slice();
        const snap = snapAt(world, { electrical: false, skipGuidePoints: [d.base, pts[d.index]] }, e.altKey);
        setPointer({ world, snap });
        pts[d.index] = snap.pos;
        api().setWirePoints(d.wireId, pts);
        break;
      }
      case 'wireMove': {
        if (!d.moved) {
          if (e.buttons === 0) {
            drag.current = null;
            return;
          }
          if (Math.hypot(e.clientX - d.startClient.x, e.clientY - d.startClient.y) < 4) return;
          d.moved = true;
          svgRef.current?.setPointerCapture(e.pointerId);
          api().beginTransaction();
        }
        const grid = snapGridOn && !e.altKey;
        const delta = { x: world.x - d.startWorld.x, y: world.y - d.startWorld.y };
        api().translateWire(d.wireId, grid ? { x: snapTo(delta.x), y: snapTo(delta.y) } : delta);
        break;
      }
      case 'pan': {
        const dx = e.clientX - d.startClient.x;
        const dy = e.clientY - d.startClient.y;
        if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
        api().setViewport({ ...api().viewport, x: d.vp0.x + dx, y: d.vp0.y + dy });
        break;
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (svgRef.current?.hasPointerCapture(e.pointerId)) svgRef.current.releasePointerCapture(e.pointerId);
    if (!d) return;
    switch (d.kind) {
      case 'component': {
        api().commitTransaction();
        if (!d.moved && d.action) {
          const comp = api().doc.components.find((c) => c.id === d.id);
          if (!comp) break;
          if (d.action.startsWith('cycle:')) {
            const key = d.action.slice('cycle:'.length);
            const schema = getDefinition(comp.type)?.paramSchema.find((param) => param.key === key);
            if (schema?.kind === 'select' && schema.options.length) {
              const index = schema.options.findIndex((option) => option.value === comp.params[key]);
              api().setParam(d.id, key, schema.options[(index + 1) % schema.options.length].value);
            }
          } else if (d.action === 'toggle') api().setParam(d.id, 'closed', !(comp.params.closed ?? getDefinition(comp.type)?.defaultParams.closed));
          else if (d.action === 'toggle-power') api().setParam(d.id, 'on', comp.params.on === false);
          else if (d.action === 'reset-breaker' && comp.damaged) api().repairComponent(d.id);
        }
        break;
      }
      case 'node': {
        const snap = lastSnap.current;
        // a loose end dropped on a terminal, node or wire connects there (same undo step as the drag)
        if (d.moved && d.dangling && snap?.attachment && e.type !== 'pointercancel') api().attachDanglingEnd(d.id, snap.attachment);
        api().commitTransaction();
        setPointer(null);
        break;
      }
      case 'slider':
        api().commitTransaction();
        break;
      case 'bend':
      case 'wireMove':
        api().commitTransaction();
        setPointer(null);
        break;
      case 'wire': {
        if (e.type === 'pointercancel') {
          setWiring(null);
          break;
        }
        const world = toWorld(e.clientX, e.clientY);
        if (!d.moved) {
          if (d.clickFrom) {
            api().select(null);
            setWiring({ origin: { kind: 'new', from: { kind: 'terminal', ref: d.clickFrom } }, points: [], cursor: world, target: null });
          }
          break;
        }
        const target = findSnap(d.origin, world, document.elementFromPoint(e.clientX, e.clientY), e.altKey);
        if (target) finishWire(d.origin, target, []);
        if (d.origin.kind === 'reconnect') {
          setWiring(null);
          setPointer(null);
        }
        break;
      }
    }
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if (wireTool) {
      // double-click ends a continuous run (the second click landed on the same point and added nothing)
      setDrawing(null);
      setPointer(null);
      return;
    }
    if (wiring) return;
    const target = e.target as Element;
    const world = toWorld(e.clientX, e.clientY);
    const bend = target.closest('[data-bend]')?.getAttribute('data-bend');
    if (bend) {
      const [wireId, idx] = bend.split('|');
      const w = api().doc.wires.find((w) => w.id === wireId);
      if (w) api().setWirePoints(wireId, w.points.filter((_, i) => i !== Number(idx)));
      return;
    }
    const wireId = target.closest('[data-wire]')?.getAttribute('data-wire');
    if (wireId) {
      const poly = wirePolys.find((p) => p.wire.id === wireId);
      const nearest = poly && projectOntoPolyline(poly.pts, world);
      if (!poly || !nearest) return;
      const pts = poly.wire.points.slice();
      pts.splice(nearest.segmentIndex, 0, { x: snapV(world.x), y: snapV(world.y) });
      api().setWirePoints(wireId, pts);
      api().select({ kind: 'wire', id: wireId });
      return;
    }
    const compId = target.closest('[data-component]')?.getAttribute('data-component');
    if (compId && !target.closest('[data-action]')) api().rotateComponent(compId);
  };

  const onDrop = (e: React.DragEvent) => {
    const type = e.dataTransfer.getData(DND_MIME);
    if (!type || !getDefinition(type)) return;
    e.preventDefault();
    const world = toWorld(e.clientX, e.clientY);
    if (type === JUNCTION_TYPE) {
      const hit = wiringHit(e.target as Element);
      if (hit?.kind === 'terminal') return;
      if (hit?.kind === 'wire') {
        setWiring(null);
        api().insertJunction(hit.id, world);
        return;
      }
    }
    api().addComponent(type, snapTo(world.x), snapTo(world.y));
  };

  // ---------- previews ----------
  const z = viewport.zoom;
  const realistic = view === 'realistic';

  function defaultColor(ref: TerminalRef) {
    const comp = doc.components.find((c) => c.id === ref.componentId);
    const t = comp && getDefinition(comp.type)?.terminals.find((t) => t.id === ref.terminalId);
    if (comp?.type === JUNCTION_TYPE) {
      const attached = wiresAt(doc, comp.id);
      if (attached.length === 1) return attached[0].color;
    }
    return t?.polarity === 'positive' ? 'red' : t?.polarity === 'negative' ? 'black' : 'blue';
  }

  // legacy quick connect
  let preview: Point[] | null = null;
  const legacyJunctionPreview = wiring?.target?.attachment.kind === 'wire' ? wiring.target.pos : null;
  if (wiring && anchor) {
    const end = wiring.target?.pos ?? pointer?.snap.pos ?? wiring.cursor;
    const points = reconnecting?.wire.points ?? wiring.points;
    preview = origin?.kind === 'reconnect' && origin.end === 'from' ? [end, ...points, anchor] : [anchor, ...points, end];
  }
  const wiringColor = WIRE_COLORS[reconnecting?.wire.color ?? (from?.kind === 'terminal' ? defaultColor(from.ref) : from?.kind === 'wire' ? originWire?.wire.color ?? 'blue' : 'blue')].main;
  const anchorKey = from?.kind === 'terminal' ? terminalKey(from.ref) : null;
  const targetAttachment = wiring?.target?.attachment;
  const targetKey = targetAttachment?.kind === 'terminal' ? terminalKey(targetAttachment.ref) : null;

  // wire tool
  const toolSnap = wireTool ? pointer?.snap ?? null : null;
  let drawPreview: Point[] | null = null;
  if (wireTool && drawing && toolSnap) drawPreview = [drawing.startPos, ...orthogonalBends(drawing.startPos, toolSnap.pos), toolSnap.pos];
  const drawStartColor = drawing?.start.kind === 'terminal' ? defaultColor(drawing.start.ref)
    : drawing?.start.kind === 'wire' ? doc.wires.find((wire) => wire.id === (drawing.start as { wireId: string }).wireId)?.color ?? 'blue' : 'blue';
  const drawingColor = WIRE_COLORS[drawColor === 'auto' ? drawStartColor : drawColor].main;

  const activeSnap = wireTool ? toolSnap : pointer?.snap ?? null;
  const showFeedback = !!activeSnap && (wireTool || !!wiring || drag.current?.kind === 'bend' || drag.current?.kind === 'node');
  const snapTargetKey = activeSnap?.target && activeSnap.target.kind !== 'wire' ? activeSnap.target.key : null;
  const branchPreview = showFeedback && activeSnap?.attachment?.kind === 'wire' ? activeSnap.pos : legacyJunctionPreview;
  const showCrossings = !realistic || wireTool || !!selectedWire || !!wiring;
  const showAllBends = wireTool;

  const previewPath = drawPreview ?? preview;
  const previewEnd = previewPath?.[previewPath.length - 1];
  const previewInfo = (() => {
    const path = drawPreview ?? (preview && origin?.kind === 'new' ? preview : null);
    if (!path || path.length < 2) return null;
    const total = polylineLength(path);
    const a = path[path.length - 2];
    const b = path[path.length - 1];
    const angle = Math.round(((Math.atan2(a.y - b.y, b.x - a.x) * 180) / Math.PI + 360) % 360);
    const aids = (activeSnap?.applied ?? []).map((aid) => SNAP_AID_LABEL[aid]);
    return { text: `${(total / GRID).toFixed(1)} 格 · ${angle}°${aids.length ? ` · ${aids.join(' + ')}` : ''}`, at: b };
  })();

  const cursor = drag.current?.kind === 'pan' || spaceDown ? 'grabbing' : wiring || wireTool ? 'crosshair' : drag.current?.kind === 'wireMove' ? 'move' : 'default';

  return (
    <svg
      ref={svgRef}
      data-testid="canvas"
      data-tool={tool}
      className={`h-full w-full select-none touch-none ${realistic ? 'bg-bench' : 'bg-paper'}`}
      style={{ cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => {
        setHoverTerminal(null);
        setWiring((active) => active?.target ? { ...active, target: null } : active);
        if (wireTool && !drawing) setPointer(null);
      }}
      onDoubleClick={onDoubleClick}
      onContextMenu={(e) => e.preventDefault()}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes(DND_MIME)) e.preventDefault();
      }}
      onDrop={onDrop}
    >
      <defs>
        <pattern id="grid-minor" width={GRID} height={GRID} patternUnits="userSpaceOnUse" patternTransform={`translate(${viewport.x} ${viewport.y}) scale(${z})`}>
          {realistic ? (
            <circle cx={0} cy={0} r={snapGridOn ? 1.1 : 0.7} fill="#8aa0b4" opacity={snapGridOn ? 0.55 : 0.3} />
          ) : (
            <path d={`M${GRID},0 L0,0 0,${GRID}`} fill="none" stroke="#dbe3ec" strokeWidth={0.6 / z} opacity={snapGridOn ? 1 : 0.5} />
          )}
        </pattern>
        <pattern id="grid-major" width={GRID * 5} height={GRID * 5} patternUnits="userSpaceOnUse" patternTransform={`translate(${viewport.x} ${viewport.y}) scale(${z})`}>
          <path d={`M${GRID * 5},0 L0,0 0,${GRID * 5}`} fill="none" stroke={realistic ? '#9fb3c6' : '#c3d0de'} strokeWidth={0.8 / z} opacity={realistic ? 0.35 : 0.9} />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#grid-minor)" />
      <rect width="100%" height="100%" fill="url(#grid-major)" />

      <g data-testid="canvas-world" transform={`translate(${viewport.x},${viewport.y}) scale(${z})`}>
        {doc.components.map((c) => (
          <ComponentBody
            key={c.id}
            comp={c}
            analysis={sim.components[c.id]}
            view={view}
            selected={selection?.kind === 'component' && selection.id === c.id}
          />
        ))}

        {wirePolys.map(({ wire, pts }) => (
          <WireView
            key={wire.id}
            wire={wire}
            points={pts}
            view={view}
            selected={selection?.kind === 'wire' && selection.id === wire.id}
            current={sim.wireCurrents[wire.id]}
            showCurrent={showCurrent}
            wiring={!!wiring || wireTool}
            reconnecting={reconnecting?.wire.id === wire.id}
          />
        ))}

        {showCrossings && (
          <g pointerEvents="none" data-testid="crossings">
            {crossings.map((c, i) => (
              <g key={i} data-crossing={`${c.firstId}|${c.secondId}`} transform={`translate(${c.at.x},${c.at.y}) scale(${1 / z})`}>
                <title>交叉未连接（Shift+单击接通）</title>
                <circle r={4.5} fill={realistic ? '#f8fafc' : '#fff'} stroke="#64748b" strokeWidth={1.2} />
                <path d="M-2.4 0 A2.4 2.4 0 0 1 2.4 0" fill="none" stroke="#64748b" strokeWidth={1.2} />
              </g>
            ))}
          </g>
        )}

        {showAllBends && (
          <g pointerEvents="none" data-testid="bend-markers">
            {doc.wires.flatMap((wire) =>
              wire.points.map((p, i) => (
                <rect key={`${wire.id}-${i}`} x={p.x - 3 / z} y={p.y - 3 / z} width={6 / z} height={6 / z} fill="#fff" stroke="#94a3b8" strokeWidth={1 / z} />
              )),
            )}
          </g>
        )}

        {terminals.map((t) => (
          <TerminalView
            key={t.key}
            componentId={t.comp.id}
            def={t.def}
            pos={t.pos}
            inward={t.inward}
            view={view}
            wireCount={t.count}
            junction={t.junction}
            dangling={t.dangling}
            wireEnd={wiring || wireTool ? undefined : wireEndAt(selectedWire, t.key)}
            highlighted={wiring ? anchorKey === t.key || targetKey === t.key : wireTool ? snapTargetKey === t.key : hoverTerminal === t.key}
          />
        ))}

        {doc.components.map((c) => {
          if (c.type === JUNCTION_TYPE && selection?.id !== c.id) return null;
          const b = componentBounds(c);
          const text = componentCaption(c, sim.components[c.id], showLabels);
          if (!text.trim()) return null;
          return (
            <text
              key={`cap-${c.id}`}
              x={c.x}
              y={b.y + b.h + 16}
              fontSize={11}
              textAnchor="middle"
              fill={realistic ? '#334155' : '#1f2937'}
              fontWeight={600}
              pointerEvents="none"
              style={{ paintOrder: 'stroke', stroke: realistic ? '#eef2f6' : '#fff', strokeWidth: 3 }}
            >
              {text}
            </text>
          );
        })}

        {showProbes &&
          doc.components.map((c) => {
            const probe = sim.components[c.id]?.probe;
            if (!probe || !wiredComponents.has(c.id)) return null;
            const b = componentBounds(c);
            return <ProbeTag key={`probe-${c.id}`} componentLabel={c.label ?? c.id} probe={probe} x={c.x} y={b.y + b.h + 22} />;
          })}

        {!wiring && !wireTool && selectedWire &&
          selectedWire.points.map((p, i) => (
            <rect
              key={i}
              data-bend={`${selectedWire.id}|${i}`}
              x={p.x - 5}
              y={p.y - 5}
              width={10}
              height={10}
              rx={2}
              fill="#fff"
              stroke="#2563eb"
              strokeWidth={1.5}
              style={{ cursor: 'move' }}
            />
          ))}

        {/* snapping feedback: guides, target highlight, node preview */}
        {showFeedback && activeSnap && (
          <g pointerEvents="none" data-testid="snap-feedback" data-snap={activeSnap.applied.join(' ')}>
            {activeSnap.guides.map((g, i) => {
              const dx = g.b.x - g.a.x;
              const dy = g.b.y - g.a.y;
              const length = Math.hypot(dx, dy) || 1;
              const extend = 40 / z;
              return (
                <line
                  key={i}
                  data-guide={g.kind}
                  x1={g.a.x - (dx / length) * extend}
                  y1={g.a.y - (dy / length) * extend}
                  x2={g.b.x + (dx / length) * extend}
                  y2={g.b.y + (dy / length) * extend}
                  stroke={g.kind === 'guide' ? '#d946ef' : g.kind === 'parallel' ? '#0ea5e9' : '#f59e0b'}
                  strokeWidth={1 / z}
                  strokeDasharray={`${4 / z} ${3 / z}`}
                />
              );
            })}
            {activeSnap.target && activeSnap.target.kind !== 'wire' && (
              <circle data-testid="snap-target" cx={activeSnap.pos.x} cy={activeSnap.pos.y} r={12 / z} fill="rgba(37,99,235,0.12)" stroke="#2563eb" strokeWidth={2 / z} />
            )}
            {!activeSnap.target && wireTool && (
              <g transform={`translate(${activeSnap.pos.x},${activeSnap.pos.y}) scale(${1 / z})`} data-testid="snap-point">
                <path d="M-6 0H6M0 -6V6" stroke="#2563eb" strokeWidth={1.5} />
                <circle r={2.5} fill="#2563eb" />
              </g>
            )}
          </g>
        )}

        {previewPath && (
          <g pointerEvents="none" data-testid="wire-preview">
            <path
              d={roundedPath(previewPath, realistic && !drawPreview ? 16 : 0)}
              stroke={realistic ? (drawPreview ? drawingColor : wiringColor) : '#2563eb'}
              strokeWidth={realistic ? 4 : 2}
              fill="none"
              strokeDasharray="8 6"
              strokeLinecap="round"
              opacity={0.85}
            />
            {previewPath.slice(1, -1).map((p, i) => (
              <rect key={i} x={p.x - 3.5 / z} y={p.y - 3.5 / z} width={7 / z} height={7 / z} fill="#fff" stroke="#2563eb" strokeWidth={1.5 / z} />
            ))}
            {(from?.kind === 'wire' && anchor) && (
              <circle cx={anchor.x} cy={anchor.y} r={6 / z} fill="#eff6ff" stroke="#2563eb" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            )}
            {drawing?.start.kind === 'wire' && (
              <circle cx={drawing.startPos.x} cy={drawing.startPos.y} r={6 / z} fill="#eff6ff" stroke="#2563eb" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            )}
            {drawing?.start.kind === 'point' && (
              <circle cx={drawing.startPos.x} cy={drawing.startPos.y} r={4 / z} fill="#fff" stroke="#2563eb" strokeWidth={1.6} vectorEffect="non-scaling-stroke" />
            )}
            {previewEnd && drawPreview && !activeSnap?.attachment && (
              <circle data-testid="dangling-preview" cx={previewEnd.x} cy={previewEnd.y} r={4 / z} fill="#fff" stroke="#2563eb" strokeWidth={1.6} vectorEffect="non-scaling-stroke" />
            )}
          </g>
        )}
        {branchPreview && (
          <circle data-testid="junction-preview" cx={branchPreview.x} cy={branchPreview.y} r={6 / z} fill="#eff6ff" stroke="#2563eb" strokeWidth={2} vectorEffect="non-scaling-stroke" pointerEvents="none" />
        )}
        {previewInfo && (
          <g transform={`translate(${previewInfo.at.x},${previewInfo.at.y}) scale(${1 / z})`} pointerEvents="none" data-testid="wire-preview-info">
            <text x={14} y={-12} fontSize={11} fontWeight={600} fill="#1e3a8a" style={{ paintOrder: 'stroke', stroke: '#fff', strokeWidth: 3.5 }}>
              {previewInfo.text}
            </text>
          </g>
        )}
        {wireTool && !drawing && pointer && (
          <g transform={`translate(${pointer.snap.pos.x},${pointer.snap.pos.y}) scale(${1 / z})`} pointerEvents="none">
            <text x={14} y={-12} fontSize={11} fill="#334155" style={{ paintOrder: 'stroke', stroke: '#fff', strokeWidth: 3.5 }}>
              {pointer.snap.attachment?.kind === 'wire' ? '从导线引出分支' : pointer.snap.target ? '从此处开始接线' : `${MODE_LABEL[wireMode]} · 单击确定起点`}
            </text>
          </g>
        )}
      </g>
    </svg>
  );
}
