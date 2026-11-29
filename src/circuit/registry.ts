import type { ComponentDefinition } from './definition';
import { battery, powerSupply } from './components/sources';
import { knifeSwitch, resistor, rheostat } from './components/passive';
import { lamp } from './components/lamp';
import { ammeter, voltmeter } from './components/meters';
import { spdt, dpdt, resistanceBox } from './components/changeover';
import { led, buzzer } from './components/indicators';
import { motor, heater, electromagnet, bell, resistanceWire } from './components/labLoads';
import { fuse, circuitBreaker } from './components/protection';
import { oscilloscope } from './components/oscilloscope';
import { relay } from './components/relay';
import { energyMeter, wattmeter } from './components/powerMeters';
import { multimeter } from './components/multimeter';
import { ohmmeter } from './components/ohmmeter';
import { junction } from './components/junction';

/**
 * Component registry. New components register here (or at runtime through
 * `registerComponent`) and immediately become available to the simulator,
 * the component library and the property panel.
 */
const registry = new Map<string, ComponentDefinition<any>>();

export function registerComponent(def: ComponentDefinition<any>): void {
  if (registry.has(def.type)) throw new Error(`Component type "${def.type}" already registered`);
  registry.set(def.type, def);
}

export function getDefinition(type: string): ComponentDefinition<any> | undefined {
  return registry.get(type);
}

export function listDefinitions(): ComponentDefinition<any>[] {
  return [...registry.values()];
}

[
  junction, battery, powerSupply,
  knifeSwitch, spdt, dpdt, relay, rheostat, resistanceBox, fuse, circuitBreaker,
  resistor, lamp, led, buzzer, motor, heater, electromagnet, bell,
  resistanceWire, ammeter, voltmeter, ohmmeter, energyMeter, wattmeter, multimeter, oscilloscope,
].forEach(registerComponent);
