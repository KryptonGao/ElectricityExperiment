import { defineComponent, type ComponentDefinition, type Fault, type Reading } from '../definition';

export interface MeterRangeState {
  terminal: string;
  full: number;
  /** Deflection contribution of this range (fraction of full scale). */
  wired: boolean;
}

export interface MeterState {
  kind: 'ammeter' | 'voltmeter';
  unit: 'A' | 'V';
  /** Pointer deflection as a fraction of full scale (can be < 0 or > 1). */
  deflection: number;
  ranges: MeterRangeState[];
  /** Index into `ranges` of the range in use, or null if not wired. */
  activeRange: number | null;
  /** Value indicated on the active scale. */
  value: number;
  reversed: boolean;
  overRange: boolean;
}

interface RangeSpec {
  terminal: string;
  full: number;
  /** Internal resistance of this range (Ω). */
  resistance: number;
}

function makeMeter(cfg: {
  type: 'ammeter' | 'voltmeter';
  name: string;
  aliases: string[];
  unit: 'A' | 'V';
  ranges: RangeSpec[];
  description: string;
  labelPrefix: string;
}): ComponentDefinition<MeterState> {
  const isAmmeter = cfg.type === 'ammeter';
  const xs = [-40, 0, 40];
  return defineComponent<MeterState>({
    type: cfg.type,
    name: cfg.name,
    symbolName: cfg.name,
    aliases: cfg.aliases,
    category: 'meter',
    description: cfg.description,
    size: { w: 120, h: 160 },
    labelPrefix: cfg.labelPrefix,
    terminals: [
      { id: 'neg', label: '−', x: xs[0], y: 60, polarity: 'negative' },
      ...cfg.ranges.map((r, i) => ({
        id: r.terminal,
        label: String(r.full),
        x: xs[i + 1],
        y: 60,
        polarity: 'positive' as const,
      })),
    ],
    defaultParams: {},
    paramSchema: [],
    stamp(_comp, ctx) {
      const neg = ctx.node('neg');
      for (const r of cfg.ranges) {
        ctx.resistor(`r${r.terminal}`, ctx.node(r.terminal), neg, r.resistance, { ideal: isAmmeter });
      }
    },
    analyze(comp, ctx) {
      const negWired = ctx.wireCount('neg') > 0;
      let deflection = 0;
      const ranges: MeterRangeState[] = cfg.ranges.map((r) => {
        const i = ctx.current(`r${r.terminal}`);
        deflection += isAmmeter ? i / r.full : (i * r.resistance) / r.full;
        return { terminal: r.terminal, full: r.full, wired: negWired && ctx.wireCount(r.terminal) > 0 };
      });
      const wiredIdx = ranges.map((r, i) => (r.wired ? i : -1)).filter((i) => i >= 0);
      const activeRange = wiredIdx.length ? wiredIdx[0] : null;
      const value = activeRange === null ? 0 : deflection * ranges[activeRange].full;
      const reversed = deflection < -0.01;
      const overRange = deflection > 1.0005;
      const faults: Fault[] = [];
      const label = cfg.name;

      if (wiredIdx.length > 1) {
        faults.push({
          code: 'meter-multi-range',
          severity: 'warning',
          message: `${label}的两个量程接线柱同时接入了电路，应只使用“−”和其中一个量程接线柱。`,
          componentId: comp.id,
        });
      }
      if (reversed) {
        faults.push({
          code: 'meter-reversed',
          severity: 'warning',
          message: `${label}正负接线柱接反，指针反向偏转！电流应从“+”接线柱流入、“−”接线柱流出。`,
          componentId: comp.id,
        });
      }
      if (overRange && activeRange !== null) {
        const r = ranges[activeRange];
        const severe = deflection > 2;
        faults.push({
          code: 'meter-overrange',
          severity: 'danger',
          message: `${label}超量程：实际${isAmmeter ? '电流' : '电压'}约 ${value.toFixed(2)} ${cfg.unit}，超过 ${r.full} ${cfg.unit} 量程${
            severe ? '，指针猛打到头，可能损坏电表' : ''
          }。${activeRange < ranges.length - 1 ? '请换用更大量程。' : ''}`,
          componentId: comp.id,
        });
      } else if (activeRange !== null && activeRange > 0 && !reversed) {
        const smaller = ranges[activeRange - 1];
        if (Math.abs(value) > 1e-4 && Math.abs(value) < smaller.full * 0.95) {
          faults.push({
            code: 'meter-small',
            severity: 'info',
            message: `${label}示数小于 ${smaller.full} ${cfg.unit}，可改用 0–${smaller.full} ${cfg.unit} 量程，读数更精确。`,
            componentId: comp.id,
          });
        }
      }

      const readings: Reading[] = [
        { key: 'value', label: isAmmeter ? '电流示数' : '电压示数', value, unit: cfg.unit },
      ];
      return {
        state: { kind: cfg.type, unit: cfg.unit, deflection, ranges, activeRange, value, reversed, overRange },
        readings,
        faults,
      };
    },
  });
}

export const ammeter = makeMeter({
  type: 'ammeter',
  name: '电流表',
  aliases: ['安培表', '电流计'],
  unit: 'A',
  labelPrefix: 'A',
  description: '双量程电流表（0–0.6 A / 0–3 A）。应串联在电路中，电流从“+”接线柱流入。',
  ranges: [
    { terminal: '0.6', full: 0.6, resistance: 0.001 },
    { terminal: '3', full: 3, resistance: 0.0002 },
  ],
});

export const voltmeter = makeMeter({
  type: 'voltmeter',
  name: '电压表',
  aliases: ['伏特表', '电压计'],
  unit: 'V',
  labelPrefix: 'V',
  description: '双量程电压表（0–3 V / 0–15 V）。应并联在被测电路两端，内阻极大。',
  ranges: [
    { terminal: '3', full: 3, resistance: 1e6 },
    { terminal: '15', full: 15, resistance: 5e6 },
  ],
});
