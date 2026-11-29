import { describe, expect, it } from 'vitest';
import { formatReading, formatSI } from './format';

describe('formatSI', () => {
  it.each([
    [0.3, 'A', '0.300 A'],
    [3, 'V', '3.00 V'],
    [12.5, 'Ω', '12.5 Ω'],
    [1500, 'Ω', '1.50 kΩ'],
    [0.0042, 'A', '4.20 mA'],
    [3e-6, 'A', '3.00 µA'],
    [0, 'W', '0 W'],
    [-0.3, 'A', '-0.300 A'],
  ])('%d %s → %s', (v, u, out) => expect(formatSI(v, u)).toBe(out));
});

it('用整数转速和无量纲数显示电动机、电磁铁的读数', () => {
  expect(formatReading(12500.4, 'r/min')).toBe('12500 r/min');
  expect(formatReading(0.006789, '')).toBe('0.00679');
});

it('电能表在小功率实验中保留可读的小数，单位始终为 kWh', () => {
  expect(formatReading(0, 'kWh')).toBe('0 kWh');
  expect(formatReading(1 / 3_600_000, 'kWh')).toBe('0.000000278 kWh');
});

it('小电阻的发热功率显示数值，不将过载误作短路', () => {
  expect(formatReading(2250, 'W')).toBe('2250 W');
  expect(formatReading(2250, 'W', true)).toBe('极大（短路）');
});
