import { defineComponent } from '../definition';

export const JUNCTION_TYPE = 'junction';
export const JUNCTION_TERMINAL = 'node';

export const junction = defineComponent({
  type: JUNCTION_TYPE,
  name: '接线节点',
  symbolName: '接线节点',
  aliases: ['节点', '接线点'],
  category: 'wiring',
  description: '多根导线共用同一个电气连接点，用于分出或汇合支路。',
  size: { w: 40, h: 40 },
  terminals: [{ id: JUNCTION_TERMINAL, label: '', x: 0, y: 0 }],
  labelPrefix: 'J',
  defaultParams: { automatic: false },
  paramSchema: [],
  stamp() {},
  analyze(_comp, ctx) {
    const count = ctx.wireCount(JUNCTION_TERMINAL);
    return {
      state: null,
      readings: [{ key: 'connections', label: '已连接导线', value: count, unit: '根', displayValue: `${count} 根` }],
      faults: [],
    };
  },
});
