/**
 * Unified data model for a circuit experiment.
 *
 * The document is plain JSON (serialisable to IndexedDB / files). Geometry is
 * shared between the realistic and the schematic view: both views place the
 * same terminals at the same positions and only differ in how they draw.
 */

export type Rotation = 0 | 90 | 180 | 270;

export interface Point {
  x: number;
  y: number;
}

export type ParamValue = number | boolean | string;
export type ParamRecord = Record<string, ParamValue>;

export interface ComponentInstance {
  id: string;
  type: string;
  /** Centre of the component in world coordinates. */
  x: number;
  y: number;
  rotation: Rotation;
  params: ParamRecord;
  /** Optional user label, e.g. "R1". */
  label?: string;
  /** Latched damage produced by the simulation (e.g. a burnt-out lamp filament). */
  damaged?: boolean;
}

export interface TerminalRef {
  componentId: string;
  terminalId: string;
}

export type WireColor = 'red' | 'black' | 'blue' | 'yellow' | 'green';
export type WireEnd = 'from' | 'to';
/**
 * Where a wire end lands: an existing terminal or node, a point on an existing wire (a branch node is
 * created there), or a free point on the bench (a dangling end node is created there).
 */
export type WireAttachment =
  | { kind: 'terminal'; ref: TerminalRef }
  | { kind: 'wire'; wireId: string; at: Point }
  | { kind: 'point'; at: Point };

export interface Wire {
  id: string;
  from: TerminalRef;
  to: TerminalRef;
  /** Intermediate bend points (world coordinates), from → to order. */
  points: Point[];
  color: WireColor;
}

export interface CircuitDoc {
  version: 1;
  templateId?: string;
  components: ComponentInstance[];
  wires: Wire[];
}

export function terminalKey(ref: TerminalRef): string {
  return `${ref.componentId}:${ref.terminalId}`;
}

export function emptyDoc(): CircuitDoc {
  return { version: 1, components: [], wires: [] };
}
