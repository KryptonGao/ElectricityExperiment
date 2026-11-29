/**
 * Netlist primitives understood by the MNA solver.
 *
 * The engine knows nothing about batteries, lamps or meters — the circuit
 * layer translates every lab component into these primitive elements.
 * Node indices are 0-based; every element carries a unique string id so the
 * caller can look up the solved branch current afterwards.
 *
 * Sign convention: an element's current is the current flowing *through the
 * element from terminal `a` to terminal `b`* (for voltage sources: from `pos`
 * to `neg` inside the source; a source delivering power therefore reports a
 * negative current).
 */

export interface ResistorElement {
  kind: 'resistor';
  id: string;
  a: number;
  b: number;
  /** Ohms. Must be > 0. */
  resistance: number;
}

export interface VoltageSourceElement {
  kind: 'vsource';
  id: string;
  pos: number;
  neg: number;
  /** Volts, V(pos) - V(neg). */
  voltage: number;
}

export interface CurrentSourceElement {
  kind: 'isource';
  id: string;
  /** Current flows from `a` through the source to `b`. */
  a: number;
  b: number;
  current: number;
}

/** A two-terminal device with a nonlinear (but monotonic) I–V curve. */
export interface NonlinearModel {
  /** Current from a to b for a voltage v = V(a) - V(b). */
  current(v: number): number;
  /** Small-signal conductance dI/dV at v. Must be > 0. */
  conductance(v: number): number;
}

export interface NonlinearElement {
  kind: 'nonlinear';
  id: string;
  a: number;
  b: number;
  model: NonlinearModel;
}

export type NetElement = ResistorElement | VoltageSourceElement | CurrentSourceElement | NonlinearElement;

export interface Netlist {
  nodeCount: number;
  elements: NetElement[];
}

export function isEnergizedSource(element: NetElement): boolean {
  return (element.kind === 'vsource' && element.voltage !== 0) || (element.kind === 'isource' && element.current !== 0);
}

export function elementNodes(el: NetElement): [number, number] {
  return el.kind === 'vsource' ? [el.pos, el.neg] : [el.a, el.b];
}
