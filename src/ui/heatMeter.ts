export interface HeatInterval {
  joules: number;
  watts: number;
  sinceMs: number;
}

export type HeatMeters = ReadonlyMap<string, HeatInterval>;

export function heatAt(interval: HeatInterval | undefined, nowMs: number): number {
  return interval ? interval.joules + interval.watts * Math.max(0, nowMs - interval.sinceMs) / 1000 : 0;
}

export function updateHeatMeters(previous: HeatMeters, powers: ReadonlyMap<string, number>, nowMs: number, initialJoules?: ReadonlyMap<string, number>): HeatMeters {
  const next = new Map<string, HeatInterval>();
  let changed = powers.size !== previous.size;
  for (const [id, power] of powers) {
    const watts = Number.isFinite(power) && power > 0 ? power : 0;
    const interval = previous.get(id);
    if (interval && interval.watts === watts) {
      next.set(id, interval);
    } else {
      const joules = interval ? heatAt(interval, nowMs) : initialJoules?.get(id) ?? 0;
      next.set(id, { joules, watts, sinceMs: nowMs });
      changed = true;
    }
  }
  return changed ? next : previous;
}
