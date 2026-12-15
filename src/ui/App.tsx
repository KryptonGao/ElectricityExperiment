import { useEffect, useState } from 'react';
import { useEditor } from '../store/editorStore';
import { loadAutosave, saveAutosave } from '../store/persistence';
import { parseDoc } from '../circuit/serialize';
import { Canvas, canvasApi } from './canvas/Canvas';
import { Library } from './Library';
import { PropertiesPanel, FaultItem } from './PropertiesPanel';
import { Toolbar } from './Toolbar';
import { ArchiveDialog } from './ArchiveDialog';
import { SimulationProvider, useSimulation } from './simulation';
import { SvgDefs } from './renderers/SvgDefs';
import { saveCurrent } from './fileActions';
import { TEMPLATES } from './templates';
import { useToasts } from './toasts';
import { Icon } from './Icon';
import { BuzzerAudio } from './BuzzerAudio';
import { EnergyMeterClock, snapshotEnergyReadings } from './EnergyMeters';
import { WireToolbar } from './WireToolbar';
import { canvasInsets, PANEL_EASE } from './layout';
import { AssistantPanel } from './ai/AssistantPanel';

function useShortcuts(openArchive: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable]')) return;
      const s = useEditor.getState();
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
      } else if (mod && k === 'y') {
        e.preventDefault();
        s.redo();
      } else if (mod && k === 's') {
        e.preventDefault();
        saveCurrent();
      } else if (mod && k === 'o') {
        e.preventDefault();
        openArchive();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        if (s.selection) {
          e.preventDefault();
          s.removeSelection();
        }
      } else if (k === 'r' && !mod && s.selection?.kind === 'component') {
        s.rotateComponent(s.selection.id, e.shiftKey ? -90 : 90);
      } else if (e.key === 'Escape') {
        s.select(null);
      } else if (k === '1' && !mod) {
        s.setView('realistic');
      } else if (k === '2' && !mod) {
        s.setView('schematic');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openArchive]);
}

/** Restore the last session from IndexedDB, then keep autosaving. */
function useAutosave() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    loadAutosave()
      .then((a) => {
        if (cancelled) return;
        if (a && a.doc.components.length) {
          try {
            useEditor.getState().loadDoc(parseDoc(a.doc), { id: a.experimentId, name: a.name });
          } catch {
            useEditor.getState().loadDoc(TEMPLATES[0].build(), { id: null, name: TEMPLATES[0].name });
          }
        } else {
          useEditor.getState().loadDoc(TEMPLATES[0].build(), { id: null, name: TEMPLATES[0].name });
        }
      })
      .catch(() => useEditor.getState().loadDoc(TEMPLATES[0].build(), { id: null, name: TEMPLATES[0].name }))
      .finally(() => {
        if (cancelled) return;
        setReady(true);
        requestAnimationFrame(() => canvasApi.fit());
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      const state = useEditor.getState();
      saveAutosave(snapshotEnergyReadings(state), state.experiment.id, state.experiment.name).catch(() => {});
    };
    const unsub = useEditor.subscribe((state, previous) => {
      if (state.doc === previous.doc && state.experiment === previous.experiment) return;
      clearTimeout(timer);
      timer = setTimeout(flush, 300);
    });
    window.addEventListener('pagehide', flush);
    return () => {
      unsub();
      clearTimeout(timer);
      window.removeEventListener('pagehide', flush);
    };
  }, [ready]);
}

function CanvasOverlay() {
  const sim = useSimulation();
  const doc = useEditor((s) => s.doc);
  const select = useEditor((s) => s.select);
  const view = useEditor((s) => s.view);
  const urgent = sim.faults.filter((f) => f.severity === 'danger').slice(0, 3);
  return (
    <>
      {urgent.length > 0 && (
        <div className="pointer-events-none absolute left-1/2 top-3 z-10 flex w-[min(560px,90%)] -translate-x-1/2 flex-col gap-1.5" data-testid="fault-banner">
          {urgent.map((f, i) => (
            <div key={i} className="pointer-events-auto shadow-lg">
              <FaultItem
                fault={f}
                prefix={doc.components.find((c) => c.id === f.componentId)?.label}
                onClick={f.componentId ? () => select({ kind: 'component', id: f.componentId! }) : undefined}
              />
            </div>
          ))}
        </div>
      )}
      {doc.components.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-8 py-6 text-center backdrop-blur">
            <div className="text-[15px] font-semibold text-slate-700">实验台是空的</div>
            <div className="mt-1 text-[12.5px] text-slate-500">从左侧器材库拖入元件，或在“示例”中选择一个实验</div>
          </div>
        </div>
      )}
      <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-3 rounded-lg bg-white/85 px-3 py-1.5 text-[11px] text-slate-500 shadow-sm ring-1 ring-slate-200 backdrop-blur" data-testid="status-bar">
        <span className="flex items-center gap-1">
          <span className={`h-1.5 w-1.5 rounded-full ${sim.status === 'ok' ? 'bg-emerald-500' : 'bg-red-500'}`} />
          MNA 求解{sim.status === 'ok' ? '正常' : sim.status === 'singular' ? '失败' : '未收敛'}
        </span>
        <span>节点 {sim.stats.nodes}</span>
        <span>支路 {sim.stats.elements}</span>
        <span>迭代 {sim.iterations}</span>
        <span>{view === 'realistic' ? '实物视图' : '电路图视图'}</span>
      </div>
    </>
  );
}

function Toasts() {
  const toasts = useToasts((s) => s.toasts);
  const dismiss = useToasts((s) => s.dismiss);
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-50 flex flex-col items-end gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto flex max-w-sm items-center gap-2 rounded-xl px-3.5 py-2.5 text-[12.5px] shadow-xl ring-1 ${
            t.severity === 'danger' ? 'bg-red-600 text-white ring-red-700' : t.severity === 'success' ? 'bg-slate-900 text-white ring-slate-800' : 'bg-white text-slate-700 ring-slate-200'
          }`}
          data-testid="toast"
        >
          <Icon name={t.severity === 'success' ? 'check' : t.severity === 'danger' ? 'alert' : 'info'} size={15} />
          <span>{t.message}</span>
          <button type="button" onClick={() => dismiss(t.id)} className="ml-1 opacity-60 hover:opacity-100" aria-label="关闭">
            <Icon name="x" size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}

function WiringHint() {
  const tool = useEditor((s) => s.tool);
  return (
    <div className="pointer-events-none absolute bottom-3 right-3 rounded-lg bg-white/85 px-3 py-1.5 text-[11px] text-slate-500 shadow-sm ring-1 ring-slate-200 backdrop-blur" data-testid="wiring-hint">
      {tool === 'wire'
        ? '单击确定起点，继续单击逐段绘制 · 右键结束 · Esc 退出 · M 切换模式 · 按住 Alt 不吸附'
        : '滚轮缩放 · W 导线工具 · 双击导线加折点 · Shift+单击接通 / 断开交叉'}
    </div>
  );
}

export function App() {
  const [archiveOpen, setArchiveOpen] = useState(false);
  const buzzerMuted = useEditor((state) => state.buzzerMuted);
  const panels = useEditor((state) => state.panels);
  useShortcuts(() => setArchiveOpen(true));
  useAutosave();

  return (
    <SimulationProvider>
      <EnergyMeterClock />
      <BuzzerAudio muted={buzzerMuted} />
      <SvgDefs />
      <div className="flex h-screen flex-col bg-slate-100 text-slate-800">
        <Toolbar onOpenArchive={() => setArchiveOpen(true)} />
        <main className="relative min-h-0 flex-1 overflow-hidden">
          <Canvas />
          {/* Overlays live in the strip between the floating side panels. */}
          <div
            className={`pointer-events-none absolute inset-y-0 z-30 transition-[left,right] ${PANEL_EASE}`}
            style={canvasInsets(panels)}
            data-testid="canvas-overlays"
          >
            <WireToolbar />
            <CanvasOverlay />
            <WiringHint />
          </div>
          <Library />
          <PropertiesPanel />
          <AssistantPanel />
        </main>
      </div>
      {archiveOpen && <ArchiveDialog onClose={() => setArchiveOpen(false)} />}
      <Toasts />
    </SimulationProvider>
  );
}
