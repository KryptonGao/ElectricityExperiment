import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { simulate, type SimulationResult } from '../circuit/simulate';
import { useEditor } from '../store/editorStore';
import { useToasts } from './toasts';

const SimulationContext = createContext<SimulationResult | null>(null);

export function SimulationProvider({ children }: { children: ReactNode }) {
  const doc = useEditor((s) => s.doc);
  const result = useMemo(() => simulate(doc), [doc]);
  const latchDamage = useEditor((s) => s.latchDamage);
  const push = useToasts((s) => s.push);
  const lastDamaged = useRef('');

  useEffect(() => {
    if (!result.newlyDamaged.length) {
      lastDamaged.current = '';
      return;
    }
    const key = result.newlyDamaged.join(',');
    if (key === lastDamaged.current) return;
    lastDamaged.current = key;
    const names = result.newlyDamaged
      .map((id) => doc.components.find((c) => c.id === id)?.label ?? '')
      .filter(Boolean)
      .join('、');
    latchDamage(result.newlyDamaged);
    push({ severity: 'danger', message: `小灯泡 ${names} 实际功率过大，灯丝烧断了！` });
  }, [result, doc, latchDamage, push]);

  return <SimulationContext.Provider value={result}>{children}</SimulationContext.Provider>;
}

export function useSimulation(): SimulationResult {
  const r = useContext(SimulationContext);
  if (!r) throw new Error('useSimulation outside SimulationProvider');
  return r;
}
