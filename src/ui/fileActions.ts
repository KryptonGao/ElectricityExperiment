import { parseExperimentFile, toExperimentFile } from '../circuit/serialize';
import { useEditor } from '../store/editorStore';
import { getExperiment, saveAutosave, saveExperiment } from '../store/persistence';
import { canvasApi } from './canvas/Canvas';
import { snapshotEnergyReadings } from './EnergyMeters';
import type { Template } from './templates';
import { useToasts } from './toasts';

const toast = (severity: 'success' | 'danger' | 'info', message: string) => useToasts.getState().push({ severity, message });

function confirmDiscard(): boolean {
  return !useEditor.getState().experiment.dirty || window.confirm('当前实验有未保存的修改，确定要放弃吗？');
}

export async function saveCurrent(asNew = false): Promise<void> {
  const s = useEditor.getState();
  const name = asNew ? `${s.experiment.name} 副本` : s.experiment.name;
  try {
    const rec = await saveExperiment({ id: asNew ? null : s.experiment.id, name, doc: snapshotEnergyReadings(s) });
    useEditor.getState().markSaved(rec.id, rec.name);
    await saveAutosave(rec.doc, rec.id, rec.name);
    toast('success', `已保存到浏览器存档：${rec.name}`);
  } catch (e) {
    toast('danger', `保存失败：${(e as Error).message}`);
  }
}

export async function openExperiment(id: string): Promise<boolean> {
  if (!confirmDiscard()) return false;
  const rec = await getExperiment(id);
  if (!rec) {
    toast('danger', '存档不存在');
    return false;
  }
  useEditor.getState().loadDoc(rec.doc, { id: rec.id, name: rec.name });
  requestAnimationFrame(() => canvasApi.fit());
  return true;
}

export function newExperiment(): void {
  if (!confirmDiscard()) return;
  useEditor.getState().newExperiment();
  requestAnimationFrame(() => canvasApi.fit());
}

export function loadTemplate(template: Template): void {
  if (!confirmDiscard()) return;
  useEditor.getState().loadDoc({ ...template.build(), templateId: template.id }, { id: null, name: template.name });
  requestAnimationFrame(() => canvasApi.fit());
}

export function exportCurrent(): void {
  const s = useEditor.getState();
  const blob = new Blob([JSON.stringify(toExperimentFile(snapshotEnergyReadings(s), s.experiment.name), null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${s.experiment.name || '实验'}.circuit.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function importFile(file: File): Promise<void> {
  if (!confirmDiscard()) return;
  try {
    const { name, doc } = parseExperimentFile(await file.text());
    useEditor.getState().loadDoc(doc, { id: null, name });
    useEditor.setState((st) => ({ experiment: { ...st.experiment, dirty: true } }));
    requestAnimationFrame(() => canvasApi.fit());
    toast('success', `已导入：${name}`);
  } catch (e) {
    toast('danger', `导入失败：${(e as Error).message}`);
  }
}
