import { useEffect, useState } from 'react';
import { deleteExperiment, listExperiments, type ExperimentRecord } from '../store/persistence';
import { useEditor } from '../store/editorStore';
import { openExperiment } from './fileActions';
import { Icon } from './Icon';

export function ArchiveDialog({ onClose }: { onClose: () => void }) {
  const [items, setItems] = useState<ExperimentRecord[] | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const currentId = useEditor((s) => s.experiment.id);

  const refresh = () => listExperiments().then(setItems);
  useEffect(() => {
    refresh();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 backdrop-blur-[2px]" onPointerDown={onClose}>
      <div
        className="w-[520px] max-w-[92vw] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onPointerDown={(e) => e.stopPropagation()}
        data-testid="archive-dialog"
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <div>
            <h2 className="text-[15px] font-semibold text-slate-800">实验存档</h2>
            <p className="text-[11.5px] text-slate-500">保存在本机浏览器（IndexedDB）中</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="关闭">
            <Icon name="x" />
          </button>
        </div>
        <div className="max-h-[60vh] overflow-y-auto p-3">
          {items === null ? (
            <p className="p-6 text-center text-[13px] text-slate-400">加载中…</p>
          ) : items.length === 0 ? (
            <p className="p-6 text-center text-[13px] text-slate-400">还没有存档。搭建电路后点击“保存”。</p>
          ) : (
            <ul className="space-y-1.5">
              {items.map((r) => (
                <li key={r.id} className="flex items-center gap-3 rounded-xl border border-slate-100 px-3 py-2.5 hover:border-slate-200 hover:bg-slate-50">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium text-slate-800">
                      {r.name}
                      {r.id === currentId && <span className="ml-2 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] text-blue-600">当前</span>}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {new Date(r.updatedAt).toLocaleString()} · {r.doc.components.length} 个元件 · {r.doc.wires.length} 根导线
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={async () => {
                      if (await openExperiment(r.id)) onClose();
                    }}
                  >
                    打开
                  </button>
                  {confirmId === r.id ? (
                    <button
                      type="button"
                      className="btn-danger"
                      onClick={async () => {
                        await deleteExperiment(r.id);
                        setConfirmId(null);
                        refresh();
                      }}
                    >
                      确认删除
                    </button>
                  ) : (
                    <button type="button" className="rounded-md p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" onClick={() => setConfirmId(r.id)} aria-label="删除">
                      <Icon name="trash" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
