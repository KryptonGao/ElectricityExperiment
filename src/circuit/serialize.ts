import { getDefinition } from './registry';
import type { CircuitDoc, ComponentInstance, Rotation, Wire, WireColor } from './types';

export const FILE_FORMAT = 'electricity-lab-experiment';

export interface ExperimentFile {
  format: typeof FILE_FORMAT;
  name: string;
  exportedAt: string;
  doc: CircuitDoc;
}

const ROTATIONS: Rotation[] = [0, 90, 180, 270];
const COLORS: WireColor[] = ['red', 'black', 'blue', 'yellow', 'green'];

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Validates and normalises untrusted JSON into a CircuitDoc. Throws with a readable message. */
export function parseDoc(raw: unknown): CircuitDoc {
  if (!isObj(raw)) throw new Error('文件内容不是有效的实验数据');
  if (raw.version !== 1) throw new Error(`不支持的实验文件版本：${String(raw.version)}`);
  if (!Array.isArray(raw.components) || !Array.isArray(raw.wires)) throw new Error('实验数据缺少元件或导线列表');

  const components: ComponentInstance[] = [];
  const ids = new Set<string>();
  for (const c of raw.components) {
    if (!isObj(c) || typeof c.id !== 'string' || typeof c.type !== 'string') throw new Error('元件数据格式错误');
    const def = getDefinition(c.type);
    if (!def) throw new Error(`未知的元件类型：${c.type}`);
    if (ids.has(c.id)) throw new Error(`元件 id 重复：${c.id}`);
    ids.add(c.id);
    const params = isObj(c.params) ? c.params : {};
    const clean: ComponentInstance['params'] = { ...def.defaultParams };
    for (const [k, v] of Object.entries(params)) {
      if (k in def.defaultParams && typeof v === typeof def.defaultParams[k]) clean[k] = v as never;
    }
    components.push({
      id: c.id,
      type: c.type,
      x: Number(c.x) || 0,
      y: Number(c.y) || 0,
      rotation: ROTATIONS.includes(c.rotation as Rotation) ? (c.rotation as Rotation) : 0,
      params: clean,
      label: typeof c.label === 'string' ? c.label : undefined,
      damaged: c.damaged === true ? true : undefined,
    });
  }

  const byId = new Map(components.map((c) => [c.id, c]));
  const validRef = (r: unknown) =>
    isObj(r) &&
    typeof r.componentId === 'string' &&
    typeof r.terminalId === 'string' &&
    !!getDefinition(byId.get(r.componentId)?.type ?? '')?.terminals.some((t) => t.id === r.terminalId);

  const wires: Wire[] = [];
  for (const w of raw.wires) {
    if (!isObj(w) || typeof w.id !== 'string' || !validRef(w.from) || !validRef(w.to)) continue; // drop dangling
    const pts = Array.isArray(w.points) ? w.points : [];
    wires.push({
      id: w.id,
      from: { ...(w.from as Wire['from']) },
      to: { ...(w.to as Wire['to']) },
      points: pts.filter(isObj).map((p) => ({ x: Number(p.x) || 0, y: Number(p.y) || 0 })),
      color: COLORS.includes(w.color as WireColor) ? (w.color as WireColor) : 'blue',
    });
  }
  return { version: 1, components, wires, ...(typeof raw.templateId === 'string' ? { templateId: raw.templateId } : {}) };
}

export function toExperimentFile(doc: CircuitDoc, name: string): ExperimentFile {
  return { format: FILE_FORMAT, name, exportedAt: new Date().toISOString(), doc };
}

export function parseExperimentFile(text: string): { name: string; doc: CircuitDoc } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('文件不是有效的 JSON');
  }
  if (isObj(raw) && raw.format === FILE_FORMAT) {
    return { name: typeof raw.name === 'string' ? raw.name : '导入的实验', doc: parseDoc(raw.doc) };
  }
  return { name: '导入的实验', doc: parseDoc(raw) };
}
