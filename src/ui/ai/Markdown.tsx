import { Fragment, memo, type ReactNode } from 'react';

/**
 * Small, safe Markdown renderer for chat replies (no HTML injection: everything becomes React
 * elements). Supports headings, paragraphs, lists, blockquotes, fenced code, tables, rules and the
 * common inline marks. Unclosed fences render as code, so streaming text never jumps.
 */

type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'code'; lang: string; code: string }
  | { kind: 'list'; ordered: boolean; start: number; items: string[] }
  | { kind: 'quote'; text: string }
  | { kind: 'table'; head: string[]; rows: string[][] }
  | { kind: 'rule' };

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

const SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function isRow(line: string): boolean {
  return line.includes('|') && !!line.trim();
}

/** Index of the next non-blank line at or after `from`, or -1. */
function nextFilled(lines: string[], from: number): number {
  for (let i = from; i < lines.length; i++) if (lines[i].trim()) return i;
  return -1;
}

/** A table starts at `i` when that line is a row and the next non-blank line is a separator. */
function tableAt(lines: string[], i: number): { bodyStart: number } | null {
  if (!isRow(lines[i]) || SEPARATOR.test(lines[i])) return null;
  const separator = nextFilled(lines, i + 1);
  if (separator === -1 || separator - i > 2 || !SEPARATOR.test(lines[separator])) return null;
  return { bodyStart: separator + 1 };
}

export function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  const isBlank = (line: string | undefined) => line === undefined || !line.trim();
  let previous = -1;
  while (i < lines.length) {
    // Safety net: every branch below must consume a line. If one ever does not, show the line as
    // text and move on instead of looping (an endless loop here would crash the page).
    if (i === previous) {
      blocks.push({ kind: 'paragraph', text: lines[i++] });
      continue;
    }
    previous = i;
    const line = lines[i];
    if (isBlank(line)) {
      i++;
      continue;
    }
    const fence = line.match(/^\s*(```+|~~~+)\s*([\w+-]*)/);
    if (fence) {
      const close = fence[1];
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(close)) code.push(lines[i++]);
      i++;
      blocks.push({ kind: 'code', lang: fence[2], code: code.join('\n') });
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      blocks.push({ kind: 'heading', level: heading[1].length, text: heading[2].replace(/\s#+\s*$/, '') });
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push({ kind: 'rule' });
      i++;
      continue;
    }
    const table = tableAt(lines, i);
    if (table) {
      const head = splitRow(line);
      const rows: string[][] = [];
      i = table.bodyStart;
      // Rows may be separated by blank lines (some models emit them); a blank line ends the table
      // only when the next text is not another row.
      for (;;) {
        const next = nextFilled(lines, i);
        if (next === -1 || !isRow(lines[next]) || (next > i && !lines[next].trim().startsWith('|'))) break;
        rows.push(splitRow(lines[next]));
        i = next + 1;
      }
      blocks.push({ kind: 'table', head, rows });
      continue;
    }
    if (/^\s*>/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ''));
      blocks.push({ kind: 'quote', text: quote.join('\n') });
      continue;
    }
    const item = line.match(LIST_ITEM);
    if (item) {
      const ordered = /\d/.test(item[2]);
      const items: string[] = [];
      const start = ordered ? parseInt(item[2], 10) : 1;
      // Items are measured against the first item's indentation, so an indented list (common in
      // model reasoning) is still a list; deeper lines continue the previous item.
      const base = item[1].length;
      const sibling = (text: string | undefined) => {
        const match = text?.match(LIST_ITEM);
        return !!match && /\d/.test(match[2]) === ordered && match[1].length <= base + 1 ? match : null;
      };
      while (i < lines.length) {
        const current = sibling(lines[i]);
        if (current) {
          items.push(current[3]);
          i++;
        } else if (items.length && !isBlank(lines[i]) && lines[i].length - lines[i].trimStart().length > base) {
          items[items.length - 1] += `\n${lines[i++].trim()}`;
        } else if (items.length && isBlank(lines[i]) && sibling(lines[nextFilled(lines, i)])) {
          i = nextFilled(lines, i);
        } else break;
      }
      blocks.push({ kind: 'list', ordered, start, items });
      continue;
    }
    const paragraph: string[] = [];
    while (
      i < lines.length &&
      !isBlank(lines[i]) &&
      !/^(#{1,6}\s|\s*```|\s*~~~|\s*>)/.test(lines[i]) &&
      !(paragraph.length && (LIST_ITEM.test(lines[i]) || tableAt(lines, i)))
    ) {
      paragraph.push(lines[i++]);
    }
    if (!paragraph.length) paragraph.push(lines[i++]);
    blocks.push({ kind: 'paragraph', text: paragraph.join('\n') });
  }
  return blocks;
}

const INLINE = /(`+)([\s\S]*?[^`])\1(?!`)|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|\*([^*\s][^*]*?)\*|~~([\s\S]+?)~~|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>()（）]+[^\s<>()（）.,;:!?。，；：！？])/;

export function renderInline(text: string, keyPrefix = 'i'): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = text;
  let n = 0;
  while (rest) {
    const match = rest.match(INLINE);
    if (!match || match.index === undefined) {
      out.push(...withBreaks(rest, `${keyPrefix}${n}`));
      break;
    }
    if (match.index > 0) out.push(...withBreaks(rest.slice(0, match.index), `${keyPrefix}${n}t`));
    const key = `${keyPrefix}${n++}`;
    if (match[1]) out.push(<code key={key}>{match[2].trim()}</code>);
    else if (match[3] ?? match[4]) out.push(<strong key={key}>{renderInline(match[3] ?? match[4], `${key}s`)}</strong>);
    else if (match[5]) out.push(<em key={key}>{renderInline(match[5], `${key}e`)}</em>);
    else if (match[6]) out.push(<del key={key}>{renderInline(match[6], `${key}d`)}</del>);
    else if (match[7]) out.push(link(match[8], renderInline(match[7], `${key}l`), key));
    else if (match[9]) out.push(link(match[9], match[9], key));
    rest = rest.slice(match.index + match[0].length);
  }
  return out;
}

function link(href: string, children: ReactNode, key: string) {
  if (!/^https?:\/\//i.test(href)) return <Fragment key={key}>{children}</Fragment>;
  return (
    <a key={key} href={href} target="_blank" rel="noreferrer noopener">
      {children}
    </a>
  );
}

function withBreaks(text: string, key: string): ReactNode[] {
  const parts = text.split('\n');
  return parts.flatMap((part, index) => (index ? [<br key={`${key}b${index}`} />, part] : [part]));
}

function renderBlock(block: Block, key: number): ReactNode {
  switch (block.kind) {
    case 'heading': {
      const Tag = `h${Math.min(block.level + 2, 6)}` as 'h3';
      return <Tag key={key}>{renderInline(block.text)}</Tag>;
    }
    case 'paragraph':
      return <p key={key}>{renderInline(block.text)}</p>;
    case 'code':
      return (
        <div key={key} className="md-code">
          {block.lang && <div className="md-code-lang">{block.lang}</div>}
          <pre>
            <code>{block.code}</code>
          </pre>
        </div>
      );
    case 'list': {
      const items = block.items.map((item, index) => <li key={index}>{renderInline(item, `l${index}`)}</li>);
      return block.ordered ? (
        <ol key={key} start={block.start}>
          {items}
        </ol>
      ) : (
        <ul key={key}>{items}</ul>
      );
    }
    case 'quote':
      return (
        <blockquote key={key}>
          <MarkdownBlocks source={block.text} />
        </blockquote>
      );
    case 'table':
      return (
        <div key={key} className="md-table">
          <table>
            <thead>
              <tr>
                {block.head.map((cell, index) => (
                  <th key={index}>{renderInline(cell)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={r}>
                  {block.head.map((_, c) => (
                    <td key={c}>{renderInline(row[c] ?? '')}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case 'rule':
      return <hr key={key} />;
  }
}

function MarkdownBlocks({ source }: { source: string }) {
  return <>{parseBlocks(source).map(renderBlock)}</>;
}

export const Markdown = memo(function Markdown({ source, className = '' }: { source: string; className?: string }) {
  return (
    <div className={`ds-markdown ${className}`}>
      <MarkdownBlocks source={source} />
    </div>
  );
});
