import { getDefinition } from './registry';
import type { CircuitDoc, ComponentInstance, ParamRecord, Point, Rotation, TerminalRef, Wire, WireColor } from './types';

let counter = 0;
export function uid(prefix: string): string {
  counter = (counter + 1) % 1e6;
  return `${prefix}_${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function nextLabel(doc: CircuitDoc, type: string): string {
  const def = getDefinition(type);
  const prefix = def?.labelPrefix ?? 'X';
  const used = new Set(doc.components.map((c) => c.label));
  for (let i = 1; ; i++) if (!used.has(`${prefix}${i}`)) return `${prefix}${i}`;
}

export function createComponent(
  doc: CircuitDoc,
  type: string,
  x: number,
  y: number,
  params: ParamRecord = {},
  rotation: Rotation = 0,
): ComponentInstance {
  const def = getDefinition(type);
  if (!def) throw new Error(`Unknown component type "${type}"`);
  return {
    id: uid(type),
    type,
    x,
    y,
    rotation,
    params: { ...def.defaultParams, ...params },
    label: nextLabel(doc, type),
  };
}

export function defaultWireColor(from: TerminalRef, doc: CircuitDoc): WireColor {
  const comp = doc.components.find((c) => c.id === from.componentId);
  const term = comp && getDefinition(comp.type)?.terminals.find((t) => t.id === from.terminalId);
  if (term?.polarity === 'positive') return 'red';
  if (term?.polarity === 'negative') return 'black';
  return 'blue';
}

export function createWire(doc: CircuitDoc, from: TerminalRef, to: TerminalRef, points: Point[] = [], color?: WireColor): Wire {
  return { id: uid('wire'), from, to, points, color: color ?? defaultWireColor(from, doc) };
}

/** Small fluent helper for building circuits in code (tests, templates). */
export class CircuitBuilder {
  doc: CircuitDoc = { version: 1, components: [], wires: [] };

  add(type: string, params: ParamRecord = {}, x = 0, y = 0, rotation: Rotation = 0): string {
    const c = createComponent(this.doc, type, x, y, params, rotation);
    this.doc.components.push(c);
    return c.id;
  }

  wire(a: string, ta: string, b: string, tb: string, points: Point[] = []): string {
    const w = createWire(this.doc, { componentId: a, terminalId: ta }, { componentId: b, terminalId: tb }, points);
    this.doc.wires.push(w);
    return w.id;
  }
}
