import { describe, expect, it } from 'vitest';
import { recordVoltage, scopeTracePath } from './scopeTrace';

describe('示波轨迹', () => {
  it('接线前留白，直流保持水平，调压产生阶跃而非插值波形', () => {
    const first = recordVoltage([], 1000, 2);
    const changed = recordVoltage(first, 1500, -1);
    expect(recordVoltage(first, 1250, 2)).toBe(first);
    expect(scopeTracePath([], 2000, 2000, 1)).toBe('');
    expect(scopeTracePath(changed, 2000, 2000, 1)).toBe('M60,10H90V40H120');
    expect(scopeTracePath(changed, 4000, 2000, 1)).toBe('M0,40H120');
  });

  it('保留窗口左端的有效值，并按每格电压缩放', () => {
    const samples = recordVoltage(recordVoltage([], 0, 1), 17000, 6);
    expect(scopeTracePath(samples, 17500, 1000, 2)).toBe('M0,25H60V0H120');
    expect(scopeTracePath(samples, 17500, 1000, 1)).toBe('M0,20H60V-30H120');
  });
});
