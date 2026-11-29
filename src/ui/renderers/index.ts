import type { ComponentInstance } from '../../circuit/types';
import type { ComponentAnalysis } from '../../circuit/definition';
import type { MeterState } from '../../circuit/components/meters';
import { boxResistance, throwPosition } from '../../circuit/components/changeover';
import type { LEDState, BuzzerState } from '../../circuit/components/indicators';
import { getCircuitBreakerStatus, getFuseStatus, protectionStatusLabel } from '../../circuit/components/protection';
import { formatMeter } from '../format';
import { batteryRenderer, supplyRenderer } from './sources';
import { resistorRenderer, rheostatRenderer, switchRenderer } from './passive';
import { lampRenderer } from './lamp';
import { meterRenderer } from './meters';
import { spdtRenderer, dpdtRenderer, resistanceBoxRenderer } from './changeover';
import { ledRenderer, buzzerRenderer } from './indicators';
import { fuseRenderer, circuitBreakerRenderer } from './protection';
import { oscilloscopeRenderer } from './oscilloscope';
import type { ComponentRenderer } from './types';

/**
 * UI renderer registry, parallel to the circuit component registry.
 * A new component needs a definition (circuit/) and a renderer (here).
 */
const renderers = new Map<string, ComponentRenderer<any>>();

export function registerRenderer(type: string, r: ComponentRenderer<any>): void {
  renderers.set(type, r);
}

export function getRenderer(type: string): ComponentRenderer | undefined {
  return renderers.get(type);
}

registerRenderer('battery', batteryRenderer);
registerRenderer('powerSupply', supplyRenderer);
registerRenderer('switch', switchRenderer);
registerRenderer('resistor', resistorRenderer);
registerRenderer('rheostat', rheostatRenderer);
registerRenderer('lamp', lampRenderer);
registerRenderer('ammeter', meterRenderer);
registerRenderer('voltmeter', meterRenderer);
registerRenderer('spdt', spdtRenderer);
registerRenderer('dpdt', dpdtRenderer);
registerRenderer('resistanceBox', resistanceBoxRenderer);
registerRenderer('led', ledRenderer);
registerRenderer('buzzer', buzzerRenderer);
registerRenderer('oscilloscope', oscilloscopeRenderer);
registerRenderer('fuse', fuseRenderer);
registerRenderer('circuitBreaker', circuitBreakerRenderer);

/** Short spec text shown under a component on the canvas. */
export function componentCaption(comp: ComponentInstance, analysis: ComponentAnalysis | undefined, showReadings: boolean): string {
  const p = comp.params;
  const label = comp.label ?? '';
  switch (comp.type) {
    case 'battery':
      return `${label}  ${(Number(p.cells) * 1.5).toFixed(1)} V`;
    case 'powerSupply':
      return `${label}  ${p.on === false ? '关' : `${Number(p.voltage).toFixed(1)} V`}`;
    case 'resistor':
      return `${label}  ${p.resistance} Ω`;
    case 'rheostat':
      return `${label}  ${p.maxResistance} Ω`;
    case 'lamp':
      return `${label}  ${p.ratedVoltage} V ${p.ratedPower} W`;
    case 'switch':
      return `${label}  ${p.closed ? '闭合' : '断开'}`;
    case 'spdt':
    case 'dpdt':
      return `${label}  ${throwPosition(comp)} 档`;
    case 'resistanceBox':
      return `${label}  ${boxResistance(comp)} Ω`;
    case 'led':
      return `${label}  ${(analysis?.state as LEDState | undefined)?.lit ? '发光' : '未亮'}`;
    case 'buzzer':
      return `${label}  ${(analysis?.state as BuzzerState | undefined)?.sounding ? '鸣响' : '未鸣响'}`;
    case 'fuse':
      return `${label}  ${p.ratedCurrent} A · ${protectionStatusLabel[getFuseStatus(comp)]}`;
    case 'circuitBreaker':
      return `${label}  ${p.ratedCurrent} A · ${protectionStatusLabel[getCircuitBreakerStatus(comp)]}`;
    case 'ammeter':
    case 'voltmeter': {
      const s = analysis?.state as MeterState | undefined;
      if (!showReadings || !s || s.activeRange === null) return label;
      return `${label}  ${formatMeter(s.value, s.ranges[s.activeRange].full)} ${s.unit}`;
    }
    default:
      return label;
  }
}
