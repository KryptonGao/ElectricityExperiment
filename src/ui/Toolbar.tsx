import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useEditor } from '../store/editorStore';
import { canvasApi } from './canvas/Canvas';
import { exportCurrent, importFile, loadTemplate, newExperiment, saveCurrent } from './fileActions';
import { Icon } from './Icon';
import { TEMPLATES } from './templates';
import { AiIcon } from './ai/AiIcon';

function ToolButton({
  icon,
  label,
  onClick,
  disabled,
  active,
  testId,
  showLabel = false,
}: {
  icon: string;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
  testId?: string;
  showLabel?: boolean;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      data-testid={testId}
      onClick={onClick}
      disabled={disabled}
      className={`flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-[12.5px] font-medium transition disabled:opacity-35 ${
        active ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-200' : 'text-slate-600 enabled:hover:bg-slate-100 enabled:hover:text-slate-900'
      }`}
    >
      <Icon name={icon} size={16} />
      {showLabel && <span className="hidden min-[1400px]:inline">{label}</span>}
    </button>
  );
}

const Divider = () => <div className="mx-1 h-6 w-px shrink-0 bg-slate-200" />;

function Menu({ label, icon, children }: { label: string; icon: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', h);
    return () => window.removeEventListener('pointerdown', h);
  }, [open]);
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        data-testid={`menu-${icon}`}
        className="flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-[12.5px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
      >
        <Icon name={icon} size={16} />
        {label}
        <Icon name="chevronDown" size={13} className="opacity-60" />
      </button>
      {open && (
        <div className="absolute left-0 top-10 z-40 w-72 overflow-hidden rounded-xl border border-slate-200 bg-white p-1 shadow-xl">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function Toolbar({ onOpenArchive }: { onOpenArchive: () => void }) {
  const s = useEditor();
  const fileRef = useRef<HTMLInputElement>(null);
  const sel = s.selection;

  return (
    <header className="relative z-30 flex h-13 shrink-0 items-center gap-1 border-b border-slate-200 bg-white/95 px-3 shadow-[0_1px_2px_rgba(15,23,42,0.04)] backdrop-blur">
      <div className="mr-2 flex items-center gap-2.5 pr-2">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 text-white shadow-sm">
          <Icon name="zap" size={17} />
        </div>
        <div className="hidden whitespace-nowrap leading-tight xl:block">
          <div className="text-[13px] font-semibold text-slate-800">电学实验室</div>
          <div className="text-[10.5px] text-slate-400">初中物理 · 电路仿真</div>
        </div>
      </div>

      <ToolButton icon="panelLeft" label={s.panels.library ? '收起器材库' : '展开器材库'} onClick={() => s.togglePanel('library')} active={s.panels.library} testId="toggle-library" />
      <Divider />

      <div className="mr-1 flex items-center">
        <input
          value={s.experiment.name}
          onChange={(e) => s.renameExperiment(e.target.value)}
          className="w-28 rounded-md xl:w-36 border border-transparent px-2 py-1 text-[13px] font-medium text-slate-700 outline-none hover:border-slate-200 focus:border-blue-400"
          aria-label="实验名称"
          data-testid="experiment-name"
        />
        <span className={`h-1.5 w-1.5 rounded-full ${s.experiment.dirty ? 'bg-amber-400' : 'bg-emerald-400'}`} title={s.experiment.dirty ? '有未保存的修改' : '已保存'} />
      </div>

      <Divider />
      <ToolButton icon="file" label="新建" onClick={newExperiment} />
      <Menu label="示例" icon="book">
        {(close) =>
          TEMPLATES.map((t) => (
            <button
              key={t.id}
              type="button"
              data-testid={`template-${t.id}`}
              className="block w-full rounded-lg px-3 py-2 text-left hover:bg-slate-50"
              onClick={() => {
                close();
                loadTemplate(t);
              }}
            >
              <div className="text-[13px] font-medium text-slate-800">{t.name}</div>
              <div className="text-[11px] text-slate-500">{t.description}</div>
            </button>
          ))
        }
      </Menu>
      <ToolButton icon="folder" label="存档" showLabel onClick={onOpenArchive} testId="open-archive" />
      <ToolButton icon="save" label="保存" showLabel onClick={() => saveCurrent()} testId="save" />
      <ToolButton icon="copy" label="另存为" onClick={() => saveCurrent(true)} />
      <ToolButton icon="upload" label="导入" onClick={() => fileRef.current?.click()} />
      <ToolButton icon="download" label="导出" onClick={exportCurrent} testId="export" />
      <input
        ref={fileRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        data-testid="import-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) importFile(f);
          e.target.value = '';
        }}
      />

      <Divider />
      <ToolButton icon="undo" label="撤销 (Ctrl+Z)" onClick={s.undo} disabled={!s.past.length} testId="undo" />
      <ToolButton icon="redo" label="重做 (Ctrl+Shift+Z)" onClick={s.redo} disabled={!s.future.length} testId="redo" />
      <ToolButton icon="rotate" label="旋转 (R)" onClick={() => sel?.kind === 'component' && s.rotateComponent(sel.id)} disabled={sel?.kind !== 'component'} testId="rotate" />
      <ToolButton icon="trash" label="删除 (Delete)" onClick={s.removeSelection} disabled={!sel} testId="delete" />

      <div className="flex-1" />

      <div className="flex shrink-0 items-center rounded-lg bg-slate-100 p-0.5" role="tablist">
        {(
          [
            ['realistic', '实物图'],
            ['schematic', '电路图'],
          ] as const
        ).map(([v, label]) => (
          <button
            key={v}
            type="button"
            role="tab"
            aria-selected={s.view === v}
            data-testid={`view-${v}`}
            onClick={() => s.setView(v)}
            className={`whitespace-nowrap rounded-md px-3 py-1 text-[12.5px] font-medium transition ${s.view === v ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
          >
            {label}
          </button>
        ))}
      </div>

      <Divider />
      <ToolButton icon="grid" label="网格吸附" onClick={s.toggleSnap} active={s.snap} />
      <ToolButton icon="zap" label="显示电流方向" onClick={s.toggleCurrent} active={s.showCurrent} testId="toggle-current" />
      <ToolButton icon="tag" label="显示读数标签" onClick={s.toggleLabels} active={s.showLabels} />
      <ToolButton icon="gauge" label="显示元件电压 / 电流" onClick={s.toggleProbes} active={s.showProbes} testId="toggle-probes" />
      {s.doc.components.some((comp) => comp.type === 'buzzer' || comp.type === 'bell') && (
        <ToolButton icon={s.buzzerMuted ? 'volumeOff' : 'volume'} label="蜂鸣器和电铃声音" onClick={s.toggleBuzzerMuted} active={!s.buzzerMuted} testId="toggle-buzzer-sound" />
      )}

      <Divider />
      <ToolButton icon="zoomOut" label="缩小" onClick={() => canvasApi.zoomBy(1 / 1.2)} />
      <button
        type="button"
        onClick={() => useEditor.getState().setViewport({ ...s.viewport, zoom: 1 })}
        className="w-12 rounded-md py-1 text-center text-[12px] tabular-nums text-slate-600 hover:bg-slate-100"
        title="重置为 100%"
        data-testid="zoom-level"
      >
        {Math.round(s.viewport.zoom * 100)}%
      </button>
      <ToolButton icon="zoomIn" label="放大" onClick={() => canvasApi.zoomBy(1.2)} />
      <ToolButton icon="fit" label="适应窗口" onClick={() => canvasApi.fit()} testId="fit" />

      <Divider />
      <button
        type="button"
        onClick={() => s.togglePanel('assistant')}
        aria-pressed={s.panels.assistant}
        title={s.panels.assistant ? '收起 AI 电路助手' : '打开 AI 电路助手'}
        data-testid="toggle-assistant"
        className={`flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-[12.5px] font-medium transition ${
          s.panels.assistant ? 'bg-[#edf3fe] text-[#3964fe] ring-1 ring-[#b7c8fe]' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
        }`}
      >
        <AiIcon name="sparkles" size={16} />
        <span className="hidden min-[1600px]:inline">AI 助手</span>
      </button>
      <ToolButton icon="panelRight" label={s.panels.properties ? '收起属性面板' : '展开属性面板'} onClick={() => s.togglePanel('properties')} active={s.panels.properties} testId="toggle-properties" />
    </header>
  );
}
