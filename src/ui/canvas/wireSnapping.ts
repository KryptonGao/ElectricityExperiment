import { distanceSquared, nearestPolylineCrossing, pointsCoincide, projectOntoPolyline } from '../../circuit/geometry';
import type { Point, TerminalRef, Wire, WireAttachment } from '../../circuit/types';

export const WIRE_SNAP_PX = 12;

export type WiringHit = { kind: 'terminal'; key: string } | { kind: 'wire'; id: string };

export interface WireSnap {
  attachment: WireAttachment;
  pos: Point;
}

export interface WirePath {
  wire: Wire;
  pts: Point[];
}

interface SnapTerminal {
  key: string;
  ref: TerminalRef;
  pos: Point;
}

export function wiringHit(element: Element | null): WiringHit | null {
  const terminal = element?.closest('[data-terminal]')?.getAttribute('data-terminal');
  if (terminal) return { kind: 'terminal', key: terminal };
  const wireId = element?.closest('[data-wire]')?.getAttribute('data-wire');
  if (wireId) return { kind: 'wire', id: wireId };
  const bend = element?.closest('[data-bend]')?.getAttribute('data-bend');
  return bend ? { kind: 'wire', id: bend.slice(0, bend.lastIndexOf('|')) } : null;
}

export function snapWireEnd(
  at: Point,
  terminals: readonly SnapTerminal[],
  paths: readonly WirePath[],
  { hit, radius, skipTerminal, skipWire }: { hit: WiringHit | null; radius: number; skipTerminal?: string; skipWire?: string },
): WireSnap | null {
  const terminalTarget = ({ ref, pos }: SnapTerminal): WireSnap => ({ attachment: { kind: 'terminal', ref }, pos });
  if (hit?.kind === 'terminal') {
    const exact = terminals.find((terminal) => terminal.key === hit.key);
    return exact && exact.key !== skipTerminal ? terminalTarget(exact) : null;
  }
  const limit = radius ** 2;
  let terminalDistance = limit;
  let nearestTerminal: SnapTerminal | undefined;
  for (const terminal of terminals) {
    if (terminal.key === skipTerminal) continue;
    const distance = distanceSquared(at, terminal.pos);
    if (distance <= terminalDistance) {
      nearestTerminal = terminal;
      terminalDistance = distance;
    }
  }
  if (nearestTerminal) return terminalTarget(nearestTerminal);

  let nearest: WireSnap | null = null;
  let best = Infinity;
  const hitWire = hit?.kind === 'wire' ? hit.id : undefined;
  for (const { wire, pts } of paths) {
    if (wire.id === skipWire) continue;
    const projection = projectOntoPolyline(pts, at);
    if (!projection || (projection.distanceSquared > limit && wire.id !== hitWire) || projection.distanceSquared > best) continue;
    best = projection.distanceSquared;
    nearest = { attachment: { kind: 'wire', wireId: wire.id, at: projection.point }, pos: projection.point };
  }
  return nearest;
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
