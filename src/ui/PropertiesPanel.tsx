import { useEffect, useState } from 'react';
import { getDefinition } from '../circuit/registry';
import type { Fault, NumberParam, ParamSchema } from '../circuit/definition';
import { JUNCTION_TYPE } from '../circuit/components/junction';
import type { MeterState } from '../circuit/components/meters';
import type { ComponentInstance, Wire, WireColor } from '../circuit/types';
import { useEditor } from '../store/editorStore';
import { useSimulation } from './simulation';
import { HeaterHeatReading } from './HeaterHeat';
import { EnergyReading } from './EnergyMeters';
import { TEMPLATES } from './templates';
import { formatProbe, formatReading } from './format';
import { Icon } from './Icon';
import { canvasApi } from './canvas/Canvas';
import { WIRE_COLORS } from './canvas/WireView';
import { isDanglingEnd, wiresAt } from '../store/wireOps';
import { GLASS_PANEL, PROPERTIES_WIDTH, panelMotion, propertiesRight } from './layout';

const SEVERITY_STYLE: Record<Fault['severity'], string> = {
  danger: 'border-red-200 bg-red-50 text-red-800',
  warning: 'border-amber-200 bg-amber-50 text-amber-800',
  info: 'border-sky-200 bg-sky-50 text-sky-800',
};

export function FaultItem({ fault, onClick, prefix }: { fault: Fault; onClick?: () => void; prefix?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick}
      className={`flex w-full items-start gap-2 rounded-lg border px-2.5 py-2 text-left text-[12px] leading-snug ${SEVERITY_STYLE[fault.severity]} ${onClick ? 'hover:brightness-95' : ''}`}
    >
      <Icon name={fault.severity === 'info' ? 'info' : 'alert'} size={14} className="mt-0.5 shrink-0" />
      <span>
        {prefix && <b className="mr-1 font-semibold">{prefix}</b>}
        {fault.message}
      </span>
    </button>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-slate-100 px-4 py-3">
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{title}</h3>
      {children}
    </section>
  );
}

function NumberField({ comp, schema }: { comp: ComponentInstance; schema: NumberParam }) {
  const value = Number(comp.params[schema.key]);
  const [draft, setDraft] = useState(String(value));
  const s = useEditor.getState;
  useEffect(() => setDraft(String(Number(value.toFixed(schema.precision ?? 3)))), [value, schema.precision]);

  const commit = () => {
    const v = Number(draft);
    if (!Number.isFinite(v)) return setDraft(String(value));
    const bounded = Math.min(schema.max, Math.max(schema.min, v));
    const committed = schema.precision === undefined ? bounded : Number(bounded.toFixed(schema.precision));
    s().setParam(comp.id, schema.key, committed);
    setDraft(String(committed));
  };

  return (
    <div>
      <div className="flex items-center gap-2">
        <input
          type="number"
          data-testid={`param-${schema.key}`}
          value={draft}
          min={schema.min}
          max={schema.max}
          step={schema.step}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
          className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[13px] tabular-nums text-slate-800 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
        />
        {schema.unit && <span className="w-6 shrink-0 text-[12px] text-slate-500">{schema.unit}</span>}
      </div>
      {schema.slider && (
        <input
          type="range"
          aria-label={`${schema.label}滑块`}
          data-testid={`slider-${schema.key}`}
          min={schema.min}
          max={schema.max}
          step={schema.step}
          value={value}
          onPointerDown={() => s().beginTransaction()}
          onPointerUp={() => s().commitTransaction()}
          onChange={(e) => s().setParam(comp.id, schema.key, Number(e.target.value))}
          className="mt-2 w-full accent-blue-600"
        />
      )}
    </div>
  );
}

function ParamEditor({ comp, schema }: { comp: ComponentInstance; schema: ParamSchema }) {
  const setParam = useEditor((s) => s.setParam);
  return (
    <label className="block">
      <span className="mb-1 block text-[12px] font-medium text-slate-600">{schema.label}</span>
      {schema.kind === 'number' && <NumberField comp={comp} schema={schema} />}
      {schema.kind === 'boolean' && (
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
          {[true, false].map((v) => (
            <button
              key={String(v)}
              type="button"
              data-testid={`param-${schema.key}-${v}`}
              aria-pressed={comp.params[schema.key] === v}
              onClick={() => setParam(comp.id, schema.key, v)}
              className={`rounded-md px-2 py-1 text-[12px] font-medium transition ${
                comp.params[schema.key] === v ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              {v ? schema.onLabel : schema.offLabel}
            </button>
          ))}
        </div>
      )}
      {schema.kind === 'select' && (
        <select
          value={String(comp.params[schema.key])}
          data-testid={`param-${schema.key}`}
          onChange={(e) => {
            const opt = schema.options.find((o) => String(o.value) === e.target.value);
            if (opt) setParam(comp.id, schema.key, opt.value);
          }}
          className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[13px] text-slate-800 outline-none focus:border-blue-400"
        >
          {schema.options.map((o) => (
            <option key={String(o.value)} value={String(o.value)}>
              {o.label}
            </option>
          ))}
        </select>
      )}
      {schema.hint && <span className="mt-1 block text-[11px] leading-snug text-slate-400">{schema.hint}</span>}
    </label>
  );
}

function MeterRange({ comp, state }: { comp: ComponentInstance; state: MeterState | undefined }) {
  const def = getDefinition(comp.type)!;
  const doc = useEditor((s) => s.doc);
  const switchRange = useEditor((s) => s.switchMeterRange);
  const rangeTerms = def.terminals.filter((t) => t.polarity === 'positive');
  const wired = (tid: string) => doc.wires.some((w) => (w.from.componentId === comp.id && w.from.terminalId === tid) || (w.to.componentId === comp.id && w.to.terminalId === tid));
  const active = rangeTerms.find((t) => wired(t.id));
  return (
    <div>
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
        {rangeTerms.map((t) => (
          <button
            key={t.id}
            type="button"
            data-testid={`range-${t.id}`}
            disabled={!active || active.id === t.id}
            onClick={() => active && switchRange(comp.id, active.id, t.id)}
            className={`rounded-md px-2 py-1 text-[12px] font-medium transition disabled:cursor-default ${
              active?.id === t.id ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-500 enabled:hover:text-slate-800'
            }`}
          >
            0–{t.label} {state?.unit ?? ''}
          </button>
        ))}
      </div>
      <p className="mt-1 text-[11px] leading-snug text-slate-400">
        {active ? '切换量程会把导线改接到对应的接线柱上。' : '量程由所接的“+”接线柱决定，请先接线。'}
      </p>
    </div>
  );
}

function ComponentPanel({ comp }: { comp: ComponentInstance }) {
  const def = getDefinition(comp.type)!;
  const sim = useSimulation();
  const a = sim.components[comp.id];
  const shorted = a?.faults.some((fault) => fault.code === 'source-short');
  const hasRangePosts = comp.type === 'ammeter' || comp.type === 'voltmeter';
  const editable = def.paramSchema.filter((param) => !(comp.type === 'circuitBreaker' && comp.damaged && param.key === 'closed'));
  const s = useEditor.getState;
  const [label, setLabel] = useState(comp.label ?? '');
  useEffect(() => setLabel(comp.label ?? ''), [comp.label]);

  return (
    <>
      <div className="border-b border-slate-100 px-4 py-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-slate-800">{def.name}</h2>
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            onBlur={() => label !== comp.label && s().setLabel(comp.id, label)}
            className="w-16 rounded-md border border-transparent bg-slate-100 px-2 py-0.5 text-right text-[12px] font-semibold text-slate-600 outline-none hover:border-slate-200 focus:border-blue-400 focus:bg-white"
            aria-label="标签"
          />
        </div>
        <p className="mt-1 text-[11.5px] leading-relaxed text-slate-500">{def.description}</p>
      </div>

      {a && a.readings.length > 0 && (
        <Section title="实时读数">
          <div className="grid grid-cols-2 gap-2" data-testid="readings">
            {a.readings.map((r) => (
              <div key={r.key} className={`rounded-lg bg-slate-50 px-2.5 py-2 ${r.key === 'value' ? 'col-span-2 bg-blue-50' : ''}`}>
                <div className="text-[10.5px] text-slate-500">{r.label}</div>
                <div
                  className={`font-semibold tabular-nums text-slate-800 ${r.key === 'value' ? 'text-[22px] text-blue-800' : 'text-[14px]'}`}
                  data-testid={`reading-${r.key}`}
                >
                  {comp.type === 'energyMeter' && r.key === 'value' ? <EnergyReading id={comp.id} /> : r.displayValue ?? formatReading(r.value, r.unit, shorted)}
                </div>
              </div>
            ))}
            {comp.type === 'heater' && <HeaterHeatReading id={comp.id} />}
          </div>
        </Section>
      )}

      {a && a.faults.length > 0 && (
        <Section title="现象与提示">
          <div className="space-y-1.5">
            {a.faults.map((f, i) => (
              <FaultItem key={i} fault={f} />
            ))}
          </div>
        </Section>
      )}

      {(hasRangePosts || editable.length > 0) && (
        <Section title="参数">
          <div className="space-y-3">
            {hasRangePosts && <MeterRange comp={comp} state={a?.state as MeterState | undefined} />}
            {editable.map((p) => (
              <ParamEditor key={p.key} comp={comp} schema={p} />
            ))}
          </div>
        </Section>
      )}

      <Section title="操作">
        {comp.type === JUNCTION_TYPE && <JunctionActions comp={comp} />}
        <div className="flex flex-wrap gap-2">
          {comp.damaged && def.latch && (
            <button type="button" onClick={() => s().repairComponent(comp.id)} className="btn-primary" data-testid="repair">
              <Icon name="wrench" size={14} /> {def.latch.restoreLabel}
            </button>
          )}
          {comp.type !== JUNCTION_TYPE && (
            <>
              <button type="button" onClick={() => s().rotateComponent(comp.id, -90)} className="btn-secondary">
                <Icon name="rotateCcw" size={14} /> 左转
              </button>
              <button type="button" onClick={() => s().rotateComponent(comp.id, 90)} className="btn-secondary">
                <Icon name="rotate" size={14} /> 右转
              </button>
            </>
          )}
          <button type="button" onClick={() => s().removeComponent(comp.id)} className="btn-danger" data-testid="delete-component">
            <Icon name="trash" size={14} /> 删除
          </button>
        </div>
      </Section>
    </>
  );
}

function WirePanel({ wire }: { wire: Wire }) {
  const sim = useSimulation();
  const doc = useEditor((s) => s.doc);
  const s = useEditor.getState;
  const i = sim.wireCurrents[wire.id] ?? 0;
  const shorted = sim.faults.some((fault) => fault.code === 'source-short');
  const name = (ref: Wire['from']) => {
    const c = doc.components.find((c) => c.id === ref.componentId);
    if (c && isDanglingEnd(doc, c.id)) return '悬空端';
    const t = c && getDefinition(c.type)?.terminals.find((t) => t.id === ref.terminalId);
    return `${c?.label ?? '?'}${t?.label ? `「${t.label}」` : ''}`;
  };
  return (
    <>
      <div className="border-b border-slate-100 px-4 py-3">
        <h2 className="text-[15px] font-semibold text-slate-800">导线</h2>
        <p className="mt-1 text-[11.5px] text-slate-500">
          {name(wire.from)} → {name(wire.to)}
        </p>
      </div>
      <Section title="实时读数">
        <div className="rounded-lg bg-slate-50 px-2.5 py-2">
          <div className="text-[10.5px] text-slate-500">通过电流</div>
          <div className="text-[16px] font-semibold tabular-nums text-slate-800">{formatReading(Math.abs(i), 'A', shorted)}</div>
          {Math.abs(i) > 1e-4 && (
            <div className="mt-0.5 text-[11px] text-slate-500">方向：{i > 0 ? `${name(wire.from)} → ${name(wire.to)}` : `${name(wire.to)} → ${name(wire.from)}`}</div>
          )}
        </div>
      </Section>
      <Section title="颜色">
        <div className="flex gap-2">
          {(Object.keys(WIRE_COLORS) as WireColor[]).map((c) => (
            <button
              key={c}
              type="button"
              aria-label={c}
              onClick={() => s().setWireColor(wire.id, c)}
              className={`h-7 w-7 rounded-full border-2 transition ${wire.color === c ? 'scale-110 border-blue-500' : 'border-white shadow'}`}
              style={{ background: WIRE_COLORS[c].main }}
            />
          ))}
        </div>
      </Section>
      <Section title="操作">
        <p className="mb-2 text-[11px] leading-snug text-slate-500">拖动蓝色端点可改接，也可选择下方按钮后点击新位置。拖动已选中的导线可整段移动；双击导线或折点可添加或删除折点。调整形状不会改变电气连接。</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => canvasApi.reconnect(wire.id, 'from')} className="btn-secondary">改接起点</button>
          <button type="button" onClick={() => canvasApi.reconnect(wire.id, 'to')} className="btn-secondary">改接终点</button>
          <button type="button" onClick={() => s().setWirePoints(wire.id, [])} className="btn-secondary" disabled={!wire.points.length} data-testid="wire-straighten">
            <Icon name="eraser" size={14} /> 拉直
          </button>
          <button type="button" onClick={() => s().orthogonalizeWire(wire.id)} className="btn-secondary" data-testid="wire-orthogonalize">
            <Icon name="orthogonal" size={14} /> 正交化
          </button>
          <button type="button" onClick={() => s().simplifyWire(wire.id)} className="btn-secondary" disabled={!wire.points.length} data-testid="wire-simplify">
            清理折点
          </button>
          <button type="button" onClick={() => s().splitWire(wire.id)} className="btn-secondary" data-testid="wire-split">
            在中点拆分
          </button>
          <button type="button" onClick={() => s().removeWire(wire.id)} className="btn-danger" data-testid="delete-wire">
            <Icon name="trash" size={14} /> 删除导线
          </button>
        </div>
      </Section>
    </>
  );
}

function JunctionActions({ comp }: { comp: ComponentInstance }) {
  const doc = useEditor((s) => s.doc);
  const s = useEditor.getState;
  const count = wiresAt(doc, comp.id).length;
  const dangling = isDanglingEnd(doc, comp.id);
  return (
    <>
      <p className="mb-2 text-[11px] leading-snug text-slate-500">
        {dangling
          ? '这是导线的悬空端点：用导线工具单击它可继续延伸；拖动它可延长或缩短导线，放到接线柱、节点或导线上即可接通。'
          : '拖动圆点周围可移动节点，相连导线会一起调整。删除节点时也会移除相连的导线。'}
      </p>
      {!dangling && (count === 2 || (count >= 4 && count % 2 === 0)) && (
        <div className="mb-2 flex flex-wrap gap-2">
          <button type="button" onClick={() => s().dissolveJunction(comp.id)} className="btn-secondary" data-testid="junction-dissolve">
            {count === 2 ? '合并为一根导线' : '断开交叉连接'}
          </button>
        </div>
      )}
    </>
  );
}

function OverviewPanel() {
  const sim = useSimulation();
  const doc = useEditor((s) => s.doc);
  const select = useEditor((s) => s.select);
  const visible = sim.faults.filter((f) => f.severity !== 'info' || f.code !== 'meter-small');
  return (
    <>
      <div className="border-b border-slate-100 px-4 py-3">
        <h2 className="text-[15px] font-semibold text-slate-800">电路概览</h2>
        <p className="mt-1 text-[11.5px] text-slate-500">选中元件或导线查看读数与参数。</p>
      </div>
      <Section title="统计">
        <div className="grid grid-cols-3 gap-2 text-center">
          {[
            ['元件', doc.components.length],
            ['导线', doc.wires.length],
            ['节点', sim.stats.nodes],
          ].map(([k, v]) => (
            <div key={k} className="rounded-lg bg-slate-50 py-2">
              <div className="text-[16px] font-semibold tabular-nums text-slate-800">{v}</div>
              <div className="text-[10.5px] text-slate-500">{k}</div>
            </div>
          ))}
        </div>
      </Section>
      <ProbeTable />
      <Section title={`现象与提示 (${visible.length})`}>
        {visible.length ? (
          <div className="space-y-1.5" data-testid="fault-list">
            {visible.map((f, i) => (
              <FaultItem
                key={i}
                fault={f}
                prefix={doc.components.find((c) => c.id === f.componentId)?.label}
                onClick={f.componentId ? () => select({ kind: 'component', id: f.componentId! }) : undefined}
              />
            ))}
          </div>
        ) : (
          <p className="flex items-center gap-1.5 text-[12px] text-emerald-700">
            <Icon name="check" size={14} /> 电路状态正常
          </p>
        )}
      </Section>
      <Section title="快捷操作">
        <ul className="space-y-1 text-[11.5px] text-slate-500">
          {[
            ['拖动空白处 / 空格+拖动', '平移画布'],
            ['滚轮', '缩放'],
            ['R / 双击元件', '旋转'],
            ['Delete', '删除所选'],
            ['Ctrl+Z / Ctrl+Shift+Z', '撤销 / 重做'],
            ['Ctrl+S', '保存存档'],
            ['W / V', '导线工具 / 选择工具'],
            ['单击 … 右键', '连续绘制导线 / 结束'],
            ['M · F', '切换绘制模式 · 正交先横后竖'],
            ['按住 Alt', '临时禁用吸附'],
            ['Shift+单击交叉处', '接通 / 断开交叉'],
            ['Esc', '取消接线并退出导线工具'],
          ].map(([k, v]) => (
            <li key={k} className="flex justify-between gap-2">
              <kbd className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10.5px] text-slate-600">{k}</kbd>
              <span>{v}</span>
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

/** Voltage across / current through every wired component that has a meaningful U / I. */
function ProbeTable() {
  const sim = useSimulation();
  const doc = useEditor((s) => s.doc);
  const select = useEditor((s) => s.select);
  const wired = new Set(doc.wires.flatMap((w) => [w.from.componentId, w.to.componentId]));
  const rows = doc.components.filter((c) => wired.has(c.id) && sim.components[c.id]?.probe);
  if (!rows.length) return null;
  return (
    <Section title="各元件电压与电流">
      <table className="w-full text-[12px] tabular-nums" data-testid="probe-table">
        <thead>
          <tr className="text-left text-[10.5px] text-slate-400">
            <th className="pb-1 font-medium">元件</th>
            <th className="pb-1 text-right font-medium">电压 U</th>
            <th className="pb-1 text-right font-medium">电流 I</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => {
            const p = sim.components[c.id].probe!;
            return (
              <tr
                key={c.id}
                onClick={() => select({ kind: 'component', id: c.id })}
                className="cursor-pointer border-t border-slate-100 hover:bg-slate-50"
              >
                <td className="py-1.5 pr-2">
                  <span className="font-semibold text-slate-700">{c.label}</span>
                  <span className="ml-1 text-[10.5px] text-slate-400">{getDefinition(c.type)?.name}</span>
                </td>
                <td className="py-1.5 text-right text-blue-700">{formatProbe(p.voltage, 'V')}</td>
                <td className="py-1.5 text-right text-orange-700">{formatProbe(p.current, 'A')}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Section>
  );
}

export function PropertiesPanel() {
  const panels = useEditor((s) => s.panels);
  const open = panels.properties;
  const selection = useEditor((s) => s.selection);
  const doc = useEditor((s) => s.doc);
  const instructions = TEMPLATES.find((template) => template.id === doc.templateId)?.instructions;
  const comp = selection?.kind === 'component' ? doc.components.find((c) => c.id === selection.id) : undefined;
  const wire = selection?.kind === 'wire' ? doc.wires.find((w) => w.id === selection.id) : undefined;
  return (
    <aside
      className={`${GLASS_PANEL} overflow-y-auto ${panelMotion('right', open)}`}
      style={{ width: PROPERTIES_WIDTH, right: propertiesRight(panels), transitionProperty: 'translate, opacity, right' }}
      inert={!open}
      aria-hidden={!open}
      data-testid="properties"
      data-open={open}
    >
      {instructions && (
        <details open className="shrink-0 border-b border-blue-100 bg-blue-50/60">
          <summary className="cursor-pointer px-4 py-2.5 text-[13px] font-semibold text-blue-800 hover:bg-blue-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600">实验操作说明</summary>
          <ol className="mx-4 mb-3 list-decimal space-y-1.5 pl-4 text-[12px] leading-relaxed text-slate-700 marker:font-semibold marker:text-blue-700">
            {instructions.map((step) => <li key={step}>{step}</li>)}
          </ol>
        </details>
      )}
      {comp ? <ComponentPanel key={comp.id} comp={comp} /> : wire ? <WirePanel wire={wire} /> : <OverviewPanel />}
    </aside>
  );
}
