import { CIRCUIT_TOOLS, executeCircuitTool, type CircuitWorkspace, type ToolOutcome } from './circuitTools';
import { ChatFailure, streamModel } from './client';
import { StepBuilder } from './stepBuilder';
import { echoKeyOf, type AgentStep, type AssistantMessage, type ChatMessage, type ModelProfile } from './types';

export const MAX_AGENT_STEPS = 24;

/** Stop reasons meaning the output hit the token limit (Chat Completions / Anthropic / Responses). */
const TRUNCATED = new Set(['length', 'max_tokens', 'max_output_tokens']);
const REFUSED = new Set(['content_filter', 'refusal', 'sensitive']);

function truncatedMessage(answered: boolean): string {
  return answered
    ? '回复达到了模型单次输出的上限，被截断了。点“继续”让助手接着完成。'
    : '模型思考内容太长，达到了单次输出的上限，没来得及回复或操作。点“继续”让助手接着完成，或关闭“深度思考”后重试。';
}

export interface AgentRun {
  profile: ModelProfile;
  thinking: boolean;
  /** Conversation before the assistant message that is being produced. */
  history: ChatMessage[];
  /** The assistant message being produced; its steps array is mutated. */
  message: AssistantMessage;
  workspace: CircuitWorkspace;
  system: () => string;
  signal: AbortSignal;
  /** Called after every change of `message` (stream deltas, tool status). */
  onUpdate: () => void;
  onToolResult?: (outcome: ToolOutcome) => void;
}

/**
 * The agent loop: stream a model response, execute the circuit tools it calls, feed the results back,
 * and repeat until the model answers without calling tools.
 */
export async function runAgent(run: AgentRun): Promise<void> {
  const { message, signal } = run;
  let emptyRetries = 0;
  for (let round = 0; round < MAX_AGENT_STEPS; round++) {
    const builder = new StepBuilder(echoKeyOf(run.profile));
    message.steps.push(builder.step);
    try {
      await streamModel(
        {
          profile: run.profile,
          system: run.system(),
          messages: [...run.history, message],
          tools: CIRCUIT_TOOLS,
          thinking: run.thinking,
        },
        signal,
        (event) => {
          builder.apply(event);
          run.onUpdate();
        },
      );
    } finally {
      builder.finish();
      for (const call of builder.toolCalls()) if (call.status === 'streaming') call.status = 'cancelled';
      run.onUpdate();
    }

    const calls = builder.toolCalls();
    const reason = builder.step.stopReason;
    if (!calls.length) {
      const answered = builder.step.blocks.some((block) => block.type === 'text' && block.text.trim());
      if (TRUNCATED.has(reason ?? '')) throw new ChatFailure({ kind: 'truncated', message: truncatedMessage(answered) });
      if (REFUSED.has(reason ?? '')) throw new ChatFailure({ kind: 'refused', message: `模型拒绝继续或内容被安全策略过滤（结束原因：${reason}）。` });
      if (answered) return;
      // Ended with nothing but thinking (or nothing at all): ask once more before giving up.
      if (emptyRetries++ < 1) continue;
      throw new ChatFailure({ kind: 'empty', message: `模型结束了这一轮，但没有给出回复或下一步操作（结束原因：${reason ?? '未知'}）。` });
    }
    if (TRUNCATED.has(reason ?? '')) {
      // Arguments were cut off: report instead of executing half a call.
      for (const call of calls) {
        call.status = 'error';
        call.result = JSON.stringify({ ok: false, error: '输出被截断，参数不完整。请分几次、每次少量调用。' });
        call.summary = '输出被截断';
      }
      run.onUpdate();
      continue;
    }
    for (const call of calls) {
      if (signal.aborted) break;
      call.status = 'running';
      run.onUpdate();
      // Let the "running" state paint before synchronous work.
      await new Promise((resolve) => setTimeout(resolve, 0));
      const outcome = executeCircuitTool(call.name, call.argsText, run.workspace);
      call.status = outcome.ok ? 'done' : 'error';
      call.result = JSON.stringify(outcome.result);
      call.summary = outcome.summary;
      if (outcome.changed) message.changedCircuit = true;
      run.onToolResult?.(outcome);
      run.onUpdate();
    }
    if (signal.aborted) {
      for (const call of calls) if (call.status === 'running' || call.status === 'streaming') call.status = 'cancelled';
      throw new DOMException('Aborted', 'AbortError');
    }
  }
  throw new ChatFailure({ kind: 'limit', message: `已连续调用工具 ${MAX_AGENT_STEPS} 轮，自动暂停。可以发送“继续”让助手接着完成。` });
}

/** Text of an assistant message for copying. */
export function messagePlainText(message: AssistantMessage): string {
  return message.steps
    .flatMap((step: AgentStep) => step.blocks.flatMap((block) => (block.type === 'text' ? [block.text.trim()] : [])))
    .filter(Boolean)
    .join('\n\n');
}
