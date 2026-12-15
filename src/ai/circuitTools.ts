/**
 * Tools the AI assistant uses to read and build the circuit on the bench.
 *
 * Every tool works on plain CircuitDoc values through the same pure operations the editor uses, so
 * the result is indistinguishable from a circuit built by hand. Each tool call that changes the doc is
 * committed as one undoable step.
 */
import { JUNCTION_TYPE } from '../circuit/components/junction';
import type { ComponentDefinition, ParamSchema } from '../circuit/definition';
import { createComponent } from '../circuit/factory';
import { componentBounds, GRID, rotatePoint, snap, terminalRefPosition } from '../circuit/geometry';
import { getDefinition, listDefinitions } from '../circuit/registry';
import { simulate } from '../circuit/simulate';
import { emptyDoc, type CircuitDoc, type ComponentInstance, type ParamValue, type Point, type Rotation, type TerminalRef, type Wire, type WireColor } from '../circuit/types';
import { orthogonalize, simplifyPolyline } from '../circuit/wireGeometry';
import * as ops from '../store/docOps';
import { rerouteMovedWires } from '../store/wireOps';
import { TEMPLATES } from '../ui/templates';
import { parseArguments } from './providers/shared';
import type { ToolSpec } from './types';

export interface CircuitWorkspace {
  getDoc(): CircuitDoc;
  /** Replaces the doc as one undoable step. */
  commit(doc: CircuitDoc, info?: { templateName?: string }): void;
}

export interface ToolOutcome {
  ok: boolean;
  /** JSON-serialisable result for the model. */
  result: unknown;
  /** Short outcome for the chat UI. */
  summary: string;
  changed: boolean;
  /** Components added by this call (for fitting the view). */
  added?: number;
}

const COLORS: WireColor[] = ['red', 'black', 'blue', 'yellow', 'green'];
const ROTATIONS: Rotation[] = [0, 90, 180, 270];

/* ---------- Tool declarations ---------- */

const terminalRef = { type: 'string', description: '接线柱引用，格式“元件标签.接线柱 id”，例如 "E1.pos"、"A1.0.6"、"R1.a"；接线节点可只写标签 "J1"。' };

export const CIRCUIT_TOOLS: ToolSpec[] = [
  {
    name: 'get_circuit',
    description: '读取实验台上当前的电路：所有元件（标签、类型、位置、旋转、参数、各接线柱坐标及其连接）和所有导线。修改已有电路前先调用。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_component_types',
    description: '查询器材的详细信息：说明、尺寸、接线柱（相对中心的坐标、极性）、可调参数（范围、单位、选项、默认值）。',
    parameters: {
      type: 'object',
      properties: { types: { type: 'array', items: { type: 'string' }, description: '要查询的器材 type；省略则返回全部器材。' } },
      additionalProperties: false,
    },
  },
  {
    name: 'add_components',
    description: '向实验台添加一个或多个元件。坐标为元件中心的世界坐标（x 向右、y 向下，自动对齐 20 网格）。返回每个元件的标签和接线柱坐标。',
    parameters: {
      type: 'object',
      properties: {
        components: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              type: { type: 'string', description: '器材 type，例如 battery、switch、lamp、ammeter' },
              x: { type: 'number' },
              y: { type: 'number' },
              rotation: { type: 'number', enum: ROTATIONS, description: '顺时针旋转角度，默认 0' },
              label: { type: 'string', description: '可选的标签，默认自动编号（E1、S1、L1…）' },
              params: { type: 'object', description: '可选参数，键为参数 key', additionalProperties: true },
            },
            required: ['type', 'x', 'y'],
          },
        },
      },
      required: ['components'],
      additionalProperties: false,
    },
  },
  {
    name: 'connect_terminals',
    description: '用导线连接两个接线柱，导线自动横平竖直走线。同一个接线柱可以接多根导线（用于并联分支）。',
    parameters: {
      type: 'object',
      properties: {
        wires: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              from: terminalRef,
              to: terminalRef,
              color: { type: 'string', enum: COLORS, description: '可选导线颜色，默认按极性：正极红、负极黑、其余蓝' },
              via: {
                type: 'array',
                description: '可选折点（世界坐标），用来让导线绕开元件',
                items: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'] },
              },
            },
            required: ['from', 'to'],
          },
        },
      },
      required: ['wires'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_components',
    description: '修改已有元件：参数（如开关闭合、电压、电阻值、滑片位置）、位置、旋转、标签，或修复已损坏的元件。相连导线会自动重新走线。',
    parameters: {
      type: 'object',
      properties: {
        updates: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              component: { type: 'string', description: '元件标签或 id' },
              params: { type: 'object', additionalProperties: true },
              x: { type: 'number' },
              y: { type: 'number' },
              rotation: { type: 'number', enum: ROTATIONS },
              label: { type: 'string' },
              repair: { type: 'boolean', description: '修复烧坏的灯泡、熔断的保险丝等' },
            },
            required: ['component'],
          },
        },
      },
      required: ['updates'],
      additionalProperties: false,
    },
  },
  {
    name: 'delete_items',
    description: '删除元件（连同它的导线）、指定 id 的导线，或两个接线柱之间的导线。',
    parameters: {
      type: 'object',
      properties: {
        components: { type: 'array', items: { type: 'string' }, description: '元件标签或 id' },
        wires: { type: 'array', items: { type: 'string' }, description: '导线 id' },
        connections: {
          type: 'array',
          description: '删除直接连接这两个接线柱的导线',
          items: { type: 'object', properties: { from: terminalRef, to: terminalRef }, required: ['from', 'to'] },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'clear_circuit',
    description: '清空实验台上的所有元件和导线（可撤销）。只在用户要求重新搭建或清空时使用。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'simulate_circuit',
    description: '对当前电路做直流仿真，返回求解状态、故障/警告，以及各元件的读数和电压、电流。搭建或修改完成后调用以检查结果。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'load_example',
    description: `用内置示例实验替换当前电路（可撤销）。可选示例：${TEMPLATES.map((t) => `${t.id}（${t.name}）`).join('、')}。`,
    parameters: {
      type: 'object',
      properties: { id: { type: 'string', enum: TEMPLATES.map((t) => t.id) } },
      required: ['id'],
      additionalProperties: false,
    },
  },
];

/* ---------- References ---------- */

class ToolError extends Error {}

function labelOf(doc: CircuitDoc, comp: ComponentInstance): string {
  if (comp.label && doc.components.filter((other) => other.label === comp.label).length === 1) return comp.label;
  return comp.id;
}

function findComponent(doc: CircuitDoc, ref: unknown): ComponentInstance {
  const key = String(ref ?? '').trim();
  if (!key) throw new ToolError('缺少元件引用');
  const exact = doc.components.find((comp) => comp.id === key) ?? doc.components.filter((comp) => comp.label === key);
  if (!Array.isArray(exact)) return exact;
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) throw new ToolError(`标签 ${key} 不唯一，请改用元件 id`);
  const loose = doc.components.filter((comp) => comp.label?.toLowerCase() === key.toLowerCase());
  if (loose.length === 1) return loose[0];
  throw new ToolError(`找不到元件 ${key}`);
}

const POSITIVE = new Set(['+', 'pos', 'positive', '正', '正极']);
const NEGATIVE = new Set(['-', '−', 'neg', 'negative', '负', '负极', 'com']);

function resolveTerminal(doc: CircuitDoc, ref: unknown): { ref: TerminalRef; comp: ComponentInstance; text: string } {
  const text = String(ref ?? '').trim();
  const dot = text.indexOf('.');
  const comp = findComponent(doc, dot === -1 ? text : text.slice(0, dot));
  const def = getDefinition(comp.type)!;
  let terminalId: string | undefined;
  if (dot === -1) {
    if (def.terminals.length !== 1) throw new ToolError(`“${text}”缺少接线柱，可用：${def.terminals.map((t) => t.id).join('、')}`);
    terminalId = def.terminals[0].id;
  } else {
    const name = text.slice(dot + 1).trim();
    const normalized = name.replace('−', '-').toLowerCase();
    const terminal =
      def.terminals.find((t) => t.id === name) ??
      def.terminals.find((t) => t.id.toLowerCase() === normalized) ??
      def.terminals.find((t) => t.label.replace('−', '-').toLowerCase() === normalized && t.label !== '') ??
      (POSITIVE.has(normalized) ? def.terminals.filter((t) => t.polarity === 'positive') : NEGATIVE.has(normalized) ? def.terminals.filter((t) => t.polarity === 'negative') : []).find(
        (_t, _i, list) => list.length === 1,
      );
    if (!terminal) throw new ToolError(`${labelOf(doc, comp)} 没有接线柱“${name}”，可用：${def.terminals.map((t) => (t.label && t.label !== t.id ? `${t.id}(${t.label})` : t.id)).join('、')}`);
    terminalId = terminal.id;
  }
  return { ref: { componentId: comp.id, terminalId }, comp, text: `${labelOf(doc, comp)}.${terminalId}` };
}

function terminalText(doc: CircuitDoc, ref: TerminalRef): string {
  const comp = doc.components.find((item) => item.id === ref.componentId);
  return comp ? `${labelOf(doc, comp)}.${ref.terminalId}` : `${ref.componentId}.${ref.terminalId}`;
}

/* ---------- Values ---------- */

function round(value: number, digits = 4): number {
  if (!Number.isFinite(value) || value === 0) return value;
  return Number(value.toPrecision(digits));
}

function coerceParam(schema: ParamSchema | undefined, fallback: ParamValue, value: unknown): ParamValue {
  if (schema?.kind === 'number' || (!schema && typeof fallback === 'number')) {
    const number = typeof value === 'string' ? Number(value.trim()) : Number(value);
    if (typeof value === 'boolean' || !Number.isFinite(number)) throw new ToolError('应为数字');
    return schema?.kind === 'number' ? Math.min(schema.max, Math.max(schema.min, number)) : number;
  }
  if (schema?.kind === 'boolean' || (!schema && typeof fallback === 'boolean')) {
    if (typeof value === 'boolean') return value;
    if (value === 'true' || value === 1 || (schema?.kind === 'boolean' && value === schema.onLabel)) return true;
    if (value === 'false' || value === 0 || (schema?.kind === 'boolean' && value === schema.offLabel)) return false;
    throw new ToolError('应为 true 或 false');
  }
  if (schema?.kind === 'select') {
    const option = schema.options.find((o) => o.value === value) ?? schema.options.find((o) => String(o.value) === String(value) || o.label === value);
    if (!option) throw new ToolError(`可选值：${schema.options.map((o) => JSON.stringify(o.value)).join('、')}`);
    return option.value;
  }
  if (typeof value !== typeof fallback) throw new ToolError(`类型应为 ${typeof fallback}`);
  return value as ParamValue;
}

/** Validates params against the definition; unknown keys and bad values become warnings. */
function cleanParams(def: ComponentDefinition, input: unknown, warnings: string[], who: string): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  if (input === undefined || input === null) return out;
  if (typeof input !== 'object' || Array.isArray(input)) {
    warnings.push(`${who}：params 应为对象，已忽略`);
    return out;
  }
  for (const [key, value] of Object.entries(input)) {
    if (!(key in def.defaultParams) || key === 'automatic') {
      warnings.push(`${who}：没有参数 ${key}，可用：${def.paramSchema.map((p) => p.key).join('、') || '无'}`);
      continue;
    }
    try {
      out[key] = coerceParam(def.paramSchema.find((schema) => schema.key === key), def.defaultParams[key], value);
      if (typeof value === 'number' && typeof out[key] === 'number' && out[key] !== value) warnings.push(`${who}：${key}=${value} 超出范围，已调整为 ${out[key]}`);
    } catch (error) {
      warnings.push(`${who}：参数 ${key} ${error instanceof Error ? error.message : '无效'}，已忽略`);
    }
  }
  return out;
}

function gridPoint(value: unknown): Point {
  if (typeof value !== 'object' || value === null) throw new ToolError('坐标格式应为 {x, y}');
  const { x, y } = value as { x?: unknown; y?: unknown };
  if (!Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) throw new ToolError('坐标必须是数字');
  return { x: snap(Number(x)), y: snap(Number(y)) };
}

/* ---------- Geometry helpers ---------- */

function overlaps(doc: CircuitDoc, comp: ComponentInstance): string[] {
  const a = componentBounds(comp);
  return doc.components
    .filter((other) => other.id !== comp.id && other.type !== JUNCTION_TYPE)
    .filter((other) => {
      const b = componentBounds(other);
      return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    })
    .map((other) => labelOf(doc, other));
}

/** One grid step out of the component body in the terminal's direction (none for centred terminals). */
function terminalStub(doc: CircuitDoc, ref: TerminalRef): Point | null {
  const comp = doc.components.find((item) => item.id === ref.componentId);
  const terminal = comp && getDefinition(comp.type)?.terminals.find((t) => t.id === ref.terminalId);
  if (!comp || !terminal || (terminal.x === 0 && terminal.y === 0)) return null;
  const local = rotatePoint({ x: terminal.x, y: terminal.y }, comp.rotation);
  const def = getDefinition(comp.type)!;
  const vertical = comp.rotation === 90 || comp.rotation === 270;
  const halfW = (vertical ? def.size.h : def.size.w) / 2;
  const halfH = (vertical ? def.size.w : def.size.h) / 2;
  // Which edge the terminal sits closest to decides the exit direction.
  const dx = halfW - Math.abs(local.x);
  const dy = halfH - Math.abs(local.y);
  const position = { x: comp.x + local.x, y: comp.y + local.y };
  if (dy <= dx) return { x: position.x, y: position.y + Math.sign(local.y || 1) * GRID };
  return { x: position.x + Math.sign(local.x || 1) * GRID, y: position.y };
}

/** Bend points for an orthogonal wire between two terminals, through optional via points. */
export function routeWire(doc: CircuitDoc, from: TerminalRef, to: TerminalRef, via: Point[] = []): Point[] {
  const a = terminalRefPosition(doc, from);
  const b = terminalRefPosition(doc, to);
  if (!a || !b) return [];
  const startStub = terminalStub(doc, from);
  const endStub = terminalStub(doc, to);
  // Leave each terminal straight out of the component body, then route orthogonally;
  // simplification drops stubs that would only double back on the route.
  const path = [a, ...(startStub ? [startStub] : []), ...via, ...(endStub ? [endStub] : []), b];
  return simplifyPolyline(orthogonalize(path)).slice(1, -1);
}

/* ---------- Descriptions ---------- */

function describeParams(def: ComponentDefinition) {
  return def.paramSchema.map((schema) => {
    const base = { key: schema.key, label: schema.label, default: def.defaultParams[schema.key], ...(schema.hint ? { hint: schema.hint } : {}) };
    if (schema.kind === 'number') return { ...base, kind: 'number', unit: schema.unit, min: schema.min, max: schema.max, step: schema.step };
    if (schema.kind === 'boolean') return { ...base, kind: 'boolean', true: schema.onLabel, false: schema.offLabel };
    return { ...base, kind: 'select', options: schema.options.map((o) => ({ value: o.value, label: o.label })) };
  });
}

export function describeType(def: ComponentDefinition) {
  return {
    type: def.type,
    name: def.name,
    category: def.category,
    description: def.description,
    size: [def.size.w, def.size.h],
    terminals: def.terminals.map((t) => ({ id: t.id, label: t.label, at: [t.x, t.y], ...(t.polarity ? { polarity: t.polarity } : {}) })),
    params: describeParams(def),
  };
}

function describeComponent(doc: CircuitDoc, comp: ComponentInstance) {
  const def = getDefinition(comp.type)!;
  const terminals: Record<string, { at: [number, number]; wires: string[] }> = {};
  for (const terminal of def.terminals) {
    const ref = { componentId: comp.id, terminalId: terminal.id };
    const at = terminalRefPosition(doc, ref)!;
    const wires = doc.wires.flatMap((wire) => {
      if (wire.from.componentId === comp.id && wire.from.terminalId === terminal.id) return [terminalText(doc, wire.to)];
      if (wire.to.componentId === comp.id && wire.to.terminalId === terminal.id) return [terminalText(doc, wire.from)];
      return [];
    });
    terminals[terminal.id] = { at: [at.x, at.y], wires };
  }
  const params = comp.type === JUNCTION_TYPE ? {} : comp.params;
  return {
    label: labelOf(doc, comp),
    id: comp.id,
    type: comp.type,
    name: def.name,
    x: comp.x,
    y: comp.y,
    rotation: comp.rotation,
    ...(Object.keys(params).length ? { params } : {}),
    ...(comp.damaged ? { damaged: true } : {}),
    terminals,
  };
}

export function describeCircuit(doc: CircuitDoc) {
  return {
    components: doc.components.map((comp) => describeComponent(doc, comp)),
    wires: doc.wires.map((wire: Wire) => ({ id: wire.id, from: terminalText(doc, wire.from), to: terminalText(doc, wire.to), color: wire.color })),
  };
}

export function describeSimulation(doc: CircuitDoc) {
  const result = simulate(doc);
  const label = (id?: string) => {
    const comp = id ? doc.components.find((item) => item.id === id) : undefined;
    return comp ? labelOf(doc, comp) : undefined;
  };
  return {
    status: result.status === 'ok' ? '正常' : result.status === 'singular' ? '无解' : '未收敛',
    faults: result.faults.map((fault) => ({ severity: fault.severity, component: label(fault.componentId), message: fault.message })),
    components: doc.components.flatMap((comp) => {
      if (comp.type === JUNCTION_TYPE) return [];
      const analysis = result.components[comp.id];
      if (!analysis) return [];
      const readings = analysis.readings.map((reading) => `${reading.label} ${reading.displayValue ?? `${round(reading.value)} ${reading.unit}`}`);
      return [
        {
          component: labelOf(doc, comp),
          type: comp.type,
          ...(readings.length ? { readings } : {}),
          ...(analysis.probe ? { voltage: `${round(analysis.probe.voltage)} V`, current: `${round(analysis.probe.current)} A` } : {}),
          ...(comp.damaged ? { damaged: true } : {}),
        },
      ];
    }),
  };
}

/* ---------- Execution ---------- */

type Args = Record<string, unknown>;

function list(value: unknown, name: string): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new ToolError(`${name} 应为数组`);
  return value;
}

function addComponents(ws: CircuitWorkspace, args: Args): ToolOutcome {
  let doc = ws.getDoc();
  const items = list(args.components, 'components');
  if (!items.length) throw new ToolError('components 不能为空');
  const created: unknown[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];
  items.forEach((raw, index) => {
    const item = (typeof raw === 'object' && raw ? raw : {}) as Args;
    const who = `第 ${index + 1} 个元件`;
    const def = getDefinition(String(item.type ?? ''));
    if (!def) {
      errors.push(`${who}：未知器材 type “${String(item.type)}”`);
      return;
    }
    let at: Point;
    try {
      at = gridPoint(item);
    } catch (error) {
      errors.push(`${who}：${(error as Error).message}`);
      return;
    }
    const rotation = ROTATIONS.includes(Number(item.rotation) as Rotation) ? (Number(item.rotation) as Rotation) : 0;
    const params = cleanParams(def, item.params, warnings, `${who}(${def.type})`);
    const comp = createComponent(doc, def.type, at.x, at.y, params, rotation);
    if (typeof item.label === 'string' && item.label.trim()) {
      const label = item.label.trim();
      if (doc.components.some((other) => other.label === label)) warnings.push(`${who}：标签 ${label} 已被使用，改为 ${comp.label}`);
      else comp.label = label;
    }
    doc = { ...doc, components: [...doc.components, comp] };
    const hit = overlaps(doc, comp);
    if (hit.length) warnings.push(`${comp.label} 与 ${hit.join('、')} 重叠，请移动位置`);
    created.push(describeComponent(doc, comp));
  });
  if (created.length) ws.commit(doc);
  const names = created.map((c) => (c as { label: string }).label);
  return {
    ok: errors.length === 0,
    result: { created, ...(warnings.length ? { warnings } : {}), ...(errors.length ? { errors } : {}) },
    summary: created.length ? `添加了 ${names.join('、')}` : '未添加元件',
    changed: created.length > 0,
    added: created.length,
  };
}

function connectTerminals(ws: CircuitWorkspace, args: Args): ToolOutcome {
  let doc = ws.getDoc();
  const items = list(args.wires, 'wires');
  if (!items.length) throw new ToolError('wires 不能为空');
  const connected: string[] = [];
  const skipped: string[] = [];
  const errors: string[] = [];
  for (const raw of items) {
    const item = (typeof raw === 'object' && raw ? raw : {}) as Args;
    try {
      const from = resolveTerminal(doc, item.from);
      const to = resolveTerminal(doc, item.to);
      if (from.ref.componentId === to.ref.componentId && from.ref.terminalId === to.ref.terminalId) throw new ToolError(`${from.text} 不能连到自身`);
      const same = (a: TerminalRef, b: TerminalRef) => a.componentId === b.componentId && a.terminalId === b.terminalId;
      if (doc.wires.some((w) => (same(w.from, from.ref) && same(w.to, to.ref)) || (same(w.from, to.ref) && same(w.to, from.ref)))) {
        skipped.push(`${from.text} ↔ ${to.text} 已经连接`);
        continue;
      }
      const via = list(item.via, 'via').map(gridPoint);
      const added = ops.addWire(doc, from.ref, to.ref, routeWire(doc, from.ref, to.ref, via));
      if (!added.id) throw new ToolError(`无法连接 ${from.text} 和 ${to.text}`);
      doc = added.doc;
      if (typeof item.color === 'string' && COLORS.includes(item.color as WireColor)) doc = ops.setWireColor(doc, added.id, item.color as WireColor);
      connected.push(`${from.text} → ${to.text}`);
    } catch (error) {
      if (!(error instanceof ToolError)) throw error;
      errors.push(error.message);
    }
  }
  if (connected.length) ws.commit(doc);
  return {
    ok: errors.length === 0,
    result: { connected, ...(skipped.length ? { skipped } : {}), ...(errors.length ? { errors } : {}) },
    summary: connected.length ? `连接了 ${connected.length} 根导线` : '未连接导线',
    changed: connected.length > 0,
  };
}

function updateComponents(ws: CircuitWorkspace, args: Args): ToolOutcome {
  let doc = ws.getDoc();
  const items = list(args.updates, 'updates');
  if (!items.length) throw new ToolError('updates 不能为空');
  const updated: string[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];
  for (const raw of items) {
    const item = (typeof raw === 'object' && raw ? raw : {}) as Args;
    try {
      const comp = findComponent(doc, item.component);
      const def = getDefinition(comp.type)!;
      const who = labelOf(doc, comp);
      const changes: string[] = [];
      for (const [key, value] of Object.entries(cleanParams(def, item.params, warnings, who))) {
        const next = ops.setParam(doc, comp.id, key, value);
        if (next !== doc) changes.push(`${key}=${JSON.stringify(value)}`);
        doc = next;
      }
      const before = doc;
      let moved = false;
      if (item.x !== undefined || item.y !== undefined) {
        const current = doc.components.find((c) => c.id === comp.id)!;
        const at = gridPoint({ x: item.x ?? current.x, y: item.y ?? current.y });
        const next = ops.moveComponent(doc, comp.id, at.x, at.y);
        if (next !== doc) {
          doc = next;
          moved = true;
          changes.push(`位置 (${at.x}, ${at.y})`);
        }
      }
      if (item.rotation !== undefined) {
        const rotation = Number(item.rotation) as Rotation;
        if (!ROTATIONS.includes(rotation)) throw new ToolError(`${who}：rotation 只能是 0/90/180/270`);
        const current = doc.components.find((c) => c.id === comp.id)!;
        if (comp.type !== JUNCTION_TYPE && current.rotation !== rotation) {
          doc = { ...doc, components: doc.components.map((c) => (c.id === comp.id ? { ...c, rotation } : c)) };
          moved = true;
          changes.push(`旋转 ${rotation}°`);
        }
      }
      if (moved) doc = rerouteMovedWires(before, doc, [comp.id]);
      if (typeof item.label === 'string' && item.label.trim() && item.label.trim() !== comp.label) {
        const label = item.label.trim();
        if (doc.components.some((other) => other.label === label)) warnings.push(`${who}：标签 ${label} 已被使用，未修改`);
        else {
          doc = ops.setLabel(doc, comp.id, label);
          changes.push(`标签 ${label}`);
        }
      }
      if (item.repair === true && comp.damaged) {
        doc = ops.setDamaged(doc, [comp.id], false);
        if (comp.type === 'circuitBreaker') doc = ops.setParam(doc, comp.id, 'closed', true);
        changes.push('已修复');
      }
      if (moved) {
        const hit = overlaps(doc, doc.components.find((c) => c.id === comp.id)!);
        if (hit.length) warnings.push(`${who} 与 ${hit.join('、')} 重叠`);
      }
      if (changes.length) updated.push(`${labelOf(doc, doc.components.find((c) => c.id === comp.id)!)}：${changes.join('，')}`);
    } catch (error) {
      if (!(error instanceof ToolError)) throw error;
      errors.push(error.message);
    }
  }
  if (updated.length) ws.commit(doc);
  return {
    ok: errors.length === 0,
    result: { updated, ...(warnings.length ? { warnings } : {}), ...(errors.length ? { errors } : {}) },
    summary: updated.length ? `修改了 ${updated.length} 个元件` : '没有修改',
    changed: updated.length > 0,
  };
}

function deleteItems(ws: CircuitWorkspace, args: Args): ToolOutcome {
  let doc = ws.getDoc();
  const removed: string[] = [];
  const errors: string[] = [];
  const componentIds: string[] = [];
  for (const ref of list(args.components, 'components')) {
    try {
      const comp = findComponent(doc, ref);
      componentIds.push(comp.id);
      removed.push(labelOf(doc, comp));
    } catch (error) {
      errors.push((error as Error).message);
    }
  }
  const wireIds = new Set<string>();
  for (const ref of list(args.wires, 'wires')) {
    if (doc.wires.some((wire) => wire.id === ref)) wireIds.add(String(ref));
    else errors.push(`找不到导线 ${String(ref)}`);
  }
  for (const raw of list(args.connections, 'connections')) {
    const item = (typeof raw === 'object' && raw ? raw : {}) as Args;
    try {
      const a = resolveTerminal(doc, item.from);
      const b = resolveTerminal(doc, item.to);
      const same = (x: TerminalRef, y: TerminalRef) => x.componentId === y.componentId && x.terminalId === y.terminalId;
      const found = doc.wires.filter((w) => (same(w.from, a.ref) && same(w.to, b.ref)) || (same(w.from, b.ref) && same(w.to, a.ref)));
      if (!found.length) errors.push(`${a.text} 和 ${b.text} 之间没有直接相连的导线`);
      found.forEach((wire) => wireIds.add(wire.id));
    } catch (error) {
      errors.push((error as Error).message);
    }
  }
  if (wireIds.size) {
    doc = ops.removeWires(doc, [...wireIds]);
    removed.push(`${wireIds.size} 根导线`);
  }
  if (componentIds.length) doc = ops.removeComponents(doc, componentIds);
  const changed = doc !== ws.getDoc();
  if (changed) ws.commit(doc);
  return {
    ok: errors.length === 0,
    result: { removed, ...(errors.length ? { errors } : {}) },
    summary: removed.length ? `删除了 ${removed.join('、')}` : '没有删除',
    changed,
  };
}

function execute(name: string, args: Args, ws: CircuitWorkspace): ToolOutcome {
  switch (name) {
    case 'get_circuit': {
      const doc = ws.getDoc();
      return { ok: true, result: describeCircuit(doc), summary: `读取电路：${doc.components.length} 个元件，${doc.wires.length} 根导线`, changed: false };
    }
    case 'get_component_types': {
      const wanted = list(args.types, 'types').map(String);
      const defs = wanted.length ? wanted.map((type) => getDefinition(type)) : listDefinitions().filter((def) => def.type !== JUNCTION_TYPE);
      const unknown = wanted.filter((_type, i) => !defs[i]);
      const found = defs.filter((def): def is ComponentDefinition => !!def);
      return {
        ok: unknown.length === 0,
        result: { types: found.map(describeType), ...(unknown.length ? { errors: [`未知器材：${unknown.join('、')}`] } : {}) },
        summary: `查询器材：${found.map((def) => def.name).join('、') || '无'}`,
        changed: false,
      };
    }
    case 'add_components':
      return addComponents(ws, args);
    case 'connect_terminals':
      return connectTerminals(ws, args);
    case 'update_components':
      return updateComponents(ws, args);
    case 'delete_items':
      return deleteItems(ws, args);
    case 'clear_circuit': {
      const had = ws.getDoc().components.length;
      if (had) ws.commit(emptyDoc());
      return { ok: true, result: { cleared: had }, summary: had ? '清空了实验台' : '实验台本来就是空的', changed: had > 0 };
    }
    case 'simulate_circuit': {
      const report = describeSimulation(ws.getDoc());
      const problems = report.faults.filter((fault) => fault.severity !== 'info').length;
      return { ok: true, result: report, summary: problems ? `仿真完成，发现 ${problems} 个问题` : '仿真完成，电路正常', changed: false };
    }
    case 'load_example': {
      const template = TEMPLATES.find((item) => item.id === args.id);
      if (!template) throw new ToolError(`没有示例 ${String(args.id)}`);
      const doc = { ...template.build(), templateId: template.id };
      ws.commit(doc, { templateName: template.name });
      return { ok: true, result: { loaded: template.name, ...describeCircuit(doc) }, summary: `载入示例「${template.name}」`, changed: true, added: doc.components.length };
    }
    default:
      throw new ToolError(`未知工具 ${name}`);
  }
}

export function executeCircuitTool(name: string, argsText: string, ws: CircuitWorkspace): ToolOutcome {
  if (argsText.trim()) {
    try {
      JSON.parse(argsText);
    } catch {
      return { ok: false, result: { ok: false, error: '参数不是有效的 JSON，请重新调用。' }, summary: '参数格式错误', changed: false };
    }
  }
  try {
    return execute(name, parseArguments(argsText), ws);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, result: { ok: false, error: message }, summary: message, changed: false };
  }
}

export const TOOL_LABEL: Record<string, { running: string; icon: string }> = {
  get_circuit: { running: '正在读取电路', icon: 'eye' },
  get_component_types: { running: '正在查询器材', icon: 'book' },
  add_components: { running: '正在放置元件', icon: 'plus' },
  connect_terminals: { running: '正在连接导线', icon: 'wire' },
  update_components: { running: '正在调整元件', icon: 'sliders' },
  delete_items: { running: '正在删除', icon: 'trash' },
  clear_circuit: { running: '正在清空实验台', icon: 'eraser' },
  simulate_circuit: { running: '正在仿真', icon: 'gauge' },
  load_example: { running: '正在载入示例', icon: 'book' },
};
