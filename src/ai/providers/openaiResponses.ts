import { resolveEndpoint } from '../settings';
import { echoKeyOf, type ProviderAdapter, type ProviderRequest, type StreamEvent } from '../types';
import { errorMessageOf, historyItems, isRecord, str, stepText, toolBlocks, toolResultText } from './shared';

/** OpenAI Responses API (stateless: store=false, reasoning items are passed back encrypted). */

function buildInput(request: ProviderRequest) {
  const key = echoKeyOf(request.profile);
  const input: Record<string, unknown>[] = [];
  for (const item of historyItems(request.messages)) {
    if (item.kind === 'user') {
      input.push({ role: 'user', content: item.text });
      continue;
    }
    const { step } = item;
    if (step.echoKey === key) {
      for (const reasoning of step.reasoningItems ?? []) {
        if (isRecord(reasoning) && typeof reasoning.encrypted_content === 'string') {
          input.push({
            type: 'reasoning',
            ...(typeof reasoning.id === 'string' ? { id: reasoning.id } : {}),
            summary: Array.isArray(reasoning.summary) ? reasoning.summary : [],
            encrypted_content: reasoning.encrypted_content,
          });
        }
      }
    }
    const text = stepText(step);
    if (text) input.push({ role: 'assistant', content: text });
    const calls = toolBlocks(step);
    for (const call of calls) input.push({ type: 'function_call', call_id: call.id, name: call.name, arguments: call.argsText || '{}' });
    for (const call of calls) input.push({ type: 'function_call_output', call_id: call.id, output: toolResultText(call) });
  }
  return input;
}

function outputItemEvents(item: Record<string, unknown>, key: string): StreamEvent[] {
  if (item.type === 'function_call') {
    const events: StreamEvent[] = [{ type: 'tool_start', key, id: str(item.call_id) ?? str(item.id) ?? key, name: str(item.name) ?? '' }];
    const args = str(item.arguments);
    if (args) events.push({ type: 'tool_args_final', key, args });
    return events;
  }
  if (item.type === 'reasoning') {
    const events: StreamEvent[] = [];
    const parts = [...(Array.isArray(item.summary) ? item.summary : []), ...(Array.isArray(item.content) ? item.content : [])];
    const text = parts.flatMap((part) => (isRecord(part) && typeof part.text === 'string' ? [part.text] : [])).join('\n\n');
    if (text) events.push({ type: 'thinking', delta: text });
    events.push({ type: 'reasoning_item', item }, { type: 'block_end' });
    return events;
  }
  if (item.type === 'message' && Array.isArray(item.content)) {
    const text = item.content.flatMap((part) => (isRecord(part) && part.type === 'output_text' && typeof part.text === 'string' ? [part.text] : [])).join('');
    return text ? [{ type: 'text', delta: text }] : [];
  }
  return [];
}

function stopReason(response: unknown): string {
  if (!isRecord(response)) return 'completed';
  const reason = isRecord(response.incomplete_details) ? str(response.incomplete_details.reason) : undefined;
  if (reason) return reason;
  const calls = Array.isArray(response.output) && response.output.some((item) => isRecord(item) && item.type === 'function_call');
  return calls ? 'tool_use' : str(response.status) ?? 'completed';
}

export const openaiResponses: ProviderAdapter = {
  build(request) {
    const { profile, thinking } = request;
    const body: Record<string, unknown> = {
      model: profile.model,
      instructions: request.system,
      input: buildInput(request),
      stream: true,
      store: false,
    };
    if (request.tools.length) {
      body.tools = request.tools.map((tool) => ({ type: 'function', name: tool.name, description: tool.description, parameters: tool.parameters, strict: false }));
    }
    if (thinking) {
      const effort = profile.reasoningEffort.trim();
      body.reasoning = { ...(effort ? { effort } : {}), summary: 'auto' };
      body.include = ['reasoning.encrypted_content'];
    }
    if (request.maxTokens) body.max_output_tokens = request.maxTokens;
    if (profile.temperature !== null) body.temperature = profile.temperature;
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'text/event-stream' };
    if (profile.apiKey) headers.Authorization = `Bearer ${profile.apiKey}`;
    return { url: resolveEndpoint('openai-responses', profile.baseUrl), headers, body };
  },

  createParser() {
    return (message) => {
      let data: unknown;
      try {
        data = JSON.parse(message.data);
      } catch {
        return [];
      }
      if (!isRecord(data)) return [];
      const type = str(data.type) ?? message.event;
      const key = typeof data.output_index === 'number' ? `o${data.output_index}` : str(data.item_id) ?? 'o0';
      switch (type) {
        case 'response.output_text.delta':
          return str(data.delta) ? [{ type: 'text', delta: data.delta as string }] : [];
        case 'response.reasoning_summary_text.delta':
        case 'response.reasoning_text.delta':
          return str(data.delta) ? [{ type: 'thinking', delta: data.delta as string }] : [];
        case 'response.reasoning_summary_part.added':
          return typeof data.summary_index === 'number' && data.summary_index > 0 ? [{ type: 'thinking', delta: '\n\n' }] : [];
        case 'response.output_item.added': {
          const item = data.item;
          if (!isRecord(item) || item.type !== 'function_call') return [];
          return outputItemEvents({ ...item, arguments: '' }, key);
        }
        case 'response.function_call_arguments.delta':
          return str(data.delta) ? [{ type: 'tool_args', key, delta: data.delta as string }] : [];
        case 'response.function_call_arguments.done':
          return typeof data.arguments === 'string' ? [{ type: 'tool_args_final', key, args: data.arguments }] : [];
        case 'response.output_item.done': {
          const item = data.item;
          if (!isRecord(item)) return [];
          if (item.type === 'reasoning') return [{ type: 'reasoning_item', item }, { type: 'block_end' }];
          if (item.type === 'function_call' && typeof item.arguments === 'string') return [{ type: 'tool_args_final', key, args: item.arguments }];
          if (item.type === 'message') return [{ type: 'block_end' }];
          return [];
        }
        case 'response.completed':
        case 'response.incomplete':
          return [{ type: 'stop', reason: stopReason(data.response) }];
        case 'response.failed':
          return [{ type: 'error', message: errorMessageOf(data.response) ?? '模型请求失败' }];
        case 'error':
          return [{ type: 'error', message: errorMessageOf(data) ?? str(data.message) ?? '模型请求失败' }];
        default:
          return [];
      }
    };
  },

  fromJson(body) {
    if (isRecord(body) && body.error && !Array.isArray(body.output)) return [{ type: 'error', message: errorMessageOf(body) ?? '模型请求失败' }];
    const output = isRecord(body) && Array.isArray(body.output) ? body.output : [];
    const events = output.flatMap((item, index) => (isRecord(item) ? outputItemEvents(item, `o${index}`) : []));
    return [...events, { type: 'stop', reason: stopReason(body) }];
  },

  isTerminal(message) {
    return /^response\.(completed|failed|incomplete)$/.test(message.event) || /"type"\s*:\s*"response\.(completed|failed|incomplete)"/.test(message.data);
  },
};
