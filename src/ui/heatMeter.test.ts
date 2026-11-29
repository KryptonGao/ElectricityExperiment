import { describe, expect, it } from 'vitest';
import { heatAt, updateHeatMeters } from './heatMeter';

describe('电热丝量热计', () => {
  it('按每段实际经过的时间计热；断电保持，重新通电续计', () => {
    const start = updateHeatMeters(new Map(), new Map([['heater', 0.9]]), 100);
    expect(heatAt(start.get('heater'), 2100)).toBeCloseTo(1.8);
    const changed = updateHeatMeters(start, new Map([['heater', 0.45]]), 2100);
    const off = updateHeatMeters(changed, new Map([['heater', 0]]), 6100);
    expect(heatAt(off.get('heater'), 9000)).toBeCloseTo(3.6);
    const restarted = updateHeatMeters(off, new Map([['heater', 3]]), 9100);
    expect(heatAt(restarted.get('heater'), 10100)).toBeCloseTo(6.6);
  });

  it('多根电热丝独立计量，切换视图或移动器材不重复计热，删除后清空', () => {
    const powers = new Map([['left', 1], ['right', 2]]);
    const start = updateHeatMeters(new Map(), powers, 0);
    expect(updateHeatMeters(start, powers, 1300)).toBe(start);
    const leftOnly = updateHeatMeters(start, new Map([['left', 1]]), 2000);
    expect(leftOnly.has('right')).toBe(false);
    const restored = updateHeatMeters(leftOnly, powers, 3000);
    expect(heatAt(restored.get('left'), 4000)).toBe(4);
    expect(heatAt(restored.get('right'), 4000)).toBe(2);
  });
});
