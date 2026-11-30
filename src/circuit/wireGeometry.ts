/**
 * Pure polyline helpers for wire routing. Geometry only: nothing here changes which terminals are
 * electrically connected.
 */
import { distanceSquared, GRID, pointsCoincide } from './geometry';
import type { Point } from './types';

const EPS = 1e-6;

export type Axis = 'h' | 'v' | null;

/** Orientation of a segment: horizontal, vertical, or neither (diagonal / zero length). */
export function axisOf(a: Point, b: Point): Axis {
  const horizontal = Math.abs(a.y - b.y) <= EPS;
  const vertical = Math.abs(a.x - b.x) <= EPS;
  if (horizontal && vertical) return null;
  return horizontal ? 'h' : vertical ? 'v' : null;
}

function collinear(a: Point, b: Point, c: Point): boolean {
  return Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) <= 1e-6 * Math.max(1, Math.hypot(c.x - a.x, c.y - a.y));
}

/**
 * Removes duplicate points and bends that sit on a straight line between their neighbours.
 * The first and last points are always kept. With `range`, only interior indices inside [from, to] are considered.
 */
export function simplifyPolyline(points: readonly Point[], range?: { from: number; to: number }): Point[] {
  const inRange = (i: number) => !range || (i >= range.from && i <= range.to);
  const result: Point[] = [];
  points.forEach((p, i) => {
    // duplicates are always redundant; keep the true last point
    if (result.length && pointsCoincide(result[result.length - 1], p)) {
      if (i === points.length - 1) result[result.length - 1] = p;
      return;
    }
    result.push(p);
  });
  if (result.length === 1 && points.length > 1) result.push(points[points.length - 1]);
  // collinear pass (repeat until stable, since removing one bend can expose another)
  let changed = true;
  while (changed && result.length > 2) {
    changed = false;
    for (let i = 1; i < result.length - 1; i++) {
      if (range && !inRange(points.indexOf(result[i]))) continue;
      if (collinear(result[i - 1], result[i], result[i + 1])) {
        result.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
  return result;
}

/** Corner for an L-shaped orthogonal leg from `a` to `b`. */
export function orthogonalCorner(a: Point, b: Point, horizontalFirst: boolean): Point {
  return horizontalFirst ? { x: b.x, y: a.y } : { x: a.x, y: b.y };
}

/** Whether an L route from `a` to `b` should start horizontally (follows the dominant axis). */
export function preferHorizontalFirst(a: Point, b: Point): boolean {
  return Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
}

/**
 * Turns a polyline into one made only of horizontal and vertical segments, keeping every original
 * point and inserting a corner wherever a segment is diagonal. Turns alternate so the route does not
 * double back on itself.
 */
export function orthogonalize(points: readonly Point[]): Point[] {
  if (points.length < 2) return points.slice();
  const result: Point[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const last = result[result.length - 1];
    const next = points[i];
    if (!axisOf(last, next) && !pointsCoincide(last, next)) {
      const previous = result.length >= 2 ? axisOf(result[result.length - 2], last) : null;
      const horizontalFirst = previous === 'h' ? false : previous === 'v' ? true : preferHorizontalFirst(last, next);
      result.push(orthogonalCorner(last, next, horizontalFirst));
    }
    result.push(next);
  }
  return simplifyPolyline(result);
}

export function isOrthogonal(points: readonly Point[]): boolean {
  for (let i = 1; i < points.length; i++) if (!axisOf(points[i - 1], points[i]) && !pointsCoincide(points[i - 1], points[i])) return false;
  return true;
}

export function polylineLength(points: readonly Point[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  return total;
}

/**
 * Re-routes one end of a polyline after that end moved from points[0] to `next`, keeping the style:
 * - an axis-aligned first leg stays axis-aligned (a corner is inserted where needed);
 * - a straight axis-aligned wire without bends becomes a Z route through its midpoint;
 * - diagonal legs simply stretch.
 */
export function rerouteStart(points: readonly Point[], next: Point, grid = GRID): Point[] {
  if (points.length < 2) return [next];
  const [start, first] = points;
  const rest = points.slice(1);
  if (pointsCoincide(start, next)) return points.slice();
  const axis = axisOf(start, first);
  if (!axis) return [next, ...rest];
  if (points.length === 2) {
    const end = first;
    if (axisOf(next, end) || pointsCoincide(next, end)) return [next, end];
    if (axis === 'h') {
      const mx = Math.round((next.x + end.x) / 2 / grid) * grid;
      return simplifyPolyline([next, { x: mx, y: next.y }, { x: mx, y: end.y }, end]);
    }
    const my = Math.round((next.y + end.y) / 2 / grid) * grid;
    return simplifyPolyline([next, { x: next.x, y: my }, { x: end.x, y: my }, end]);
  }
  const corner = axis === 'h' ? { x: first.x, y: next.y } : { x: next.x, y: first.y };
  return simplifyPolyline([next, corner, ...rest], { from: 1, to: 3 });
}

export function rerouteEnd(points: readonly Point[], next: Point, grid = GRID): Point[] {
  return rerouteStart([...points].reverse(), next, grid).reverse();
}

export interface Crossing {
  at: Point;
  firstId: string;
  secondId: string;
}

/**
 * Every place where two wires cross or touch without sharing a node there. Such crossings never
 * conduct; the user can join them explicitly.
 */
export function findCrossings(paths: readonly { id: string; pts: readonly Point[] }[]): Crossing[] {
  const found: Crossing[] = [];
  const boxes = paths.map(({ pts }) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) {
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    }
    return { x0, y0, x1, y1 };
  });
  for (let i = 0; i < paths.length; i++) {
    for (let j = i + 1; j < paths.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      if (a.x1 < b.x0 - EPS || b.x1 < a.x0 - EPS || a.y1 < b.y0 - EPS || b.y1 < a.y0 - EPS) continue;
      const first = paths[i].pts;
      const second = paths[j].pts;
      const ends = [first[0], first[first.length - 1]];
      const otherEnds = [second[0], second[second.length - 1]];
      for (let s = 1; s < first.length; s++) {
        for (let t = 1; t < second.length; t++) {
          const point = segmentIntersection(first[s - 1], first[s], second[t - 1], second[t]);
          if (!point) continue;
          // a shared end node is a real connection, not a crossing
          if (ends.some((e) => pointsCoincide(e, point)) && otherEnds.some((e) => pointsCoincide(e, point))) continue;
          if (found.some((c) => c.firstId === paths[i].id && c.secondId === paths[j].id && distanceSquared(c.at, point) < 1)) continue;
          found.push({ at: point, firstId: paths[i].id, secondId: paths[j].id });
        }
      }
    }
  }
  return found;
}

function segmentIntersection(a: Point, b: Point, c: Point, d: Point): Point | null {
  const r = { x: b.x - a.x, y: b.y - a.y };
  const s = { x: d.x - c.x, y: d.y - c.y };
  const denominator = r.x * s.y - r.y * s.x;
  if (Math.abs(denominator) < 1e-9) return null; // parallel or overlapping: no single crossing point
  const u = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / denominator;
  const v = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / denominator;
  if (u < -1e-9 || u > 1 + 1e-9 || v < -1e-9 || v > 1 + 1e-9) return null;
  return { x: a.x + u * r.x, y: a.y + u * r.y };
}
