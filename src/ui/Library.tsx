import { JUNCTION_TYPE } from '../circuit/components/junction';
import { listDefinitions } from '../circuit/registry';
import type { ComponentCategory, ComponentDefinition } from '../circuit/definition';
import { useEditor } from '../store/editorStore';
import { snap } from '../circuit/geometry';
import { canvasApi, DND_MIME } from './canvas/Canvas';
import { JunctionMark } from './canvas/TerminalView';
import { getRenderer } from './renderers';
import { GLASS_PANEL, LIBRARY_WIDTH, panelMotion } from './layout';

const CATEGORY_LABEL: Record<ComponentCategory, string> = {
  wiring: '接线',
  source: '电源',
  control: '控制与调节',
  load: '用电器',
  resistance: '电阻',
  meter: '测量仪表',
};

function Preview({ def }: { def: ComponentDefinition<any> }) {
  const view = useEditor((s) => s.view);
  if (def.type === JUNCTION_TYPE) {
    return (
      <svg viewBox="-19 -19 38 38" aria-hidden="true" className="pointer-events-none h-full w-full">
        <path d="M-13 0 H13 M0 0 V13" fill="none" stroke={view === 'realistic' ? '#475569' : '#1f2937'} strokeWidth={2} strokeLinecap="round" />
        <JunctionMark view={view} />
      </svg>
    );
  }
  const r = getRenderer(def.type);
  if (!r) return null;
  const Body = view === 'realistic' ? r.realistic : r.schematic;
  const { w, h } = def.size;
  const pad = 14;
  const comp = { id: 'preview', type: def.type, x: 0, y: 0, rotation: 0 as const, params: { ...def.defaultParams } };
  return (
    <svg viewBox={`${-w / 2 - pad} ${-h / 2 - pad} ${w + pad * 2} ${h + pad * 2}`} aria-hidden="true" className="h-full w-full" style={{ pointerEvents: 'none' }}>
      <Body comp={comp} state={undefined} view={view} />
      {def.terminals.map((t) =>
        view === 'realistic' ? (
          <circle
            key={t.id}
            cx={t.x}
            cy={t.y}
            r={8}
            fill={t.polarity === 'positive' ? 'url(#g-post-red)' : t.polarity === 'negative' ? 'url(#g-post-black)' : 'url(#g-post-brass)'}
          />
        ) : (
          <circle key={t.id} cx={t.x} cy={t.y} r={3.2} fill="#fff" stroke="#1f2937" strokeWidth={1.4} />
        ),
      )}
    </svg>
  );
}

export function Library() {
  const defs = listDefinitions();
  const add = useEditor((s) => s.addComponent);
  const open = useEditor((s) => s.panels.library);
  const groups = (Object.keys(CATEGORY_LABEL) as ComponentCategory[]).map((cat) => ({
    cat,
    items: defs.filter((d) => d.category === cat),
  }));

  const addAtCenter = (type: string) => {
    const c = canvasApi.center();
    // nudge so repeated clicks do not stack exactly
    const n = useEditor.getState().doc.components.length % 5;
    add(type, snap(c.x + n * 40), snap(c.y + n * 40));
  };

  return (
    <aside
      className={`${GLASS_PANEL} left-3 overflow-hidden ${panelMotion('left', open)}`}
      style={{ width: LIBRARY_WIDTH }}
      inert={!open}
      aria-hidden={!open}
      data-testid="library"
      data-open={open}
    >
      <div className="border-b border-slate-900/5 px-4 py-3">
        <h2 className="text-[13px] font-semibold tracking-wide text-slate-800">实验器材</h2>
        <p className="mt-0.5 text-[11px] text-slate-500">拖到实验台，或点击添加</p>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto px-3 py-3">
        {groups.map(({ cat, items }) => (
          <section key={cat}>
            <h3 className="mb-1.5 px-1 text-[11px] font-medium uppercase tracking-wider text-slate-400">{CATEGORY_LABEL[cat]}</h3>
            <div className="grid grid-cols-2 gap-2">
              {items.map((d) => (
                <button
                  key={d.type}
                  type="button"
                  draggable
                  data-testid={`library-${d.type}`}
                  title={d.description}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(DND_MIME, d.type);
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  onClick={() => addAtCenter(d.type)}
                  className="group flex flex-col items-center rounded-xl border border-slate-200 bg-gradient-to-b from-white to-slate-50 p-1.5 text-slate-700 shadow-[0_1px_0_rgba(15,23,42,0.04)] transition hover:-translate-y-0.5 hover:border-blue-300 hover:shadow-md active:translate-y-0"
                >
                  <div className="h-14 w-full">
                    <Preview def={d} />
                  </div>
                  <span className="mt-1 text-[11.5px] font-medium group-hover:text-blue-700">{d.name}</span>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
      <div className="border-t border-slate-200 px-4 py-2.5 text-[10.5px] leading-relaxed text-slate-500">
        点击接线柱或从导线上拖出新线。点空白处加折点，靠近导线会吸附；点击或松开完成连接。
      </div>
    </aside>
  );
}
