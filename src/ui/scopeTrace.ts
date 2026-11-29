import { scopeDivisions, scopeScales } from '../circuit/components/oscilloscope';

export interface ScopeSample { time: number; voltage: number }
export const plotWidth = scopeDivisions.horizontal * 15;
export const plotHeight = scopeDivisions.vertical * 10;
const maxWindowMs = 1000 * scopeDivisions.horizontal * Math.max(...scopeScales.secondsPerDiv);

function inWindow(samples: ScopeSample[], start: number): ScopeSample[] {
  let first = 0;
  while (first + 1 < samples.length && samples[first + 1].time <= start) first++;
  return samples.slice(first);
}

export function recordVoltage(samples: ScopeSample[], time: number, voltage: number): ScopeSample[] {
  if (samples.at(-1)?.voltage === voltage) return samples;
  return [...inWindow(samples, time - maxWindowMs).slice(-511), { time, voltage }];
}

export function scopeTracePath(samples: ScopeSample[], now: number, windowMs: number, voltsPerDiv: number): string {
  const start = now - windowMs;
  const visible = inWindow(samples, start);
  if (!visible.length) return '';
  const screenX = (time: number) => Math.max(0, Math.min(plotWidth, plotWidth * (time - start) / windowMs));
  const screenY = (voltage: number) => plotHeight / 2 - voltage * 10 / voltsPerDiv;
  const [first, ...changes] = visible;
  return `M${screenX(first.time)},${screenY(first.voltage)}` +
    changes.map(({ time, voltage }) => `H${screenX(time)}V${screenY(voltage)}`).join('') + `H${plotWidth}`;
}
