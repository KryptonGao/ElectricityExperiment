import { describe, expect, it } from 'vitest';
import type { MeterState } from '../circuit/components/meters';
import type { ResistanceWireState } from '../circuit/components/labLoads';
import { simulate } from '../circuit/simulate';
import type { CircuitDoc, ComponentInstance } from '../circuit/types';
import { TEMPLATES } from './templates';

const resistanceFactorsTemplate = TEMPLATES.find((template) => template.id === 'resistance-factors')!;
const seriesParasiticResistance = 0.0008;

function componentByType(document: CircuitDoc, type: string): ComponentInstance {
  const component = document.components.find((candidate) => candidate.type === type);
  if (!component) throw new Error(`缺少元件 ${type}`);
  return component;
}

function buildClosedCircuit(changes: Record<string, string | number> = {}) {
  const document = resistanceFactorsTemplate.build();
  const switchComponent = componentByType(document, 'switch');
  switchComponent.params.closed = true;
  const resistanceWire = componentByType(document, 'resistanceWire');
  resistanceWire.params = { ...resistanceWire.params, ...changes };
  const ammeter = componentByType(document, 'ammeter');
  return { document, result: simulate(document), resistanceWire, ammeter };
}

function meterState(result: ReturnType<typeof simulate>, ammeter: ComponentInstance): MeterState {
  return result.components[ammeter.id].state as MeterState;
}

function resistanceState(result: ReturnType<typeof simulate>, resistanceWire: ComponentInstance): ResistanceWireState {
  return result.components[resistanceWire.id].state as ResistanceWireState;
}

describe('探究电阻的影响因素模板', () => {
  it('预置四个元件、三段说明和 3 A 正向量程串联回路', () => {
    const document = resistanceFactorsTemplate.build();
    const types = document.components.map((component) => component.type);
    const powerSupply = componentByType(document, 'powerSupply');
    const switchComponent = componentByType(document, 'switch');
    const resistanceWire = componentByType(document, 'resistanceWire');
    const ammeter = componentByType(document, 'ammeter');

    expect(types).toEqual(['powerSupply', 'switch', 'resistanceWire', 'ammeter']);
    expect(document.wires).toHaveLength(4);
    expect(powerSupply.params).toMatchObject({ voltage: 0.5, maxCurrent: 3, on: true });
    expect(switchComponent.params.closed).toBe(false);
    expect(resistanceWire.params).toMatchObject({ material: 'nichrome', length: 1, area: 0.1 });
    expect(document.wires).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: { componentId: powerSupply.id, terminalId: 'pos' }, to: { componentId: switchComponent.id, terminalId: 'a' } }),
      expect.objectContaining({ from: { componentId: switchComponent.id, terminalId: 'b' }, to: { componentId: resistanceWire.id, terminalId: 'a' } }),
      expect.objectContaining({ from: { componentId: resistanceWire.id, terminalId: 'b' }, to: { componentId: ammeter.id, terminalId: '3' } }),
      expect.objectContaining({ from: { componentId: ammeter.id, terminalId: 'neg' }, to: { componentId: powerSupply.id, terminalId: 'neg' } }),
    ]));
  });

  it('开路无电流，合闸后串联通电且电流表正向', () => {
    const openDocument = resistanceFactorsTemplate.build();
    const openAmmeter = componentByType(openDocument, 'ammeter');
    const openResult = simulate(openDocument);
    const openMeter = meterState(openResult, openAmmeter);

    expect(openResult.status).toBe('ok');
    expect(openMeter.value).toBeCloseTo(0, 9);
    expect(openMeter.reversed).toBe(false);

    const { result, resistanceWire, ammeter } = buildClosedCircuit();
    const closedMeter = meterState(result, ammeter);
    const wireState = resistanceState(result, resistanceWire);
    const expectedCurrent = 0.5 / (10 + seriesParasiticResistance);

    expect(result.status).toBe('ok');
    expect(result.faults.filter((fault) => fault.severity === 'danger')).toHaveLength(0);
    expect(closedMeter.activeRange).toBe(1);
    expect(closedMeter.value).toBeCloseTo(expectedCurrent, 5);
    expect(closedMeter.reversed).toBe(false);
    expect(closedMeter.overRange).toBe(false);
    expect(wireState.current).toBeCloseTo(expectedCurrent, 5);
    expect(wireState.voltage).toBeLessThan(0.5);
    expect(wireState.voltage).toBeCloseTo(0.5 - expectedCurrent * seriesParasiticResistance, 5);
  });

  it.each([
    ['铜材料', { material: 'copper' }, 0.172],
    ['长度加倍', { length: 2 }, 20],
    ['面积加倍', { area: 0.2 }, 5],
  ])('分别改变%s得到独立结果', (_name, changes, expectedResistance) => {
    const { result, resistanceWire, ammeter } = buildClosedCircuit(changes);
    const wireState = resistanceState(result, resistanceWire);
    const meter = meterState(result, ammeter);
    const expectedCurrent = 0.5 / (expectedResistance + seriesParasiticResistance);

    expect(wireState.resistance).toBeCloseTo(expectedResistance, 6);
    expect(wireState.current).toBeCloseTo(expectedCurrent, 5);
    expect(meter.value).toBeCloseTo(expectedCurrent, 5);
    expect(meter.reversed).toBe(false);
    expect(meter.overRange).toBe(false);
  });

  it('基准几何下各材料均不超过 3 A 量程', () => {
    for (const material of ['nichrome', 'constantan', 'iron', 'aluminum', 'copper']) {
      const { result, ammeter } = buildClosedCircuit({ material });
      const meter = meterState(result, ammeter);

      expect(meter.activeRange).toBe(1);
      expect(meter.value).toBeGreaterThan(0);
      expect(meter.value).toBeLessThanOrEqual(3);
      expect(meter.overRange).toBe(false);
      expect(result.faults.map((fault) => fault.code)).not.toContain('meter-overrange');
    }
  });
});
