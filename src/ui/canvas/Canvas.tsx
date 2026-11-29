import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getDefinition } from '../../circuit/registry';
import { JUNCTION_TYPE } from '../../circuit/components/junction';
import { RHEOSTAT_TRACK } from '../../circuit/components/passive';
import { componentBounds, GRID, projectOntoPolyline, rotatePoint, snap as snapTo, terminalRefPosition, unrotatePoint, wirePolyline } from '../../circuit/geometry';
import { terminalKey, type Point, type TerminalRef, type Wire, type WireAttachment, type WireEnd } from '../../circuit/types';
import { MAX_ZOOM, MIN_ZOOM, useEditor } from '../../store/editorStore';
import { useSimulation } from '../simulation';
import { componentCaption } from '../renderers';
import { ComponentBody } from './ComponentView';
import { TerminalView } from './TerminalView';
import { WIRE_COLORS, WireView, roundedPath } from './WireView';
import { ProbeTag } from './ProbeTag';
import { findWireCrossing, snapWireEnd, wiringHit, WIRE_SNAP_PX, type WirePath, type WireSnap } from './wireSnapping';

export const DND_MIME = 'application/x-lab-component';

type Drag =
  | { kind: 'component'; id: string; offset: Point; startClient: Point; moved: boolean; action: string | null }
  | { kind: 'slider'; id: string }
  | { kind: 'bend'; wireId: string; index: number }
  | { kind: 'pan'; startClient: Point; vp0: { x: number; y: number }; moved: boolean }
  | { kind: 'wire'; origin: WiringOrigin; clickFrom?: TerminalRef; startClient: Point; moved: boolean };

type WiringOrigin = { kind: 'new'; from: WireAttachment } | { kind: 'reconnect'; wireId: string; end: WireEnd };

interface Wiring {
  origin: WiringOrigin;
  points: Point[];
  cursor: Point;
  target: WireSnap | null;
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

export function Canvas() {
  const svgRef = useRef<SVGSVGElement>(null);
  const doc = useEditor((s) => s.doc);
  const view = useEditor((s) => s.view);
  const viewport = useEditor((s) => s.viewport);
  const selection = useEditor((s) => s.selection);
  const snapOn = useEditor((s) => s.snap);
  const showCurrent = useEditor((s) => s.showCurrent);
  const showLabels = useEditor((s) => s.showLabels);
  const showProbes = useEditor((s) => s.showProbes);
  const experimentSession = useEditor((s) => s.experimentSession);
  const sim = useSimulation();
  const [draft, setWiring] = useState<Wiring | null>(null);
  const [hoverTerminal, setHoverTerminal] = useState<string | null>(null);
  const [spaceDown, setSpaceDown] = useState(false);
  const drag = useRef<Drag | null>(null);

  useEffect(() => {
    setWiring(null);
    setHoverTerminal(null);
    if (drag.current?.kind === 'wire') drag.current = null;
  }, [experimentSession]);

  const api = useEditor.getState;
  const snapV = useCallback((v: number) => (snapOn ? snapTo(v) : v), [snapOn]);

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
      return { x: (r.width / 2 - vp.x) / vp.zoom, y: (r.height / 2 - vp.y) / vp.zoom };
    };
    canvasApi.reconnect = (wireId, end) => {
      const current = api().doc;
      const wire = current.wires.find((item) => item.id === wireId);
      const cursor = wire && terminalRefPosition(current, wire[end]);
      if (cursor) setWiring({ origin: { kind: 'reconnect', wireId, end }, points: [], cursor, target: null });
    };
    canvasApi.fit = () => {
      const r = svgRef.current?.getBoundingClientRect();
      const d = api().doc;
      if (!r) return;
      if (!d.components.length) {
        api().setViewport({ x: r.width / 2, y: r.height / 2, zoom: 1 });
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
      const zoom = Math.min(1.4, Math.max(MIN_ZOOM, Math.min((r.width - pad * 2) / (x1 - x0), (r.height - pad * 2) / (y1 - y0))));
      api().setViewport({ zoom, x: r.width / 2 - ((x0 + x1) / 2) * zoom, y: r.height / 2 - ((y0 + y1) / 2) * zoom });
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

  // Keyboard bits that belong to the canvas (wiring cancel, space-to-pan).
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea,select')) return;
      if (e.key === 'Escape') {
        setWiring(null);
        if (drag.current?.kind === 'wire') drag.current = null;
      }
      if (e.code === 'Space' && !(e.target as HTMLElement)?.closest('button,summary')) {
        setSpaceDown(true);
        e.preventDefault();
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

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
        return {
          comp,
          def: t,
          ref,
          key,
          pos: { x: comp.x + off.x, y: comp.y + off.y },
          inward: { x: -off.x / len, y: -off.y / len },
          count: counts.get(key) ?? 0,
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
  const snapRadius = WIRE_SNAP_PX / viewport.zoom;

  // ---------- interaction ----------
  const findSnap = (source: WiringOrigin, at: Point, element: Element | null) => {
    if (!element || !svgRef.current?.contains(element)) return null;
    const moved = source.kind === 'reconnect' ? doc.wires.find((wire) => wire.id === source.wireId) : undefined;
    const fixedTerminal = source.kind === 'reconnect' ? moved?.[source.end === 'from' ? 'to' : 'from']
      : source.from.kind === 'terminal' ? source.from.ref : undefined;
    const skipWire = source.kind === 'reconnect' ? source.wireId : source.from.kind === 'wire' ? source.from.wireId : undefined;
    return snapWireEnd(at, terminals, wirePolys, {
      hit: wiringHit(element), radius: snapRadius, skipWire, skipTerminal: fixedTerminal && terminalKey(fixedTerminal),
    });
  };

  const finishWire = (source: WiringOrigin, target: WireSnap, points: Point[]) => {
    const wireId = source.kind === 'new'
      ? api().addWireBetween(source.from, target.attachment, points)
      : api().reconnectWireEnd(source.wireId, source.end, target.attachment);
    if (wireId) setWiring(null);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    const target = e.target as Element;
    const world = toWorld(e.clientX, e.clientY);
    const client = { x: e.clientX, y: e.clientY };

    if (e.button === 2) {
      if (wiring) {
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

    const hit = wiringHit(target);
    if (wiring) {
      const snapped = findSnap(wiring.origin, world, target);
      if (snapped) finishWire(wiring.origin, snapped, wiring.points);
      else if (wiring.origin.kind === 'new' && !hit) {
        setWiring({ ...wiring, points: [...wiring.points, { x: snapV(world.x), y: snapV(world.y) }], cursor: world, target: null });
      }
      return;
    }

    if (e.shiftKey) {
      const crossing = findWireCrossing(wirePolys, world, snapRadius);
      if (crossing) {
        api().joinWiresAt(crossing.firstId, crossing.secondId, crossing.at);
        return;
      }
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
      api().beginTransaction();
      drag.current = { kind: 'bend', wireId, index: Number(idx) };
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
      if (action === 'slider') {
        drag.current = { kind: 'slider', id };
        updateSlider(id, world);
      } else {
        drag.current = { kind: 'component', id, offset: { x: world.x - comp.x, y: world.y - comp.y }, startClient: client, moved: false, action };
      }
      svgRef.current!.setPointerCapture(e.pointerId);
      return;
    }

    if (hit?.kind === 'wire') {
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
    if (d?.kind === 'wire' && !d.moved) {
      if (e.buttons === 0) {
        drag.current = null;
        return;
      }
      if (Math.hypot(e.clientX - d.startClient.x, e.clientY - d.startClient.y) <= 6) return;
      d.moved = true;
      svgRef.current?.setPointerCapture(e.pointerId);
      if (d.origin.kind === 'new') api().select(null);
      const target = findSnap(d.origin, world, document.elementFromPoint(e.clientX, e.clientY));
      setWiring({ origin: d.origin, points: [], cursor: world, target });
      return;
    }
    if (wiring) {
      const target = findSnap(wiring.origin, world, document.elementFromPoint(e.clientX, e.clientY));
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
      case 'slider':
        updateSlider(d.id, world);
        break;
      case 'bend': {
        const w = api().doc.wires.find((w) => w.id === d.wireId);
        if (!w) return;
        const pts = w.points.slice();
        pts[d.index] = { x: snapV(world.x), y: snapV(world.y) };
        api().setWirePoints(d.wireId, pts);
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
      case 'slider':
      case 'bend':
        api().commitTransaction();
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
        const target = findSnap(d.origin, world, document.elementFromPoint(e.clientX, e.clientY));
        if (target) finishWire(d.origin, target, []);
        if (d.origin.kind === 'reconnect') setWiring(null);
        break;
      }
    }
  };

  const onDoubleClick = (e: React.MouseEvent) => {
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

  // ---------- wiring preview ----------
  let preview: Point[] | null = null;
  const junctionPreview = wiring?.target?.attachment.kind === 'wire' ? wiring.target.pos : null;
  if (wiring && anchor) {
    const end = wiring.target?.pos ?? { x: snapV(wiring.cursor.x), y: snapV(wiring.cursor.y) };
    const points = reconnecting?.wire.points ?? wiring.points;
    preview = origin?.kind === 'reconnect' && origin.end === 'from' ? [end, ...points, anchor] : [anchor, ...points, end];
  }

  const z = viewport.zoom;
  const realistic = view === 'realistic';
  const wiringColor = WIRE_COLORS[reconnecting?.wire.color ?? (from?.kind === 'terminal' ? defaultColor(from.ref) : 'blue')].main;
  const anchorKey = from?.kind === 'terminal' ? terminalKey(from.ref) : null;
  const targetAttachment = wiring?.target?.attachment;
  const targetKey = targetAttachment?.kind === 'terminal' ? terminalKey(targetAttachment.ref) : null;

  function defaultColor(ref: TerminalRef) {
    const comp = doc.components.find((c) => c.id === ref.componentId);
    const t = comp && getDefinition(comp.type)?.terminals.find((t) => t.id === ref.terminalId);
    return t?.polarity === 'positive' ? 'red' : t?.polarity === 'negative' ? 'black' : 'blue';
  }

  const cursor = drag.current?.kind === 'pan' || spaceDown ? 'grabbing' : wiring ? 'crosshair' : 'default';

  return (
    <svg
      ref={svgRef}
      data-testid="canvas"
      className={`h-full w-full select-none touch-none ${realistic ? 'bg-bench' : 'bg-paper'}`}
      style={{ cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onPointerLeave={() => {
        setHoverTerminal(null);
        setWiring((active) => active?.target ? { ...active, target: null } : active);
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
            <circle cx={0} cy={0} r={snapOn ? 1.1 : 0.7} fill="#8aa0b4" opacity={snapOn ? 0.55 : 0.3} />
          ) : (
            <path d={`M${GRID},0 L0,0 0,${GRID}`} fill="none" stroke="#dbe3ec" strokeWidth={0.6 / z} opacity={snapOn ? 1 : 0.5} />
          )}
        </pattern>
        <pattern id="grid-major" width={GRID * 5} height={GRID * 5} patternUnits="userSpaceOnUse" patternTransform={`translate(${viewport.x} ${viewport.y}) scale(${z})`}>
          <path d={`M${GRID * 5},0 L0,0 0,${GRID * 5}`} fill="none" stroke={realistic ? '#9fb3c6' : '#c3d0de'} strokeWidth={0.8 / z} opacity={realistic ? 0.35 : 0.9} />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#grid-minor)" />
      <rect width="100%" height="100%" fill="url(#grid-major)" />

      <g transform={`translate(${viewport.x},${viewport.y}) scale(${z})`}>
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
            wiring={!!wiring}
            reconnecting={reconnecting?.wire.id === wire.id}
          />
        ))}

        {terminals.map((t) => (
          <TerminalView
            key={t.key}
            componentId={t.comp.id}
            def={t.def}
            pos={t.pos}
            inward={t.inward}
            view={view}
            wireCount={t.count}
            junction={t.comp.type === JUNCTION_TYPE}
            wireEnd={wiring ? undefined : wireEndAt(selectedWire, t.key)}
            highlighted={wiring ? anchorKey === t.key || targetKey === t.key : hoverTerminal === t.key}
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

        {!wiring && selectedWire &&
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

        {preview && (
          <g pointerEvents="none">
            <path d={roundedPath(preview, realistic ? 16 : 0)} stroke={realistic ? wiringColor : '#2563eb'} strokeWidth={realistic ? 4 : 2} fill="none" strokeDasharray="8 6" strokeLinecap="round" opacity={0.85} />
            {preview.slice(1, -1).map((p, i) => (
              <circle key={i} cx={p.x} cy={p.y} r={3.5} fill="#2563eb" />
            ))}
            {from?.kind === 'wire' && anchor && (
              <circle cx={anchor.x} cy={anchor.y} r={6 / z} fill="#eff6ff" stroke="#2563eb" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            )}
            {junctionPreview && (
              <circle data-testid="junction-preview" cx={junctionPreview.x} cy={junctionPreview.y} r={6 / z} fill="#eff6ff" stroke="#2563eb" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            )}
          </g>
        )}
      </g>
    </svg>
  );
}
