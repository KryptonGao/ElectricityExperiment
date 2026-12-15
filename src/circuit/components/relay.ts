import { defineComponent, R_IDEAL } from '../definition';

const COIL_OHMS = 70;
const PICKUP_VOLTS = 3.75;

export interface RelayState {
  energized: boolean;
}

export const relay = defineComponent<RelayState>({
  type: 'relay',
  name: '继电器',
  symbolName: '继电器',
  aliases: ['电磁继电器'],
  category: 'control',
  description: `额定 5 V、${COIL_OHMS} Ω 线圈，与触点电气隔离。线圈电压绝对值达到 ${PICKUP_VOLTS} V 时，COM 从 NC 切换到 NO；低于该值时复位。`,
  labelPrefix: 'K',
  size: { w: 160, h: 120 },
  terminals: [
    { id: 'coilA', label: 'A1', x: -80, y: -40 },
    { id: 'coilB', label: 'A2', x: -80, y: 40 },
    { id: 'nc', label: 'NC', x: 80, y: -40 },
    { id: 'com', label: 'COM', x: 80, y: 0 },
    { id: 'no', label: 'NO', x: 80, y: 40 },
  ],
  defaultParams: {},
  paramSchema: [],
  activateWhen(_comp, ctx) {
    return Math.abs(ctx.voltage('coilA', 'coilB')) >= PICKUP_VOLTS;
  },
  stamp(_comp, ctx) {
    ctx.resistor('coil', ctx.node('coilA'), ctx.node('coilB'), COIL_OHMS);
    const contact = ctx.activated ? 'no' : 'nc';
    ctx.resistor(contact, ctx.node('com'), ctx.node(contact), R_IDEAL, { ideal: true });
  },
  analyze(_comp, ctx) {
    const energized = ctx.hasElement('no');
    return {
      state: { energized },
      readings: [
        { key: 'Ucoil', label: '线圈电压', value: ctx.voltage('coilA', 'coilB'), unit: 'V' },
        { key: 'Icoil', label: '线圈电流', value: ctx.current('coil'), unit: 'A' },
        { key: 'contact', label: '接通触点', value: Number(energized), unit: '', displayValue: energized ? 'COM–NO' : 'COM–NC' },
      ],
      faults: [],
    };
  },
});
