import { JUNCTION_TYPE } from '../circuit/components/junction';
import type { ComponentDefinition } from '../circuit/definition';
import { listDefinitions } from '../circuit/registry';
import type { CircuitDoc } from '../circuit/types';

function paramSummary(def: ComponentDefinition): string {
  if (!def.paramSchema.length) return '';
  return def.paramSchema
    .map((schema) => {
      const fallback = JSON.stringify(def.defaultParams[schema.key]);
      if (schema.kind === 'number') return `${schema.key}(${schema.label} ${schema.min}~${schema.max}${schema.unit ? ` ${schema.unit}` : ''}，默认 ${fallback})`;
      if (schema.kind === 'boolean') return `${schema.key}(${schema.label} true=${schema.onLabel}/false=${schema.offLabel}，默认 ${fallback})`;
      return `${schema.key}(${schema.label}：${schema.options.map((o) => `${JSON.stringify(o.value)}=${o.label}`).join('/')}，默认 ${fallback})`;
    })
    .join('；');
}

function terminalSummary(def: ComponentDefinition): string {
  return def.terminals
    .map((t) => `${t.id}${t.label && t.label !== t.id ? `「${t.label}」` : ''}@(${t.x},${t.y})${t.polarity === 'positive' ? '+' : t.polarity === 'negative' ? '−' : ''}`)
    .join(' ');
}

export function componentCatalog(): string {
  return listDefinitions()
    .map((def) => {
      const params = paramSummary(def);
      return `- ${def.type}「${def.name}」${def.size.w}×${def.size.h}，接线柱 ${terminalSummary(def)}${params ? `；参数 ${params}` : ''}`;
    })
    .join('\n');
}

function benchSummary(doc: CircuitDoc, name: string): string {
  const parts = doc.components.filter((comp) => comp.type !== JUNCTION_TYPE).map((comp) => `${comp.label ?? comp.id}(${comp.type})`);
  if (!parts.length) return `实验「${name}」：实验台是空的。`;
  return `实验「${name}」：${parts.length} 个元件 ${parts.slice(0, 40).join('、')}${parts.length > 40 ? '…' : ''}，${doc.wires.length} 根导线。修改前请先调用 get_circuit 查看连接细节。`;
}

export function buildSystemPrompt(doc: CircuitDoc, experimentName: string): string {
  return `你是「电学实验室」里的 AI 电路助手，帮助初中学生和老师在虚拟实验台上搭建、检查和讲解直流电路。你可以通过工具直接读取和修改实验台。

## 工作方式
1. 理解需求；需要修改已有电路时先 get_circuit。
2. 规划布局后用 add_components 一次放好所有元件，再用 connect_terminals 一次连好所有导线。
3. 搭建或修改后调用 simulate_circuit 核对读数与故障；发现短路、量程过小、电表接反等问题要立即修正。
4. 最后用简洁的中文说明你做了什么、电路原理和关键读数。不要编造读数，以仿真结果为准。
用户只是提问或要求讲解时，不要修改电路。用户要求“重新搭建”或电路需要推倒重来时才用 clear_circuit。

## 坐标与布局
- 世界坐标：x 向右、y 向下，单位像素，网格 20。元件坐标是中心点，会自动对齐网格。
- 接线柱坐标 = 元件中心 + 下表中的相对坐标（rotation 为顺时针 90° 时 (x,y)→(−y,x)）。
- 元件之间至少留 80 的间距，避免重叠；典型布局：电源在左侧，开关、用电器沿上方一行从左到右排开，电流表放在下方回路，电压表放在被测元件的上方或下方旁边。
- 导线会从接线柱向外引出后横平竖直自动走线；需要绕开元件时给 via 折点。

## 物理规则
- 电流表必须串联，电流从“+”量程接线柱流入、从“−”(neg)流出；电压表必须并联在被测元件两端，同样正进负出。不要把电流表直接接在电源两极。
- 根据估算电流/电压选择量程接线柱（如电流表 0.6 或 3，电压表 3 或 15）。
- 连接电路时开关通常先断开（closed=false），检查无误后再闭合进行测量；用户要求看读数时再闭合。
- 滑动变阻器接“一上一下”两个接线柱，闭合开关前滑片置于阻值最大处。
- 并联支路：同一个接线柱可以接多根导线；也可以添加 junction（接线节点）作为分支点。

## 器材（type「名称」宽×高，接线柱 id「标注」@相对坐标）
${componentCatalog().split('\n').filter((line) => !line.startsWith(`- ${JUNCTION_TYPE}「`)).join('\n')}
- ${JUNCTION_TYPE}「接线节点」40×40，接线柱 node@(0,0)：多根导线的公共连接点。

## 当前实验台
${benchSummary(doc, experimentName)}`;
}
