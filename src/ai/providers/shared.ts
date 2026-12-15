import type { AgentStep, ChatMessage, ToolBlock } from '../types';

export type HistoryItem =
  | { kind: 'user'; text: string }
  /** `current` marks steps of the turn that is still running (after the last user message). */
  | { kind: 'step'; step: AgentStep; current: boolean };

export function toolBlocks(step: AgentStep): ToolBlock[] {
  return step.blocks.filter((block): block is ToolBlock => block.type === 'tool');
}

export function stepText(step: AgentStep): string {
  return step.blocks
    .flatMap((block) => (block.type === 'text' && block.text.trim() ? [block.text] : []))
    .join('\n\n');
}

/** The JSON string returned to the model for a tool call, also for calls that never ran. */
export function toolResultText(block: ToolBlock): string {
  if (block.result !== undefined) return block.result;
  return JSON.stringify({ ok: false, error: block.status === 'cancelled' ? '用户已中止，此调用未执行。' : '此调用未执行。' });
}

export function parseArguments(text: string): Record<string, unknown> {
  if (!text.trim()) return {};
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function meaningful(step: AgentStep): boolean {
  return toolBlocks(step).length > 0 || stepText(step).length > 0;
}

/**
 * Flattens the conversation into user texts and assistant steps in request order. Empty steps (e.g. a
 * request that failed before any output) are dropped, and consecutive user messages are merged so
 * every protocol sees alternating roles.
 */
export function historyItems(messages: ChatMessage[]): HistoryItem[] {
  const lastUser = messages.map((message) => message.role).lastIndexOf('user');
  const items: HistoryItem[] = [];
  messages.forEach((message, index) => {
    if (message.role === 'user') {
      const previous = items[items.length - 1];
      if (previous?.kind === 'user') previous.text = `${previous.text}\n\n${message.text}`;
      else items.push({ kind: 'user', text: message.text });
      return;
    }
    for (const step of message.steps) if (meaningful(step)) items.push({ kind: 'step', step, current: index > lastUser });
  });
  return items;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function str(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/** Message of an error payload such as {error: {message}} or {message}. */
export function errorMessageOf(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined;
  const error = value.error;
  if (typeof error === 'string') return error;
  if (isRecord(error)) return str(error.message) ?? str(error.type);
  return str(value.message);
}

/**
 * Splits `<think>…</think>` reasoning that some OpenAI-compatible servers (local models) put inline in
 * the content stream. Works across chunk boundaries.
 */
export class ThinkTagSplitter {
  private mode: 'start' | 'think' | 'text' = 'start';
  private pending = '';

  push(chunk: string): { thinking: string; text: string } {
    let input = this.pending + chunk;
    this.pending = '';
    let thinking = '';
    let text = '';
    for (;;) {
      if (this.mode === 'start') {
        const trimmed = input.replace(/^\s+/, '');
        if (!trimmed) {
          this.pending = input;
          return { thinking, text };
        }
        if ('<think>'.startsWith(trimmed) && trimmed.length < 7) {
          this.pending = input;
          return { thinking, text };
        }
        if (trimmed.startsWith('<think>')) {
          this.mode = 'think';
          input = trimmed.slice(7);
          continue;
        }
        this.mode = 'text';
      }
      if (this.mode === 'text') return { thinking, text: text + input };
      const close = input.indexOf('</think>');
      if (close !== -1) {
        thinking += input.slice(0, close);
        input = input.slice(close + 8).replace(/^\s+/, '');
        this.mode = 'text';
        continue;
      }
      // keep a possible partial closing tag for the next chunk
      let keep = 0;
      for (let n = Math.min(7, input.length); n > 0; n--) {
        if ('</think>'.startsWith(input.slice(-n))) {
          keep = n;
          break;
        }
      }
      thinking += input.slice(0, input.length - keep);
      this.pending = input.slice(input.length - keep);
      return { thinking, text };
    }
  }
}
