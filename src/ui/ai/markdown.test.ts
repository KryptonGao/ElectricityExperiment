import { describe, expect, it } from 'vitest';
import { parseBlocks, renderInline } from './Markdown';

const TABLE = ['| 元件 | 电压 | 电流 |', '|---|---|---|', '| 电池组 E1 | 3 V | 0.18 A |', '| 电流表 A1 | — | 0.18 A |'];

describe('markdown tables', () => {
  it('parses a table that directly follows a paragraph line', () => {
    expect(parseBlocks(['仿真读数（开关已闭合）：', ...TABLE, '', '以上。'].join('\n'))).toEqual([
      { kind: 'paragraph', text: '仿真读数（开关已闭合）：' },
      { kind: 'table', head: ['元件', '电压', '电流'], rows: [['电池组 E1', '3 V', '0.18 A'], ['电流表 A1', '—', '0.18 A']] },
      { kind: 'paragraph', text: '以上。' },
    ]);
  });

  it('tolerates blank lines between rows', () => {
    const blocks = parseBlocks(TABLE.join('\n\n'));
    expect(blocks).toEqual([{ kind: 'table', head: ['元件', '电压', '电流'], rows: [['电池组 E1', '3 V', '0.18 A'], ['电流表 A1', '—', '0.18 A']] }]);
  });

  it('ends the table at a blank line followed by ordinary text', () => {
    const blocks = parseBlocks([...TABLE, '', '电流 | 处处相等'].join('\n'));
    expect(blocks.map((block) => block.kind)).toEqual(['table', 'paragraph']);
  });

  it('keeps a lone row without separator as text while streaming', () => {
    expect(parseBlocks('| 元件 | 电压 |')).toEqual([{ kind: 'paragraph', text: '| 元件 | 电压 |' }]);
  });
});

describe('markdown lists', () => {
  it('parses indented lists (used to loop forever and crash the page)', () => {
    expect(parseBlocks('  - J3 → U1.neg\n  - J3 → R2.a')).toEqual([{ kind: 'list', ordered: false, start: 1, items: ['J3 → U1.neg', 'J3 → R2.a'] }]);
    expect(parseBlocks('思路：\n\n   1. 放置电源\n   2. 接线')).toEqual([
      { kind: 'paragraph', text: '思路：' },
      { kind: 'list', ordered: true, start: 1, items: ['放置电源', '接线'] },
    ]);
  });

  it('nests deeper lines into the previous item and joins items across blank lines', () => {
    expect(parseBlocks('- a\n    - a1\n\n- b\n\nend')).toEqual([
      { kind: 'list', ordered: false, start: 1, items: ['a\n- a1', 'b'] },
      { kind: 'paragraph', text: 'end' },
    ]);
  });

  it('always terminates and consumes every line on arbitrary input', () => {
    const pieces = ['', ' ', '  - x', '    1. y', '- z', '1) w', '> q', '  > q', '| a | b |', '|---|---|', '```', '~~~js', '# h', '***', 'text', '  |c|', '   ', '\t- t', '* * *'];
    let seed = 7;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (let round = 0; round < 3000; round++) {
      const lines = Array.from({ length: 1 + Math.floor(random() * 12) }, () => pieces[Math.floor(random() * pieces.length)]);
      const blocks = parseBlocks(lines.join('\n'));
      expect(blocks.length).toBeLessThanOrEqual(lines.length);
    }
  });
});

describe('inline marks', () => {
  it('always terminates on unbalanced marks', () => {
    const pieces = ['`', '``', '*', '**', '__', '~~', '[', '](', ')', 'https://a.test/x', 'a', ' ', '\n', '中文'];
    let seed = 11;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    for (let round = 0; round < 3000; round++) {
      const text = Array.from({ length: 1 + Math.floor(random() * 20) }, () => pieces[Math.floor(random() * pieces.length)]).join('');
      expect(renderInline(text).length).toBeLessThanOrEqual(text.length * 2 + 1);
    }
  });
});
