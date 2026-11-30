import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { WireColor } from '../circuit/types';
import { useEditor, type WireDrawMode } from '../store/editorStore';
import { WIRE_COLORS } from './canvas/WireView';
import { SNAP_AID_LABEL, type SnapAid } from './canvas/snapEngine';
import { Icon } from './Icon';

const MODES: { mode: WireDrawMode; label: string; icon: string; hint: string }[] = [
  { mode: 'straight', label: '直线', icon: 'straight', hint: '每次单击确认一段直线，可配合角度吸附' },
  { mode: 'orthogonal', label: '正交', icon: 'orthogonal', hint: '每段自动走横竖两折，按 F 切换先横后竖' },
  { mode: 'free', label: '自由折线', icon: 'polyline', hint: '任意角度，不锁定方向' },
];

const AIDS: { aid: SnapAid; icon: string; hint: string }[] = [
  { aid: 'terminal', icon: 'terminalPost', hint: '吸附到元件接线柱' },
  { aid: 'node', icon: 'node', hint: '吸附到连接节点和悬空端点' },
  { aid: 'wire', icon: 'wireSnap', hint: '吸附到现有导线上任意位置（接入后自动生成分支节点）' },
  { aid: 'angle', icon: 'angle', hint: '吸附到水平、垂直、45° 等标准方向' },
  { aid: 'grid', icon: 'grid', hint: '吸附到画布网格' },
  { aid: 'guide', icon: 'guide', hint: '与附近元件、接线柱、节点及折点水平或垂直对齐' },
  { aid: 'length', icon: 'ruler', hint: '导线长度取步长的整数倍' },
  { aid: 'parallel', icon: 'parallel', hint: '与附近斜导线平行，并保持整格间距' },
];

const COLORS: (WireColor | 'auto')[] = ['auto', 'red', 'black', 'blue', 'yellow', 'green'];
const COLOR_LABEL: Record<WireColor | 'auto', string> = { auto: '自动', red: '红', black: '黑', blue: '蓝', yellow: '黄', green: '绿' };

/** Frosted glass: translucent white over a blurred, slightly saturated canvas. */
const GLASS =
  'pointer-events-auto absolute flex items-center gap-0.5 rounded-xl border border-white/60 bg-white/45 p-1 shadow-[0_4px_18px_rgba(15,23,42,0.12)] ring-1 ring-slate-900/5 backdrop-blur-md backdrop-saturate-150';

function IconChip({ active, disabled, onClick, icon, title, testId }: { active: boolean; disabled?: boolean; onClick: () => void; icon: string; title: string; testId?: string }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      data-testid={testId}
      onClick={onClick}
      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition ${
        active
          ? disabled
            ? 'bg-slate-500/10 text-slate-400'
            : 'bg-blue-500/15 text-blue-700 ring-1 ring-blue-400/40'
          : 'text-slate-600 hover:bg-white/60 hover:text-slate-900'
      }`}
    >
      <Icon name={icon} size={16} />
    </button>
  );
}

const Sep = () => <div className="mx-0.5 h-5 w-px shrink-0 bg-slate-400/30" />;

// ---------- draggable bars ----------

type Pos = { x: number; y: number };
const POS_STORAGE_KEY = 'electricity-lab:toolbar-positions';

function loadPositions(): Record<string, Pos> {
  try {
    const raw = JSON.parse(localStorage.getItem(POS_STORAGE_KEY) ?? '{}') as Record<string, Pos>;
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
}

function savePosition(id: string, pos: Pos) {
  try {
    localStorage.setItem(POS_STORAGE_KEY, JSON.stringify({ ...loadPositions(), [id]: pos }));
  } catch {
    /* storage unavailable: the position lasts for this session */
  }
}

/** Keeps a floating bar inside its container (no-op until the container has been laid out). */
function clamp(pos: Pos, el: HTMLElement): Pos {
  const parent = el.offsetParent as HTMLElement | null;
  if (!parent || !parent.clientWidth || !parent.clientHeight) return pos;
  const maxX = Math.max(0, parent.clientWidth - el.offsetWidth);
  const maxY = Math.max(0, parent.clientHeight - el.offsetHeight);
  return { x: Math.min(maxX, Math.max(0, pos.x)), y: Math.min(maxY, Math.max(0, pos.y)) };
}

/** A bar that can be dragged by its grip; its position is remembered across sessions. */
function FloatingBar({ id, label, initial, testId, children }: { id: string; label: string; initial: Pos; testId: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  /** Where the user put the bar; what is shown is this, pushed back inside the canvas if needed. */
  const [pos, setPos] = useState<Pos>(() => loadPositions()[id] ?? initial);
  const [shown, setShown] = useState<Pos>(pos);
  const posRef = useRef(pos);
  posRef.current = pos;
  const drag = useRef<{ pointer: Pos; start: Pos } | null>(null);

  const reclamp = useCallback(() => {
    if (!ref.current) return;
    const next = clamp(posRef.current, ref.current);
    setShown((current) => (current.x === next.x && current.y === next.y ? current : next));
  }, []);

  useLayoutEffect(reclamp, [pos, reclamp]);
  // the bar changes width (tool switch) and the window resizes: stay on screen
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(reclamp);
    observer.observe(el);
    if (el.offsetParent) observer.observe(el.offsetParent);
    return () => observer.disconnect();
  }, [reclamp]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { pointer: { x: e.clientX, y: e.clientY }, start: shown };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || !ref.current) return;
    setPos(clamp({ x: d.start.x + e.clientX - d.pointer.x, y: d.start.y + e.clientY - d.pointer.y }, ref.current));
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    savePosition(id, posRef.current);
  };

  return (
    <div ref={ref} className={GLASS} style={{ left: shown.x, top: shown.y }} data-testid={testId} role="toolbar" aria-label={label}>
      <div
        className="flex h-7 w-4 shrink-0 cursor-grab touch-none items-center justify-center text-slate-400 hover:text-slate-600 active:cursor-grabbing"
        title={`拖动移动${label}（双击复位）`}
        data-testid={`${testId}-grip`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={() => {
          setPos(initial);
          savePosition(id, initial);
        }}
      >
        <Icon name="grip" size={14} />
      </div>
      {children}
    </div>
  );
}

function SnapSettingsPopover({ onClose }: { onClose: () => void }) {
  const settings = useEditor((s) => s.snapSettings);
  const set = useEditor((s) => s.setSnapSettings);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const h = (e: PointerEvent) => !ref.current?.parentElement?.contains(e.target as Node) && onClose();
    window.addEventListener('pointerdown', h);
    return () => window.removeEventListener('pointerdown', h);
  }, [onClose]);
  return (
    <div
      ref={ref}
      className="absolute left-0 top-10 z-40 w-64 space-y-3 rounded-xl border border-white/60 bg-white/80 p-3 text-[12px] text-slate-600 shadow-xl ring-1 ring-slate-900/5 backdrop-blur-md backdrop-saturate-150"
      data-testid="snap-settings"
    >
      <label className="block">
        <div className="mb-1 flex justify-between"><span>吸附阈值</span><span className="tabular-nums text-slate-800">{settings.threshold} px</span></div>
        <input type="range" min={4} max={40} step={1} value={settings.threshold} onChange={(e) => set({ threshold: Number(e.target.value) })} className="w-full" data-testid="snap-threshold" />
        <div className="mt-0.5 text-[10.5px] text-slate-400">按屏幕像素计算，与缩放倍率无关</div>
      </label>
      <label className="flex items-center justify-between gap-2">
        <span>长度步长</span>
        <select value={settings.lengthStep} onChange={(e) => set({ lengthStep: Number(e.target.value) })} className="rounded border border-slate-200 bg-white px-1.5 py-0.5" data-testid="snap-length-step">
          {[10, 20, 40, 60, 100].map((v) => <option key={v} value={v}>{v / 20} 格（{v}）</option>)}
        </select>
      </label>
      <label className="flex items-center justify-between gap-2">
        <span>角度步长</span>
        <select value={settings.angleStep} onChange={(e) => set({ angleStep: Number(e.target.value) })} className="rounded border border-slate-200 bg-white px-1.5 py-0.5" data-testid="snap-angle-step">
          {[15, 30, 45, 90].map((v) => <option key={v} value={v}>{v}°</option>)}
        </select>
      </label>
      <p className="text-[10.5px] leading-snug text-slate-400">绘制或拖动时按住 Alt（⌥）可临时禁用全部吸附；直接点在接线柱或导线上仍会接通。</p>
    </div>
  );
}

/** Tool switch, drawing modes and the snapping toolbar floating over the canvas. */
export function WireToolbar() {
  const tool = useEditor((s) => s.tool);
  const wireMode = useEditor((s) => s.wireMode);
  const drawColor = useEditor((s) => s.drawColor);
  const settings = useEditor((s) => s.snapSettings);
  const s = useEditor.getState;
  const [open, setOpen] = useState(false);
  const wire = tool === 'wire';

  return (
    <div className="pointer-events-none absolute inset-0 z-20">
      <FloatingBar id="tools" label="工具栏" initial={{ x: 12, y: 12 }} testId="wire-toolbar">
        <IconChip active={!wire} onClick={() => s().setTool('select')} icon="pointer" title="选择工具 (V)" testId="tool-select" />
        <IconChip active={wire} onClick={() => s().setTool(wire ? 'select' : 'wire')} icon="wire" title="导线工具 (W)：单击确定起点，继续单击逐段绘制；右键结束，Esc 退出" testId="tool-wire" />
        {wire && (
          <>
            <Sep />
            {MODES.map((m) => (
              <IconChip key={m.mode} active={wireMode === m.mode} onClick={() => s().setWireMode(m.mode)} icon={m.icon} title={`${m.label}：${m.hint}（M 切换）`} testId={`wire-mode-${m.mode}`} />
            ))}
            <Sep />
            <div className="flex items-center gap-1 px-1" role="radiogroup" aria-label="导线颜色">
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  role="radio"
                  aria-checked={drawColor === c}
                  aria-label={`导线颜色：${COLOR_LABEL[c]}`}
                  title={`导线颜色：${COLOR_LABEL[c]}`}
                  data-testid={`draw-color-${c}`}
                  onClick={() => s().setDrawColor(c)}
                  className={`h-4.5 w-4.5 rounded-full border-2 transition ${drawColor === c ? 'scale-110 border-blue-500' : 'border-white shadow ring-1 ring-slate-200'}`}
                  style={{ background: c === 'auto' ? 'conic-gradient(#e53935 0 25%, #2b2b2b 0 50%, #1e88e5 0 75%, #43a047 0)' : WIRE_COLORS[c].main }}
                />
              ))}
            </div>
          </>
        )}
      </FloatingBar>

      <FloatingBar id="snap" label="吸附工具栏" initial={{ x: 12, y: 56 }} testId="snap-toolbar">
        <IconChip active={settings.enabled} onClick={() => s().setSnapSettings({ enabled: !settings.enabled })} icon="magnet" title="吸附：全局开关" testId="snap-enabled" />
        <Sep />
        {AIDS.map(({ aid, icon, hint }) => (
          <IconChip
            key={aid}
            active={settings[aid]}
            disabled={!settings.enabled}
            onClick={() => s().setSnapSettings({ [aid]: !settings[aid] })}
            icon={icon}
            title={`${SNAP_AID_LABEL[aid]}吸附：${hint}`}
            testId={`snap-${aid}`}
          />
        ))}
        <Sep />
        <div className="relative">
          <IconChip active={open} onClick={() => setOpen(!open)} icon="sliders" title="吸附阈值与步长" testId="snap-settings-toggle" />
          {open && <SnapSettingsPopover onClose={() => setOpen(false)} />}
        </div>
      </FloatingBar>
    </div>
  );
}
