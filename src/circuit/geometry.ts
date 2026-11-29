import { getDefinition } from './registry';
import type { CircuitDoc, ComponentInstance, Point, Rotation, TerminalRef } from './types';

export const GRID = 20;

export function snap(v: number, grid = GRID): number {
  return Math.round(v / grid) * grid;
}

export function rotatePoint(p: Point, rotation: Rotation): Point {
  switch (rotation) {
    case 0:
      return { x: p.x, y: p.y };
    case 90:
      return { x: -p.y, y: p.x };
    case 180:
      return { x: -p.x, y: -p.y };
    case 270:
      return { x: p.y, y: -p.x };
  }
}

/** Inverse of rotatePoint. */
export function unrotatePoint(p: Point, rotation: Rotation): Point {
  return rotatePoint(p, ((360 - rotation) % 360) as Rotation);
}

export function terminalPosition(comp: ComponentInstance, terminalId: string): Point | null {
  const t = getDefinition(comp.type)?.terminals.find((t) => t.id === terminalId);
  if (!t) return null;
  const r = rotatePoint({ x: t.x, y: t.y }, comp.rotation);
  return { x: comp.x + r.x, y: comp.y + r.y };
}

export function terminalRefPosition(doc: CircuitDoc, ref: TerminalRef): Point | null {
  const comp = doc.components.find((c) => c.id === ref.componentId);
  return comp ? terminalPosition(comp, ref.terminalId) : null;
}

/** Axis-aligned bounding box of a component in world space. */
export function componentBounds(comp: ComponentInstance): { x: number; y: number; w: number; h: number } {
  const def = getDefinition(comp.type);
  const { w, h } = def?.size ?? { w: 40, h: 40 };
  const vertical = comp.rotation === 90 || comp.rotation === 270;
  const bw = vertical ? h : w;
  const bh = vertical ? w : h;
  return { x: comp.x - bw / 2, y: comp.y - bh / 2, w: bw, h: bh };
}

export function docBounds(doc: CircuitDoc): { x: number; y: number; w: number; h: number } | null {
  if (!doc.components.length) return null;
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const c of doc.components) {
    const b = componentBounds(c);
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.w);
    y1 = Math.max(y1, b.y + b.h);
  }
  for (const w of doc.wires)
    for (const p of w.points) {
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Full polyline of a wire: start terminal, bend points, end terminal. */
export function wirePolyline(doc: CircuitDoc, wire: { from: TerminalRef; to: TerminalRef; points: Point[] }): Point[] | null {
  const a = terminalRefPosition(doc, wire.from);
  const b = terminalRefPosition(doc, wire.to);
  if (!a || !b) return null;
  return [a, ...wire.points, b];
}

export function pointsCoincide(first: Point, second: Point): boolean {
  return distanceSquared(first, second) <= 1e-12;
}

export function distanceSquared(first: Point, second: Point): number {
  return (first.x - second.x) ** 2 + (first.y - second.y) ** 2;
}

interface PolylineProjection {
  point: Point;
  segmentIndex: number;
  distanceSquared: number;
}

export function projectOntoPolyline(points: readonly Point[], at: Point): PolylineProjection | null {
  let nearest: PolylineProjection | null = null;
  for (let segmentIndex = 0; segmentIndex < points.length - 1; segmentIndex++) {
    const start = points[segmentIndex];
    const end = points[segmentIndex + 1];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const lengthSquared = dx * dx + dy * dy;
    const fraction = lengthSquared ? ((at.x - start.x) * dx + (at.y - start.y) * dy) / lengthSquared : 0;
    const point = fraction <= 0 ? start : fraction >= 1 ? end : { x: start.x + fraction * dx, y: start.y + fraction * dy };
    const distance = distanceSquared(at, point);
    if (distance < (nearest?.distanceSquared ?? Infinity)) nearest = { point, segmentIndex, distanceSquared: distance };
  }
  return nearest;
}

export function nearestPolylineCrossing(first: readonly Point[], second: readonly Point[], at: Point, radius: number): Point | null {
  let nearest: Point | null = null;
  let best = radius ** 2;
  for (let firstIndex = 1; firstIndex < first.length; firstIndex++) {
    const start = first[firstIndex - 1];
    const firstDx = first[firstIndex].x - start.x;
    const firstDy = first[firstIndex].y - start.y;
    for (let secondIndex = 1; secondIndex < second.length; secondIndex++) {
      const other = second[secondIndex - 1];
      const secondDx = second[secondIndex].x - other.x;
      const secondDy = second[secondIndex].y - other.y;
      const determinant = firstDx * secondDy - firstDy * secondDx;
      if (!determinant) continue;
      const offsetX = other.x - start.x;
      const offsetY = other.y - start.y;
      const alongFirst = (offsetX * secondDy - offsetY * secondDx) / determinant;
      const alongSecond = (offsetX * firstDy - offsetY * firstDx) / determinant;
      if (alongFirst < 0 || alongFirst > 1 || alongSecond < 0 || alongSecond > 1) continue;
      const point = { x: start.x + alongFirst * firstDx, y: start.y + alongFirst * firstDy };
      const distance = distanceSquared(at, point);
      if (distance > best) continue;
      best = distance;
      nearest = point;
    }
  }
  return nearest;
}
