import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { getDefinition } from '../circuit/registry';
import { simulate, type SimulationResult } from '../circuit/simulate';
import { useEditor } from '../store/editorStore';
import { useToasts } from './toasts';

const SimulationContext = createContext<SimulationResult | null>(null);

export function SimulationProvider({ children }: { children: ReactNode }) {
  const doc = useEditor((s) => s.doc);
  const result = useMemo(() => simulate(doc), [doc]);
  const latchDamage = useEditor((s) => s.latchDamage);
  const push = useToasts((s) => s.push);
  useEffect(() => {
    if (!result.newlyDamaged.length || useEditor.getState().doc !== doc) return;
    latchDamage(result.newlyDamaged);
    for (const id of result.newlyDamaged) {
      const comp = doc.components.find((item) => item.id === id)!;
      const def = getDefinition(comp.type)!;
      push({ severity: 'danger', message: `${def.name} ${comp.label ?? ''}：${def.latch?.message ?? '已断开。'}` });
    }
  }, [result, doc, latchDamage, push]);

  return <SimulationContext.Provider value={result}>{children}</SimulationContext.Provider>;
}

export function useSimulation(): SimulationResult {
  const r = useContext(SimulationContext);
  if (!r) throw new Error('useSimulation outside SimulationProvider');
  return r;
}
