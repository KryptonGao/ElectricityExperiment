import { useEffect, useLayoutEffect, useState } from 'react';
import { create } from 'zustand';
import { initialEnergyKWh, JOULES_PER_KWH, type PowerMeterState } from '../circuit/components/powerMeters';
import type { HeaterState } from '../circuit/components/labLoads';
import type { CircuitDoc } from '../circuit/types';
import { useEditor, type EditorState } from '../store/editorStore';
import { heatAt, updateHeatMeters, type HeatMeters } from './heatMeter';
import { useSimulation } from './simulation';
import { formatKWh } from './format';

const emptyMeters: HeatMeters = new Map();
const useIntervals = create<{ session: number; meters: HeatMeters }>(() => ({ session: -1, meters: emptyMeters }));

export function EnergyMeterClock() {
  const doc = useEditor((state) => state.doc);
  const session = useEditor((state) => state.experimentSession);
  const result = useSimulation();
  useLayoutEffect(() => {
    const powers = new Map<string, number>();
    const initialJoules = new Map<string, number>();
    for (const comp of doc.components) {
      if (comp.type !== 'energyMeter' && comp.type !== 'heater') continue;
      const state = result.components[comp.id]?.state as PowerMeterState | HeaterState | undefined;
      powers.set(comp.id, result.status === 'ok' ? state?.power ?? 0 : 0);
      if (comp.type === 'energyMeter') initialJoules.set(comp.id, initialEnergyKWh(comp) * JOULES_PER_KWH);
    }
    useIntervals.setState((previous) => {
      const base = previous.session === session ? previous.meters : emptyMeters;
      const meters = updateHeatMeters(base, powers, performance.now(), initialJoules);
      return meters === previous.meters && previous.session === session ? previous : { session, meters };
    });
  }, [doc, session, result]);
  return null;
}

export function useMeterJoules(id: string | undefined): number {
  const interval = useIntervals((store) => id === undefined ? undefined : store.meters.get(id));
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!interval?.watts) return;
    setNow(performance.now());
    const timer = window.setInterval(() => setNow(performance.now()), 200);
    return () => window.clearInterval(timer);
  }, [interval]);
  return heatAt(interval, now);
}

export function useEnergyKWh(id: string | undefined): number {
  return useMeterJoules(id) / JOULES_PER_KWH;
}

export function EnergyReading({ id }: { id: string }) {
  return <>{formatKWh(useEnergyKWh(id))}</>;
}

export function resetMeter(id: string) {
  useIntervals.setState((previous) => {
    const interval = previous.meters.get(id);
    return interval ? { meters: new Map(previous.meters).set(id, { joules: 0, watts: interval.watts, sinceMs: performance.now() }) } : previous;
  });
}

export function snapshotEnergyReadings({ doc, experimentSession }: Pick<EditorState, 'doc' | 'experimentSession'>): CircuitDoc {
  const { session, meters } = useIntervals.getState();
  if (session !== experimentSession || !meters.size) return doc;
  let changed = false;
  const now = performance.now();
  const components = doc.components.map((comp) => {
    const interval = comp.type === 'energyMeter' ? meters.get(comp.id) : undefined;
    if (!interval) return comp;
    const energyKWh = heatAt(interval, now) / JOULES_PER_KWH;
    if (energyKWh === comp.params.energyKWh) return comp;
    changed = true;
    return { ...comp, params: { ...comp.params, energyKWh } };
  });
  return changed ? { ...doc, components } : doc;
}
