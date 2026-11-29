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
