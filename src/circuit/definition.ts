/**
 * The extension point for lab components.
 *
 * A component definition describes, independently of any UI:
 *   - its footprint and terminals (shared by every view),
 *   - its editable parameters,
 *   - how it maps onto netlist primitives (`stamp`),
 *   - how solved voltages/currents turn into readings, visual state and faults (`analyze`).
 *
 * Adding a new component = writing one definition + one renderer and registering both.
 */

import type { SolveStatus } from '../engine/mna';
import type { NonlinearModel } from '../engine/netlist';
import type { ComponentInstance, ParamRecord, ParamValue } from './types';

export interface TerminalDef {
  id: string;
  /** Short label printed next to the binding post, e.g. "+", "0.6". */
  label: string;
  /** Position relative to the component centre, before rotation. Multiples of the grid. */
  x: number;
  y: number;
  polarity?: 'positive' | 'negative';
}

interface ParamBase {
  key: string;
  label: string;
  hint?: string;
}

export interface NumberParam extends ParamBase {
  kind: 'number';
  unit?: string;
  min: number;
  max: number;
  step: number;
  /** Show a slider in addition to the numeric input. */
  slider?: boolean;
  precision?: number;
}

export interface BooleanParam extends ParamBase {
  kind: 'boolean';
  onLabel: string;
  offLabel: string;
}

export interface SelectParam extends ParamBase {
  kind: 'select';
  options: { value: ParamValue; label: string }[];
}

export type ParamSchema = NumberParam | BooleanParam | SelectParam;

export type Severity = 'info' | 'warning' | 'danger';

export interface Fault {
  code: string;
  severity: Severity;
  message: string;
  componentId?: string;
}

export interface Reading {
  key: string;
  label: string;
  value: number;
  unit: string;
  displayValue?: string;
}

export interface ComponentAnalysis<S = unknown> {
  /** View-specific state consumed by renderers (pointer deflection, brightness …). */
  state: S;
  readings: Reading[];
  faults: Fault[];
  /** Set when the component must be latched as damaged (e.g. filament burnt). */
  damage?: boolean;
  /**
   * Voltage across / current through the component as seen from the circuit,
   * for components where that is meaningful (omitted for meters).
   */
  probe?: Probe;
}

export interface Probe {
  /** Voltage across the component (V). */
  voltage: number;
  /** Current through the component (A). */
  current: number;
}

export interface StampOptions {
  /** Marks a (near) zero-resistance path, used for short-circuit detection. */
  ideal?: boolean;
}

export interface StampContext {
  activated: boolean;
  /** Netlist node of one of this component's terminals. */
  node(terminalId: string): number;
  /** Allocates (or returns) a private internal node of this component. */
  internalNode(name: string): number;
  resistor(localId: string, a: number, b: number, resistance: number, opts?: StampOptions): void;
  vsource(localId: string, pos: number, neg: number, voltage: number): void;
  testSupply(localId: string, pos: number, neg: number, voltage: number, seriesResistance: number): void;
  nonlinear(localId: string, a: number, b: number, model: NonlinearModel): void;
}

export type ResistanceMeasurement =
  | { kind: 'value'; resistance: number }
  | { kind: 'open' | 'live' | 'unavailable' };

export interface AnalyzeContext {
  solveStatus: SolveStatus;
  measureResistance(t1: string, t2: string): ResistanceMeasurement;
  /** Solved current through a local element, a → b. 0 if the element was not stamped. */
  current(localId: string): number;
  hasElement(localId: string): boolean;
  /** Voltage between two terminals: V(t1) − V(t2). 0 if they are not connected at all. */
  voltage(t1: string, t2: string): number;
  /** Number of wires attached to a terminal. */
  wireCount(terminalId: string): number;
  /** True if two terminals are joined by an external near-zero-resistance path (wires, closed switches, ammeters…). */
  shorted(t1: string, t2: string): boolean;
  /** True if the two terminals are in the same electrically connected group. */
  connected(t1: string, t2: string): boolean;
}

export type ComponentCategory = 'wiring' | 'source' | 'control' | 'load' | 'resistance' | 'meter';

export interface ComponentDefinition<S = unknown> {
  type: string;
  name: string;
  /** Standard circuit-diagram name, shown in schematic view. */
  symbolName: string;
  aliases?: readonly string[];
  category: ComponentCategory;
  description: string;
  /** Footprint size (multiples of 40 so rotation keeps terminals on the grid). */
  size: { w: number; h: number };
  terminals: TerminalDef[];
  defaultParams: ParamRecord;
  paramSchema: ParamSchema[];
  /** Prefix for automatic labels, e.g. "R" → R1, R2… */
  labelPrefix: string;
  latch?: { message: string; restoreLabel: string; protective?: boolean };
  activateWhen?(comp: ComponentInstance, ctx: Pick<AnalyzeContext, 'voltage'>): boolean;
  stamp(comp: ComponentInstance, ctx: StampContext): void;
  analyze(comp: ComponentInstance, ctx: AnalyzeContext): ComponentAnalysis<S>;
}

/* ---------- Helpers shared by definitions ---------- */

export function num(comp: ComponentInstance, key: string, fallback = 0): number {
  const v = comp.params[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export function bool(comp: ComponentInstance, key: string, fallback = false): boolean {
  const v = comp.params[key];
  return typeof v === 'boolean' ? v : fallback;
}

/** Resistance used for wires and other ideal conductors. */
export const R_IDEAL = 1e-4;

export function defineComponent<S>(def: ComponentDefinition<S>): ComponentDefinition<S> {
  for (const t of def.terminals) {
    if (t.x % 20 !== 0 || t.y % 20 !== 0) throw new Error(`${def.type}: terminal ${t.id} not on grid`);
  }
  if (def.size.w % 40 !== 0 || def.size.h % 40 !== 0) throw new Error(`${def.type}: size must be multiples of 40`);
  return def;
}
