import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import type { HeaterState } from '../circuit/components/labLoads';
import { useEditor } from '../store/editorStore';
import { useSimulation } from './simulation';
import { formatSI } from './format';
import { heatAt, updateHeatMeters, type HeatMeters } from './heatMeter';

const HeatContext = createContext<{ meters: HeatMeters; reset: (id: string) => void } | null>(null);

export function HeaterHeatProvider({ children }: { children: ReactNode }) {
  const components = useEditor((state) => state.doc.components);
  const result = useSimulation();
  const [meters, setMeters] = useState<HeatMeters>(() => new Map());

  useLayoutEffect(() => {
    const powers = new Map<string, number>();
    for (const comp of components) {
      if (comp.type !== 'heater') continue;
      const state = result.components[comp.id]?.state as HeaterState | undefined;
      powers.set(comp.id, result.status === 'ok' ? state?.power ?? 0 : 0);
    }
    const now = performance.now();
    setMeters((previous) => updateHeatMeters(previous, powers, now));
  }, [components, result]);

  function reset(id: string) {
    const now = performance.now();
    setMeters((previous) => {
      const interval = previous.get(id);
      return interval ? new Map(previous).set(id, { ...interval, joules: 0, sinceMs: now }) : previous;
    });
  }
  return <HeatContext.Provider value={{ meters, reset }}>{children}</HeatContext.Provider>;
}

export function HeaterHeatReading({ id }: { id: string }) {
  const meter = useContext(HeatContext)!;
  const interval = meter.meters.get(id);
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!interval?.watts) return;
    setNow(performance.now());
    const timer = window.setInterval(() => setNow(performance.now()), 200);
    return () => window.clearInterval(timer);
  }, [interval]);
  return (
    <div className="rounded-lg bg-slate-50 px-2.5 py-2">
      <div className="flex items-baseline justify-between gap-1 text-[10.5px] text-slate-500">
        <span>累计热量</span>
        <button type="button" aria-label="将累计热量清零" onClick={() => meter.reset(id)} className="rounded px-1 text-blue-700 hover:bg-blue-50 focus-visible:outline-blue-600">清零</button>
      </div>
      <div className="text-[14px] font-semibold tabular-nums text-slate-800" data-testid="reading-Q">{formatSI(heatAt(interval, now), 'J')}</div>
    </div>
  );
}
