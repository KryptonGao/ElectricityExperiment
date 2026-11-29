import { CircuitBuilder } from '../circuit/factory';
import type { CircuitDoc } from '../circuit/types';

export interface Template {
  id: string;
  name: string;
  description: string;
  instructions?: string[];
  build(): CircuitDoc;
}

const p = (x: number, y: number) => ({ x, y });

export const TEMPLATES: Template[] = [
  {
    id: 'series',
    name: '串联电路',
    description: '电池组、开关、两只小灯泡与电流表串联。',
    build() {
      const b = new CircuitBuilder();
      const E = b.add('battery', {}, 0, -180);
      const S = b.add('switch', { closed: true }, 240, -180);
      const L1 = b.add('lamp', {}, 440, -220);
      const L2 = b.add('lamp', {}, 600, -220);
      const A = b.add('ammeter', {}, 300, 60);
      b.wire(E, 'pos', S, 'a');
      b.wire(S, 'b', L1, 'a');
      b.wire(L1, 'b', L2, 'a');
      b.wire(L2, 'b', A, '0.6', [p(720, -180), p(720, 200), p(300, 200)]);
      b.wire(A, 'neg', E, 'neg', [p(260, 160), p(-80, 160)]);
      return b.doc;
    },
  },
  {
    id: 'parallel',
    name: '并联电路',
    description: '两只小灯泡并联，电流表测干路电流。',
    build() {
      const b = new CircuitBuilder();
      const E = b.add('battery', {}, 0, -200);
      const S = b.add('switch', { closed: true }, 240, -200);
      const L1 = b.add('lamp', { ratedVoltage: 3.8, ratedPower: 1.14 }, 480, -120);
      const L2 = b.add('lamp', { ratedVoltage: 3.8, ratedPower: 1.14 }, 480, 80);
      const A = b.add('ammeter', {}, 240, 160);
      b.wire(E, 'pos', S, 'a');
      b.wire(S, 'b', L1, 'a', [p(380, -200), p(380, -80)]);
      b.wire(L1, 'a', L2, 'a', [p(420, -80), p(420, 120)]);
      b.wire(L1, 'b', L2, 'b', [p(540, -80), p(540, 120)]);
      b.wire(L2, 'b', A, '3', [p(520, 300), p(280, 300)]);
      b.wire(A, 'neg', E, 'neg', [p(200, 260), p(-80, 260)]);
      return b.doc;
    },
  },
  {
    id: 'voltammetry',
    name: '伏安法测电阻',
    description: '学生电源、滑动变阻器调节，电流表、电压表测定值电阻。',
    build() {
      const b = new CircuitBuilder();
      const U = b.add('powerSupply', { voltage: 3 }, 0, -200);
      const S = b.add('switch', { closed: false }, 220, -100);
      const RP = b.add('rheostat', { position: 0 }, 480, -140);
      const R = b.add('resistor', { resistance: 10 }, 580, 60, 90);
      const A = b.add('ammeter', {}, 300, 180);
      const V = b.add('voltmeter', {}, 760, 60);
      b.wire(U, 'pos', S, 'a', [p(40, -100)]);
      b.wire(S, 'b', RP, 'C', [p(320, -100), p(320, -180)]);
      b.wire(RP, 'B', R, 'a');
      b.wire(R, 'b', A, '0.6', [p(580, 300), p(300, 300)]);
      b.wire(A, 'neg', U, 'neg', [p(260, 280), p(-40, 280)]);
      b.wire(R, 'b', V, 'neg');
      b.wire(R, 'a', V, '3', [p(640, 0), p(640, -40), p(860, -40), p(860, 200), p(760, 200)]);
      return b.doc;
    },
  },
  {
    id: 'lamp-power',
    name: '测小灯泡电功率',
    description: '三节干电池供电，滑动变阻器调节小灯泡两端电压（灯丝电阻随温度变化）。',
    build() {
      const b = new CircuitBuilder();
      const E = b.add('battery', { cells: 3 }, 0, -100);
      const S = b.add('switch', { closed: false }, 220, -100);
      const RP = b.add('rheostat', { position: 0, maxResistance: 20 }, 480, -140);
      const L = b.add('lamp', { ratedVoltage: 2.5, ratedPower: 0.75, temperatureDependent: true }, 620, 20);
      const A = b.add('ammeter', {}, 300, 180);
      const V = b.add('voltmeter', {}, 840, 40);
      b.wire(E, 'pos', S, 'a');
      b.wire(S, 'b', RP, 'C', [p(320, -100), p(320, -180)]);
      b.wire(RP, 'B', L, 'a');
      b.wire(L, 'b', A, '0.6', [p(660, 300), p(300, 300)]);
      b.wire(A, 'neg', E, 'neg', [p(260, 280), p(-80, 280)]);
      b.wire(L, 'b', V, 'neg', [p(720, 60), p(720, 140), p(800, 140)]);
      b.wire(L, 'a', V, '3', [p(540, 60), p(540, 200), p(840, 200)]);
      return b.doc;
    },
  },
  {
    id: 'resistance-factors',
    name: '探究电阻的影响因素',
    description: '学生电源、开关、电阻丝和电流表串联，探究材料、长度和横截面积对电阻的影响。',
    instructions: [
      '合闸选电阻丝记录基准 R/I。',
      '保持电源电压，每轮先断开并还原基准，再只改材料为铜 / 长度为 2 m / 横截面积为 0.20 mm² 三者之一（不是累加）。',
      '重新合闸比较阻值和电流表读数。',
    ],
    build() {
      const builder = new CircuitBuilder();
      const powerSupply = builder.add('powerSupply', { voltage: 0.5, maxCurrent: 3, on: true }, -180, -120);
      const switchComponent = builder.add('switch', { closed: false }, 40, -80);
      const resistanceWire = builder.add('resistanceWire', { material: 'nichrome', length: 1, area: 0.1 }, 280, -80);
      const ammeter = builder.add('ammeter', {}, 100, 100);
      builder.wire(powerSupply, 'pos', switchComponent, 'a');
      builder.wire(switchComponent, 'b', resistanceWire, 'a');
      builder.wire(resistanceWire, 'b', ammeter, '3', [p(400, -80), p(400, 220), p(140, 220)]);
      builder.wire(ammeter, 'neg', powerSupply, 'neg', [p(60, 260), p(-300, 260), p(-300, -80)]);
      return builder.doc;
    },
  },
];
