import {
  bool, defineComponent, num,
  type AnalyzeContext, type Probe, type Reading, type StampContext,
} from '../definition';
import type { ComponentInstance } from '../types';

type Direction = -1 | 0 | 1;

function terminals(halfWidth: number) {
  return [
    { id: 'a', label: 'A', x: -halfWidth, y: 0 },
    { id: 'b', label: 'B', x: halfWidth, y: 0 },
  ];
}

function boundedParam(comp: ComponentInstance, key: string, fallback: number, { min, max }: { min: number; max: number }) {
  return Math.min(max, Math.max(min, num(comp, key, fallback)));
}

function stampResistance(ctx: StampContext, resistance: number) {
  ctx.resistor('r', ctx.node('a'), ctx.node('b'), resistance);
}

function electricalState(ctx: AnalyzeContext): Probe {
  return { voltage: ctx.voltage('a', 'b'), current: ctx.current('r') };
}

function electricalReadings({ voltage, current }: Probe): Reading[] {
  return [
    { key: 'U', label: '端电压', value: voltage, unit: 'V' },
    { key: 'I', label: '电流', value: current, unit: 'A' },
  ];
}

function textReading(key: string, label: string, value: number, displayValue: string) {
  return { key, label, value, unit: '', displayValue };
}

function currentDirection(current: number): Direction {
  if (Math.abs(current) < 1e-9) return 0;
  return current < 0 ? -1 : 1;
}

export interface MotorState extends Probe {
  rpm: number;
  direction: Direction;
}

const motorDefaults = { ratedVoltage: 3, ratedCurrent: 0.3, load: 50 };
const ratedVoltageRange = { min: 0.5, max: 15 };
const motorCurrentRange = { min: 0.01, max: 2 };
const motorLoadRange = { min: 0, max: 100 };
const MOTOR_RATED_RPM = 3000;

function motorRating(comp: ComponentInstance) {
  const voltage = boundedParam(comp, 'ratedVoltage', motorDefaults.ratedVoltage, ratedVoltageRange);
  const current = boundedParam(comp, 'ratedCurrent', motorDefaults.ratedCurrent, motorCurrentRange);
  return { voltage, current, windingResistance: 0.5 * voltage / current };
}

export const motor = defineComponent<MotorState>({
  type: 'motor',
  name: '直流电动机',
  symbolName: '电动机',
  aliases: ['马达', '直流电机', '直流马达'],
  category: 'load',
  description: '稳态教学近似：负载增大，电流增大、反电动势和转速降低；反接时反转。50% 负载、额定端电压下达到额定电流和 3000 r/min。不模拟启动、惯性或堵转。',
  size: { w: 120, h: 80 },
  labelPrefix: 'M',
  terminals: terminals(60),
  defaultParams: motorDefaults,
  paramSchema: [
    { key: 'ratedVoltage', label: '额定电压', kind: 'number', unit: 'V', ...ratedVoltageRange, step: 0.1, precision: 1 },
    { key: 'ratedCurrent', label: '额定电流', kind: 'number', unit: 'A', ...motorCurrentRange, step: 0.01, precision: 2 },
    { key: 'load', label: '机械负载', kind: 'number', unit: '%', ...motorLoadRange, step: 1, slider: true, hint: '50% 为额定工作点；100% 为模型的最大工作负载，不是堵转。' },
  ],
  stamp(comp, ctx) {
    const rating = motorRating(comp);
    const load = boundedParam(comp, 'load', motorDefaults.load, motorLoadRange) / 100;
    const currentFactor = 0.4 + 1.2 * load;
    stampResistance(ctx, rating.voltage / (rating.current * currentFactor));
  },
  analyze(comp, ctx) {
    const probe = electricalState(ctx);
    const rating = motorRating(comp);
    const direction = currentDirection(probe.current);
    const backEmf = Math.max(0, Math.abs(probe.voltage) - Math.abs(probe.current) * rating.windingResistance);
    const ratedBackEmf = rating.voltage - rating.current * rating.windingResistance;
    const rpm = direction === 0 ? 0 : MOTOR_RATED_RPM * backEmf / ratedBackEmf;
    return {
      state: { ...probe, rpm, direction },
      readings: [
        ...electricalReadings(probe),
        { key: 'rpm', label: '转速', value: rpm, unit: 'r/min' },
        textReading('direction', '转向', direction, direction === 0 ? '停止' : direction > 0 ? '正转' : '反转'),
      ],
      faults: [],
      probe,
    };
  },
});

export interface HeaterState extends Probe {
  power: number;
}

const heaterDefaults = { resistance: 10 };
const heaterResistanceRange = { min: 0.1, max: 1000 };

function heaterResistance(comp: ComponentInstance) {
  return boundedParam(comp, 'resistance', heaterDefaults.resistance, heaterResistanceRange);
}

export const heater = defineComponent<HeaterState>({
  type: 'heater',
  name: '电热丝',
  symbolName: '电热丝',
  aliases: ['发热丝', '电热器'],
  category: 'load',
  description: '将电能转化为热。按定值电阻近似，瞬时发热功率 P = I²R，与电流方向无关。',
  size: { w: 120, h: 80 },
  labelPrefix: 'EH',
  terminals: terminals(60),
  defaultParams: heaterDefaults,
  paramSchema: [
    { key: 'resistance', label: '电热丝电阻', kind: 'number', unit: 'Ω', ...heaterResistanceRange, step: 0.1, precision: 1 },
  ],
  stamp(comp, ctx) {
    stampResistance(ctx, heaterResistance(comp));
  },
  analyze(comp, ctx) {
    const probe = electricalState(ctx);
    const power = probe.current ** 2 * heaterResistance(comp);
    return {
      state: { ...probe, power },
      readings: [...electricalReadings(probe), { key: 'P', label: '发热功率', value: power, unit: 'W' }],
      faults: [],
      probe,
    };
  },
});

export interface ElectromagnetState extends Probe {
  strength: number;
  direction: Direction;
}

const magnetDefaults = { turns: 100, coilResistance: 10, ironCore: true };
const magnetTurnsRange = { min: 1, max: 1000 };
const coilResistanceRange = { min: 0.1, max: 1000 };
const MAGNET_REFERENCE_AMPERE_TURNS = 30;
const MAGNET_IRON_CORE_GAIN = 3;

export const electromagnet = defineComponent<ElectromagnetState>({
  type: 'electromagnet',
  name: '电磁铁',
  symbolName: '电磁铁',
  aliases: ['电磁线圈'],
  category: 'load',
  description: '用安匝数 N|I| 比较磁性强弱，30 安匝的空心线圈为相对强度 1；加铁芯时用 3 倍示意，不模拟磁饱和。按图示绕向，电流从 A 到 B 时 A 端为 N 极，反接时两极互换。',
  size: { w: 160, h: 80 },
  labelPrefix: 'EM',
  terminals: terminals(80),
  defaultParams: magnetDefaults,
  paramSchema: [
    { key: 'turns', label: '线圈匝数', kind: 'number', unit: '匝', ...magnetTurnsRange, step: 1, precision: 0, hint: '可独立于线圈电阻调节，用于控制变量对比。' },
    { key: 'coilResistance', label: '线圈电阻', kind: 'number', unit: 'Ω', ...coilResistanceRange, step: 0.1, precision: 1 },
    { key: 'ironCore', label: '铁芯', kind: 'boolean', onLabel: '有铁芯', offLabel: '无铁芯' },
  ],
  stamp(comp, ctx) {
    stampResistance(ctx, boundedParam(comp, 'coilResistance', magnetDefaults.coilResistance, coilResistanceRange));
  },
  analyze(comp, ctx) {
    const probe = electricalState(ctx);
    const direction = currentDirection(probe.current);
    const turns = Math.round(boundedParam(comp, 'turns', magnetDefaults.turns, magnetTurnsRange));
    const ampereTurns = direction === 0 ? 0 : turns * Math.abs(probe.current);
    const gain = bool(comp, 'ironCore', magnetDefaults.ironCore) ? MAGNET_IRON_CORE_GAIN : 1;
    const strength = gain * ampereTurns / MAGNET_REFERENCE_AMPERE_TURNS;
    const poles = direction === 0 ? '无磁极' : direction > 0 ? 'A：N，B：S' : 'A：S，B：N';
    return {
      state: { ...probe, strength, direction },
      readings: [
        ...electricalReadings(probe),
        { key: 'NI', label: '安匝数', value: ampereTurns, unit: 'A·匝' },
        { key: 'strength', label: '相对磁性强度', value: strength, unit: '' },
        textReading('polarity', '磁极', direction, poles),
      ],
      faults: [],
      probe,
    };
  },
});

export interface BellState extends Probe {
  ringing: boolean;
}

const bellDefaults = { ratedVoltage: 3, coilResistance: 20 };
const BELL_PICKUP_RATIO = 0.6;

export const bell = defineComponent<BellState>({
  type: 'bell',
  name: '电铃',
  symbolName: '电铃',
  aliases: ['电磁铃'],
  category: 'load',
  description: '非极性电磁铃。用等效线圈电阻求平均电流，不逐次模拟触点通断。端电压的绝对值达到额定电压的 60%（默认 1.8 V）即鸣响；低于阈值时仍可有电流，但不足以带动铃锤。',
  size: { w: 120, h: 80 },
  labelPrefix: 'BL',
  terminals: terminals(60),
  defaultParams: bellDefaults,
  paramSchema: [
    { key: 'ratedVoltage', label: '额定电压', kind: 'number', unit: 'V', ...ratedVoltageRange, step: 0.1, precision: 1, hint: '起鸣端电压为额定值的 60%，与接线方向无关。' },
    { key: 'coilResistance', label: '等效线圈电阻', kind: 'number', unit: 'Ω', ...coilResistanceRange, step: 0.1, precision: 1 },
  ],
  stamp(comp, ctx) {
    stampResistance(ctx, boundedParam(comp, 'coilResistance', bellDefaults.coilResistance, coilResistanceRange));
  },
  analyze(comp, ctx) {
    const probe = electricalState(ctx);
    const ratedVoltage = boundedParam(comp, 'ratedVoltage', bellDefaults.ratedVoltage, ratedVoltageRange);
    const ringing = Math.abs(probe.voltage) >= BELL_PICKUP_RATIO * ratedVoltage;
    return {
      state: { ...probe, ringing },
      readings: [...electricalReadings(probe), textReading('ringing', '鸣响状态', Number(ringing), ringing ? '鸣响' : '未鸣响')],
      faults: [],
      probe,
    };
  },
});

export interface ResistanceWireState extends Probe {
  resistance: number;
}

const wireMaterials = [
  { value: 'nichrome', label: '镍铬合金', resistivity: 1.00 },
  { value: 'constantan', label: '康铜', resistivity: 0.49 },
  { value: 'iron', label: '铁', resistivity: 0.0971 },
  { value: 'aluminum', label: '铝', resistivity: 0.0265 },
  { value: 'copper', label: '铜', resistivity: 0.0172 },
];
const wireDefaults = { material: 'nichrome', length: 1, area: 0.5 };
const wireLengthRange = { min: 0.1, max: 100 };
const wireAreaRange = { min: 0.01, max: 5 };

function wireResistance(comp: ComponentInstance) {
  const material = wireMaterials.find(({ value }) => value === comp.params.material) ?? wireMaterials[0];
  const length = boundedParam(comp, 'length', wireDefaults.length, wireLengthRange);
  const area = boundedParam(comp, 'area', wireDefaults.area, wireAreaRange);
  return material.resistivity * length / area;
}

export const resistanceWire = defineComponent<ResistanceWireState>({
  type: 'resistanceWire',
  name: '实验电阻丝',
  symbolName: '电阻',
  aliases: ['电阻丝', '电阻线'],
  category: 'resistance',
  description: '按室温电阻率近似，用 R = ρL/A 比较材料、长度和横截面积对电阻的影响。ρ 以 Ω·mm²/m 计，不模拟温升。',
  size: { w: 160, h: 80 },
  labelPrefix: 'RW',
  terminals: terminals(80),
  defaultParams: wireDefaults,
  paramSchema: [
    { key: 'material', label: '材料', kind: 'select', options: wireMaterials.map(({ value, label }) => ({ value, label })) },
    { key: 'length', label: '长度', kind: 'number', unit: 'm', ...wireLengthRange, step: 0.1, precision: 1 },
    { key: 'area', label: '横截面积', kind: 'number', unit: 'mm²', ...wireAreaRange, step: 0.01, precision: 2 },
  ],
  stamp(comp, ctx) {
    stampResistance(ctx, wireResistance(comp));
  },
  analyze(comp, ctx) {
    const probe = electricalState(ctx);
    const resistance = wireResistance(comp);
    return {
      state: { ...probe, resistance },
      readings: [...electricalReadings(probe), { key: 'R', label: '电阻', value: resistance, unit: 'Ω' }],
      faults: [],
      probe,
    };
  },
});
