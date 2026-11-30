/**
 * Smart snapping for drawing and editing wires.
 *
 * Pure and view-independent: the realistic and the schematic view feed it the same world geometry.
 * The threshold is given in screen pixels and divided by the zoom, so the snap range feels the same at
 * every zoom level. Electrical targets (terminals, nodes, wires) always win over geometric aids, and a
 * target that is already engaged is kept until the cursor moves clearly away (hysteresis) to avoid
 * flicker between nearby candidates.
 */
import { GRID, projectOntoPolyline } from '../../circuit/geometry';
import type { Point, TerminalRef, WireAttachment } from '../../circuit/types';
import type { WiringHit } from './wireSnapping';

export interface SnapSettings {
  /** Master switch. Direct clicks on terminals and wires still connect when it is off. */
  enabled: boolean;
  terminal: boolean;
  node: boolean;
  wire: boolean;
  angle: boolean;
  grid: boolean;
  guide: boolean;
  length: boolean;
  parallel: boolean;
  /** Snap radius in screen pixels. */
  threshold: number;
  /** Length step in world units (one grid cell = 20). */
  lengthStep: number;
  /** Angle step in degrees. */
  angleStep: number;
}

export const DEFAULT_SNAP_SETTINGS: SnapSettings = {
  enabled: true,
  terminal: true,
  node: true,
  wire: true,
  angle: true,
  grid: true,
  guide: true,
  length: false,
  parallel: true,
  threshold: 12,
  lengthStep: GRID,
  angleStep: 45,
};

export type SnapAid = 'terminal' | 'node' | 'wire' | 'angle' | 'grid' | 'guide' | 'length' | 'parallel';

export const SNAP_AID_LABEL: Record<SnapAid, string> = {
  terminal: '接线柱',
  node: '节点',
  wire: '导线',
  angle: '角度',
  grid: '网格',
  guide: '参考线',
  length: '长度',
  parallel: '平行',
};

export interface SnapNode {
  key: string;
  ref: TerminalRef;
  pos: Point;
  /** Junction node (or a loose wire end) rather than a component terminal. */
  junction: boolean;
}

export interface SnapWire {
  id: string;
  pts: Point[];
}

export interface SnapScene {
  nodes: readonly SnapNode[];
  wires: readonly SnapWire[];
  /** Points other geometry can line up with (component centres, terminals, nodes, bends). */
  guidePoints: readonly Point[];
}

export interface SnapGuide {
  a: Point;
  b: Point;
  kind: 'guide' | 'angle' | 'parallel';
}

export type SnapTarget = { kind: 'terminal' | 'node'; key: string } | { kind: 'wire'; wireId: string };

export interface SnapResult {
  pos: Point;
  /** Electrical target under the snapped point; null means a free point. */
  attachment: WireAttachment | null;
  target: SnapTarget | null;
  applied: SnapAid[];
  guides: SnapGuide[];
  /** Locked direction (radians) for hysteresis. */
  lockedDirection?: number;
  guideX?: number;
  guideY?: number;
}

export interface SnapRequest {
  scene: SnapScene;
  cursor: Point;
  zoom: number;
  settings: SnapSettings;
  /** Previous point of the segment being drawn (enables angle, length and parallel snapping). */
  anchor?: Point | null;
  /** Look for terminals / nodes / wires. False when only moving geometry (bends, nodes). */
  electrical: boolean;
  /** Element directly under the pointer: always connectable, even with snapping off. */
  hit?: WiringHit | null;
  skipKeys?: ReadonlySet<string>;
  skipWires?: ReadonlySet<string>;
  /** Points to ignore as alignment references (the thing being dragged). */
  skipGuidePoints?: readonly Point[];
  /** Free-angle drawing: no angle or parallel direction locks. */
  freeAngle?: boolean;
  /** Temporarily bypass every aid (Alt held). */
  bypass?: boolean;
  previous?: SnapResult | null;
}

const HYSTERESIS = 1.5;

const dist2 = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
const snapGrid = (v: number) => Math.round(v / GRID) * GRID;

function nodeAllowed(node: SnapNode, settings: SnapSettings) {
  return node.junction ? settings.node : settings.terminal;
}

function attachmentFor(node: SnapNode): { attachment: WireAttachment; target: SnapTarget } {
  return { attachment: { kind: 'terminal', ref: node.ref }, target: { kind: node.junction ? 'node' : 'terminal', key: node.key } };
}

/** Finds the electrical target for the cursor, honouring priorities and hysteresis. */
function electricalTarget(req: SnapRequest, active: boolean, radius: number): SnapResult | null {
  const { cursor, settings, scene, hit, skipKeys, skipWires, previous } = req;
  const usable = (node: SnapNode) => !skipKeys?.has(node.key);
  const make = (node: SnapNode, aid: SnapAid): SnapResult => ({ pos: node.pos, ...attachmentFor(node), applied: [aid], guides: [] });

  // 1. a terminal or node directly under the pointer always connects
  if (hit?.kind === 'terminal') {
    const node = scene.nodes.find((item) => item.key === hit.key);
    if (node && usable(node)) return make(node, node.junction ? 'node' : 'terminal');
  }
  if (active) {
    // 2. keep the engaged node while the cursor stays near it
    const prev = previous?.target;
    if (prev && prev.kind !== 'wire') {
      const node = scene.nodes.find((item) => item.key === prev.key);
      if (node && usable(node) && nodeAllowed(node, settings) && dist2(cursor, node.pos) <= (radius * HYSTERESIS) ** 2) return make(node, node.junction ? 'node' : 'terminal');
    }
    // 3. nearest terminal / node
    let best: SnapNode | null = null;
    let bestD = radius ** 2;
    for (const node of scene.nodes) {
      if (!usable(node) || !nodeAllowed(node, settings)) continue;
      const d = dist2(cursor, node.pos);
      if (d <= bestD) {
        best = node;
        bestD = d;
      }
    }
    if (best) return make(best, best.junction ? 'node' : 'terminal');
  }
  // 4. a wire body: direct hit, or nearby when wire snapping is on (engaged wire is kept a bit longer)
  const hitWire = hit?.kind === 'wire' ? hit.id : undefined;
  let bestWire: { id: string; pts: Point[]; point: Point; segment: number; d: number } | null = null;
  for (const wire of scene.wires) {
    if (skipWires?.has(wire.id)) continue;
    const projection = projectOntoPolyline(wire.pts, cursor);
    if (!projection) continue;
    const engaged = previous?.target?.kind === 'wire' && previous.target.wireId === wire.id;
    const limit = active && settings.wire ? radius * (engaged ? HYSTERESIS : 1) : 0;
    const ok = wire.id === hitWire || projection.distanceSquared <= limit ** 2;
    if (!ok) continue;
    const d = projection.distanceSquared - (wire.id === hitWire ? 1e-6 : 0);
    if (d < (bestWire?.d ?? Infinity)) bestWire = { id: wire.id, pts: wire.pts, point: projection.point, segment: projection.segmentIndex, d };
  }
  if (!bestWire) return null;
  const point = active ? refineOnWire(req, bestWire.pts, bestWire.segment, bestWire.point, radius) : { pos: bestWire.point, applied: [] as SnapAid[], guides: [] as SnapGuide[] };
  return {
    pos: point.pos,
    attachment: { kind: 'wire', wireId: bestWire.id, at: point.pos },
    target: { kind: 'wire', wireId: bestWire.id },
    applied: ['wire', ...point.applied],
    guides: point.guides,
  };
}

/** Compatible aids on a wire: hit the angle ray, a guide line or a grid line along the wire. */
function refineOnWire(req: SnapRequest, pts: Point[], segment: number, projected: Point, radius: number) {
  const a = pts[segment];
  const b = pts[segment + 1];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const onSegment = (t: number) => t >= 0 && t <= 1;
  const at = (t: number) => ({ x: a.x + dx * t, y: a.y + dy * t });
  const { settings, anchor, cursor } = req;
  const within = (p: Point) => dist2(p, cursor) <= radius ** 2 * HYSTERESIS ** 2;
  if (!len2) return { pos: projected, applied: [] as SnapAid[], guides: [] as SnapGuide[] };

  // angle ray from the anchor crossing the wire
  if (anchor && settings.angle && !req.freeAngle) {
    const step = (settings.angleStep * Math.PI) / 180;
    const raw = Math.atan2(projected.y - anchor.y, projected.x - anchor.x);
    const theta = Math.round(raw / step) * step;
    const rx = Math.cos(theta);
    const ry = Math.sin(theta);
    // anchor + s·r = a + t·d  →  t = ((anchor − a) × r) / (d × r)
    const denominator = dx * ry - dy * rx;
    if (Math.abs(denominator) > 1e-9) {
      const t = ((anchor.x - a.x) * ry - (anchor.y - a.y) * rx) / denominator;
      const p = at(t);
      if (onSegment(t) && within(p) && (p.x - anchor.x) * rx + (p.y - anchor.y) * ry > 0) {
        return { pos: p, applied: ['angle'] as SnapAid[], guides: [{ a: anchor, b: p, kind: 'angle' } as SnapGuide] };
      }
    }
  }
  // grid along an axis-aligned wire
  if (settings.grid) {
    if (Math.abs(dy) < 1e-9) {
      const p = { x: snapGrid(projected.x), y: a.y };
      const t = (p.x - a.x) / dx;
      if (onSegment(t) && within(p)) return { pos: p, applied: ['grid'] as SnapAid[], guides: [] as SnapGuide[] };
    } else if (Math.abs(dx) < 1e-9) {
      const p = { x: a.x, y: snapGrid(projected.y) };
      const t = (p.y - a.y) / dy;
      if (onSegment(t) && within(p)) return { pos: p, applied: ['grid'] as SnapAid[], guides: [] as SnapGuide[] };
    }
  }
  return { pos: projected, applied: [] as SnapAid[], guides: [] as SnapGuide[] };
}

interface DirectionLock {
  dir: Point;
  aid: 'angle' | 'parallel';
  ref?: { a: Point; b: Point };
}

function findDirectionLock(req: SnapRequest, radius: number): DirectionLock | null {
  const { anchor, cursor, settings, previous, scene } = req;
  if (!anchor || req.freeAngle) return null;
  const v = { x: cursor.x - anchor.x, y: cursor.y - anchor.y };
  const length = Math.hypot(v.x, v.y);
  if (length < radius) return null;
  const candidates: DirectionLock[] = [];
  if (settings.angle) {
    const step = (settings.angleStep * Math.PI) / 180;
    const theta = Math.round(Math.atan2(v.y, v.x) / step) * step;
    candidates.push({ dir: { x: Math.cos(theta), y: Math.sin(theta) }, aid: 'angle' });
  }
  if (settings.parallel) {
    const reach = Math.max(radius * 10, 160);
    for (const wire of scene.wires) {
      if (req.skipWires?.has(wire.id)) continue;
      for (let i = 1; i < wire.pts.length; i++) {
        const a = wire.pts[i - 1];
        const b = wire.pts[i];
        const sl = Math.hypot(b.x - a.x, b.y - a.y);
        if (sl < 1e-6) continue;
        // only nearby segments count as a reference
        const projection = projectOntoPolyline([a, b], cursor);
        const anchorProjection = projectOntoPolyline([a, b], anchor);
        if (Math.min(projection!.distanceSquared, anchorProjection!.distanceSquared) > reach ** 2) continue;
        let dir = { x: (b.x - a.x) / sl, y: (b.y - a.y) / sl };
        if (dir.x * v.x + dir.y * v.y < 0) dir = { x: -dir.x, y: -dir.y };
        // axis-aligned and step-angle directions are already handled by angle snapping
        const angle = Math.atan2(dir.y, dir.x);
        const step = (settings.angleStep * Math.PI) / 180;
        if (settings.angle && Math.abs(angle - Math.round(angle / step) * step) < 1e-6) continue;
        candidates.push({ dir, aid: 'parallel', ref: { a, b } });
      }
    }
  }
  let best: DirectionLock | null = null;
  let bestOff = Infinity;
  for (const candidate of candidates) {
    if (candidate.dir.x * v.x + candidate.dir.y * v.y <= 0) continue;
    const off = Math.abs(v.x * candidate.dir.y - v.y * candidate.dir.x);
    const theta = Math.atan2(candidate.dir.y, candidate.dir.x);
    const engaged = previous?.lockedDirection !== undefined && Math.abs(previous.lockedDirection - theta) < 1e-6;
    const limit = radius * (engaged ? HYSTERESIS : 1);
    if (off > limit) continue;
    const score = off - (engaged ? radius : 0) - (candidate.aid === 'angle' ? 1e-3 : 0);
    if (score < bestOff) {
      best = candidate;
      bestOff = score;
    }
  }
  return best;
}

function nearestGuide(values: readonly Point[], axis: 'x' | 'y', value: number, radius: number, previous?: number) {
  if (previous !== undefined && Math.abs(previous - value) <= radius * HYSTERESIS && values.some((p) => p[axis] === previous)) {
    return values.find((p) => p[axis] === previous)!;
  }
  let best: Point | null = null;
  let bestD = radius;
  for (const p of values) {
    const d = Math.abs(p[axis] - value);
    if (d <= bestD) {
      best = p;
      bestD = d;
    }
  }
  return best;
}

/** Snaps the cursor for drawing / editing wires. */
export function computeSnap(req: SnapRequest): SnapResult {
  const { cursor, settings, scene, anchor, previous } = req;
  const active = settings.enabled && !req.bypass;
  const radius = settings.threshold / Math.max(req.zoom, 1e-3);

  if (req.electrical) {
    const electrical = electricalTarget(req, active, radius);
    if (electrical) return electrical;
  }
  if (!active) return { pos: cursor, attachment: null, target: null, applied: [], guides: [] };

  const skip = req.skipGuidePoints ?? [];
  const guidePoints = (settings.guide ? [...scene.guidePoints, ...(anchor ? [anchor] : [])] : []).filter(
    (p) => !skip.some((s) => dist2(s, p) < 1e-9),
  );
  const applied: SnapAid[] = [];
  const guides: SnapGuide[] = [];
  const lock = findDirectionLock(req, radius);

  if (lock && anchor) {
    const { dir } = lock;
    const t0 = (cursor.x - anchor.x) * dir.x + (cursor.y - anchor.y) * dir.y;
    const along = (t: number) => ({ x: anchor.x + dir.x * t, y: anchor.y + dir.y * t });
    let t = t0;
    let chosen: SnapAid | null = null;
    let guide: SnapGuide | null = null;
    if (settings.length) {
      const step = Math.max(1, settings.lengthStep);
      const rounded = Math.max(step, Math.round(t0 / step) * step);
      if (Math.abs(rounded - t0) <= radius) {
        t = rounded;
        chosen = 'length';
      }
    }
    if (!chosen && guidePoints.length) {
      let best = radius;
      for (const g of guidePoints) {
        if (Math.abs(dir.x) > 1e-6) {
          const tx = (g.x - anchor.x) / dir.x;
          if (tx > 0 && Math.abs(tx - t0) * Math.abs(dir.x) <= best && Math.abs(g.x - anchor.x) > 1e-6) {
            best = Math.abs(tx - t0) * Math.abs(dir.x);
            t = tx;
            chosen = 'guide';
            guide = { a: g, b: along(tx), kind: 'guide' };
          }
        }
        if (Math.abs(dir.y) > 1e-6) {
          const ty = (g.y - anchor.y) / dir.y;
          if (ty > 0 && Math.abs(ty - t0) * Math.abs(dir.y) <= best && Math.abs(g.y - anchor.y) > 1e-6) {
            best = Math.abs(ty - t0) * Math.abs(dir.y);
            t = ty;
            chosen = 'guide';
            guide = { a: g, b: along(ty), kind: 'guide' };
          }
        }
      }
    }
    if (!chosen && settings.grid) {
      const options: number[] = [];
      if (Math.abs(dir.x) > 1e-6) options.push((snapGrid(along(t0).x) - anchor.x) / dir.x);
      if (Math.abs(dir.y) > 1e-6) options.push((snapGrid(along(t0).y) - anchor.y) / dir.y);
      const best = options.filter((value) => value > 0).sort((p, q) => Math.abs(p - t0) - Math.abs(q - t0))[0];
      if (best !== undefined && Math.abs(best - t0) <= GRID) {
        t = best;
        chosen = 'grid';
      }
    }
    const pos = along(t);
    applied.push(lock.aid);
    if (chosen) applied.push(chosen);
    guides.push({ a: anchor, b: pos, kind: lock.aid === 'parallel' ? 'parallel' : 'angle' });
    if (lock.ref) guides.push({ ...lock.ref, kind: 'parallel' });
    if (guide) guides.push(guide);
    return { pos, attachment: null, target: null, applied, guides, lockedDirection: Math.atan2(dir.y, dir.x) };
  }

  // unconstrained direction: align each axis with a reference, otherwise with the grid
  let x = cursor.x;
  let y = cursor.y;
  let guideX: number | undefined;
  let guideY: number | undefined;
  const gx = nearestGuide(guidePoints, 'x', cursor.x, radius, previous?.guideX);
  const gy = nearestGuide(guidePoints, 'y', cursor.y, radius, previous?.guideY);
  if (gx) {
    x = gx.x;
    guideX = gx.x;
  } else if (settings.grid) x = snapGrid(x);
  if (gy) {
    y = gy.y;
    guideY = gy.y;
  } else if (settings.grid) y = snapGrid(y);
  if (gx || gy) applied.push('guide');
  if (settings.grid && (!gx || !gy)) applied.push('grid');
  const pos = { x, y };
  if (gx) guides.push({ a: gx, b: pos, kind: 'guide' });
  if (gy) guides.push({ a: gy, b: pos, kind: 'guide' });

  // regular spacing next to a nearby diagonal wire
  if (settings.parallel && !gx && !gy) {
    const spaced = parallelSpacing(scene, cursor, radius, req.skipWires);
    if (spaced) return { pos: spaced.pos, attachment: null, target: null, applied: ['parallel'], guides: [spaced.guide] };
  }
  // length step from the anchor when nothing else fixed the point
  if (settings.length && anchor && !settings.grid && !gx && !gy) {
    const v = { x: cursor.x - anchor.x, y: cursor.y - anchor.y };
    const length = Math.hypot(v.x, v.y);
    const step = Math.max(1, settings.lengthStep);
    const rounded = Math.max(step, Math.round(length / step) * step);
    if (length > 1e-6 && Math.abs(rounded - length) <= radius) {
      return { pos: { x: anchor.x + (v.x / length) * rounded, y: anchor.y + (v.y / length) * rounded }, attachment: null, target: null, applied: ['length'], guides };
    }
  }
  return { pos, attachment: null, target: null, applied, guides, guideX, guideY };
}

/** Keeps a new point a whole number of grid cells away from a nearby diagonal wire. */
function parallelSpacing(scene: SnapScene, cursor: Point, radius: number, skipWires?: ReadonlySet<string>) {
  let best: { pos: Point; guide: SnapGuide; d: number } | null = null;
  for (const wire of scene.wires) {
    if (skipWires?.has(wire.id)) continue;
    for (let i = 1; i < wire.pts.length; i++) {
      const a = wire.pts[i - 1];
      const b = wire.pts[i];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      if (length < 1e-6 || Math.abs(dx) < 1e-6 || Math.abs(dy) < 1e-6) continue;
      const n = { x: -dy / length, y: dx / length };
      const offset = (cursor.x - a.x) * n.x + (cursor.y - a.y) * n.y;
      const along = ((cursor.x - a.x) * dx + (cursor.y - a.y) * dy) / length;
      if (along < -GRID || along > length + GRID || Math.abs(offset) > GRID * 4) continue;
      const k = Math.round(offset / GRID);
      if (!k) continue;
      const delta = k * GRID - offset;
      if (Math.abs(delta) > radius || Math.abs(delta) >= (best?.d ?? Infinity)) continue;
      const pos = { x: cursor.x + n.x * delta, y: cursor.y + n.y * delta };
      const shift = { x: n.x * k * GRID, y: n.y * k * GRID };
      best = { pos, d: Math.abs(delta), guide: { a: { x: a.x + shift.x, y: a.y + shift.y }, b: { x: b.x + shift.x, y: b.y + shift.y }, kind: 'parallel' } };
    }
  }
  return best;
}
