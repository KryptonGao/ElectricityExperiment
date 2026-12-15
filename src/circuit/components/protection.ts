import { bool, defineComponent, num, R_IDEAL, type AnalyzeContext, type ComponentAnalysis, type NumberParam, type StampContext, type TerminalDef } from '../definition';
import type { ComponentInstance } from '../types';

type FuseStatus = 'conducting' | 'blown';
type BreakerStatus = 'closed' | 'open' | 'tripped';
type ProtectionStatus = FuseStatus | BreakerStatus;

interface ProtectionState<Status extends ProtectionStatus> {
  status: Status;
  current: number;
  voltage: number;
}

export type FuseState = ProtectionState<FuseStatus>;
export type CircuitBreakerState = ProtectionState<BreakerStatus>;

export const protectionStatusLabel: Record<ProtectionStatus, string> = {
  conducting: '导通',
  blown: '已熔断',
  closed: '合闸',
  open: '分闸',
  tripped: '已跳闸',
};

const DEFAULT_RATED_CURRENT = 1;
const DEFAULT_BREAKER_CLOSED = true;
const terminals: TerminalDef[] = [
  { id: 'a', label: '', x: -60, y: 0 },
  { id: 'b', label: '', x: 60, y: 0 },
];
const ratedCurrentParam: NumberParam = {
  key: 'ratedCurrent', label: '额定电流', kind: 'number', unit: 'A', min: 0.1, max: 5, step: 0.1, precision: 1,
};

export function getFuseStatus(comp: ComponentInstance): FuseStatus {
  return comp.damaged ? 'blown' : 'conducting';
}

export function getCircuitBreakerStatus(comp: ComponentInstance): BreakerStatus {
  if (comp.damaged) return 'tripped';
  return bool(comp, 'closed', DEFAULT_BREAKER_CLOSED) ? 'closed' : 'open';
}

function isConducting(status: ProtectionStatus): boolean {
  return status === 'conducting' || status === 'closed';
}

function stampContact(status: ProtectionStatus, ctx: StampContext): void {
  if (isConducting(status)) ctx.resistor('contact', ctx.node('a'), ctx.node('b'), R_IDEAL, { ideal: true });
}

function analyzeContact<Status extends ProtectionStatus>(
  comp: ComponentInstance, ctx: AnalyzeContext, status: Status,
): ComponentAnalysis<ProtectionState<Status>> {
  const conducting = isConducting(status);
  const configuredCurrent = num(comp, 'ratedCurrent', DEFAULT_RATED_CURRENT);
  const ratedCurrent = configuredCurrent > 0 ? configuredCurrent : DEFAULT_RATED_CURRENT;
  const current = conducting ? ctx.current('contact') : 0;
  const voltage = conducting ? 0 : ctx.voltage('a', 'b');
  const analysis: ComponentAnalysis<ProtectionState<Status>> = {
    state: { status, current, voltage },
    readings: [
      { key: 'I', label: `通过电流（${protectionStatusLabel[status]}）`, value: current, unit: 'A' },
      { key: 'U', label: '两端电压', value: voltage, unit: 'V' },
      { key: 'ratedCurrent', label: '额定电流', value: ratedCurrent, unit: 'A' },
    ],
    faults: [],
    damage: conducting && Math.abs(current) > ratedCurrent,
    probe: { voltage, current },
  };
  if (status === 'blown') {
    analysis.faults.push({
      code: 'fuse-blown', severity: 'danger', message: '保险丝已熔断（断路）。请排除过载后更换保险丝。', componentId: comp.id,
    });
  } else if (status === 'tripped') {
    analysis.faults.push({
      code: 'breaker-tripped', severity: 'danger', message: '断路器已因过电流跳闸。请排除过载后复位。', componentId: comp.id,
    });
  }
  return analysis;
}

export const fuse = defineComponent<FuseState>({
  type: 'fuse',
  name: '保险丝',
  symbolName: '熔断器',
  aliases: ['保险管'],
  category: 'control',
  description: '串联在电路中。通过的电流超过额定电流时熔断；排除过载后需更换保险丝。',
  size: { w: 120, h: 80 },
  labelPrefix: 'FU',
  latch: {
    message: '过流熔断，电路已断开。',
    restoreLabel: '更换保险丝',
    protective: true,
  },
  terminals,
  defaultParams: { ratedCurrent: DEFAULT_RATED_CURRENT },
  paramSchema: [ratedCurrentParam],
  stamp: (comp, ctx) => stampContact(getFuseStatus(comp), ctx),
  analyze: (comp, ctx) => analyzeContact(comp, ctx, getFuseStatus(comp)),
});

export const circuitBreaker = defineComponent<CircuitBreakerState>({
  type: 'circuitBreaker',
  name: '断路器',
  symbolName: '断路器',
  aliases: ['空气开关', '空开', '自动开关'],
  category: 'control',
  description: '点击手柄可分闸或合闸。通过的电流超过额定电流时自动跳闸；排除过载后可点击手柄复位。',
  size: { w: 120, h: 80 },
  labelPrefix: 'QF',
  latch: {
    message: '过流跳闸，电路已断开。',
    restoreLabel: '复位断路器',
    protective: true,
  },
  terminals,
  defaultParams: { ratedCurrent: DEFAULT_RATED_CURRENT, closed: DEFAULT_BREAKER_CLOSED },
  paramSchema: [ratedCurrentParam, { key: 'closed', label: '手柄状态', kind: 'boolean', onLabel: '合闸', offLabel: '分闸' }],
  stamp: (comp, ctx) => stampContact(getCircuitBreakerStatus(comp), ctx),
  analyze: (comp, ctx) => analyzeContact(comp, ctx, getCircuitBreakerStatus(comp)),
});
