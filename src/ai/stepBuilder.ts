import type { AgentStep, StepBlock, StreamEvent, TextBlock, ThinkingBlock, ToolBlock } from './types';

/**
 * Folds normalized stream events into one agent step. The step is mutated in place; the chat store
 * publishes copies of it on animation frames.
 */
export class StepBuilder {
  readonly step: AgentStep;
  private open: TextBlock | ThinkingBlock | null = null;
  private tools = new Map<string, ToolBlock>();

  constructor(echoKey: string, private now: () => number = Date.now) {
    this.step = { blocks: [], echoKey };
  }

  apply(event: StreamEvent): void {
    const { blocks } = this.step;
    switch (event.type) {
      case 'text': {
        if (this.open?.type !== 'text') {
          this.closeOpen();
          this.open = { type: 'text', text: '' };
          blocks.push(this.open);
        }
        this.open.text += event.delta;
        break;
      }
      case 'thinking': {
        if (this.open?.type !== 'thinking') {
          this.closeOpen();
          this.open = { type: 'thinking', text: '', startedAt: this.now() };
          blocks.push(this.open);
        }
        this.open.text += event.delta;
        break;
      }
      case 'thinking_signature': {
        const thinking = this.lastThinking();
        if (thinking) thinking.signature = (thinking.signature ?? '') + event.signature;
        break;
      }
      case 'thinking_redacted': {
        this.closeOpen();
        const now = this.now();
        blocks.push({ type: 'thinking', text: '', redacted: event.data, startedAt: now, endedAt: now });
        break;
      }
      case 'block_end':
        this.closeOpen();
        break;
      case 'tool_start': {
        this.closeOpen();
        const block: ToolBlock = { type: 'tool', id: event.id, name: event.name, argsText: '', status: 'streaming' };
        this.tools.set(event.key, block);
        blocks.push(block);
        break;
      }
      case 'tool_args': {
        const block = this.tools.get(event.key);
        if (block) block.argsText += event.delta;
        break;
      }
      case 'tool_args_final': {
        const block = this.tools.get(event.key);
        if (block) block.argsText = event.args;
        break;
      }
      case 'reasoning_item':
        (this.step.reasoningItems ??= []).push(event.item);
        break;
      case 'reasoning_content':
        this.step.reasoningContent = (this.step.reasoningContent ?? '') + event.delta;
        break;
      case 'stop':
        this.step.stopReason = event.reason;
        break;
      case 'error':
        break;
    }
  }

  /** Closes open blocks and drops empty ones; call when the response ended (or was cut off). */
  finish(): AgentStep {
    this.closeOpen();
    this.step.blocks = this.step.blocks.filter((block) => block.type !== 'text' || block.text.length > 0);
    return this.step;
  }

  toolCalls(): ToolBlock[] {
    return this.step.blocks.filter((block): block is ToolBlock => block.type === 'tool');
  }

  private lastThinking(): ThinkingBlock | undefined {
    for (let i = this.step.blocks.length - 1; i >= 0; i--) {
      const block: StepBlock = this.step.blocks[i];
      if (block.type === 'thinking') return block;
    }
    return undefined;
  }

  private closeOpen() {
    if (this.open?.type === 'thinking' && this.open.endedAt === undefined) this.open.endedAt = this.now();
    this.open = null;
  }
}

/** Deep enough copy of a step for React: blocks are replaced, nested provider data is shared. */
export function snapshotStep(step: AgentStep): AgentStep {
  return { ...step, blocks: step.blocks.map((block) => ({ ...block })) };
}
