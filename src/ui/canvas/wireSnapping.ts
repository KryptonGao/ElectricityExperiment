import { distanceSquared, nearestPolylineCrossing, pointsCoincide, projectOntoPolyline } from '../../circuit/geometry';
import type { Point, Wire, WireAttachment } from '../../circuit/types';

export type WiringHit = { kind: 'terminal'; key: string } | { kind: 'wire'; id: string };

export interface WireSnap {
  attachment: WireAttachment;
  pos: Point;
}

export interface WirePath {
  wire: Wire;
  pts: Point[];
}

export function wiringHit(element: Element | null): WiringHit | null {
  const terminal = element?.closest('[data-terminal]')?.getAttribute('data-terminal');
  if (terminal) return { kind: 'terminal', key: terminal };
  const wireId = element?.closest('[data-wire]')?.getAttribute('data-wire');
  if (wireId) return { kind: 'wire', id: wireId };
  const bend = element?.closest('[data-bend]')?.getAttribute('data-bend');
  return bend ? { kind: 'wire', id: bend.slice(0, bend.lastIndexOf('|')) } : null;
}

function pathEndsAt(path: WirePath, point: Point): boolean {
  return pointsCoincide(point, path.pts[0]) || pointsCoincide(point, path.pts[path.pts.length - 1]);
}

export function findWireCrossing(paths: readonly WirePath[], at: Point, radius: number) {
  const nearby = paths.filter(({ pts }) => (projectOntoPolyline(pts, at)?.distanceSquared ?? Infinity) <= radius ** 2);
  let nearest: { firstId: string; secondId: string; at: Point } | null = null;
  let bestRadius = radius;
  for (let firstIndex = 0; firstIndex < nearby.length - 1; firstIndex++) {
    for (let secondIndex = firstIndex + 1; secondIndex < nearby.length; secondIndex++) {
      const first = nearby[firstIndex];
      const second = nearby[secondIndex];
      const point = nearestPolylineCrossing(first.pts, second.pts, at, bestRadius);
      if (!point || (pathEndsAt(first, point) && pathEndsAt(second, point))) continue;
      bestRadius = Math.sqrt(distanceSquared(at, point));
      nearest = { firstId: first.wire.id, secondId: second.wire.id, at: point };
    }
  }
  return nearest;
}
