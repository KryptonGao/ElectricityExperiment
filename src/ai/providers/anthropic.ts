import { resolveEndpoint } from '../settings';
import { echoKeyOf, type ProviderAdapter, type ProviderRequest, type StreamEvent } from '../types';
import { errorMessageOf, historyItems, isRecord, parseArguments, str, toolBlocks, toolResultText } from './shared';

/** Anthropic Messages API, called directly from the browser. */

type Content = Record<string, unknown>;
interface Message {
  role: 'user' | 'assistant';
  content: Content[];
}

function buildMessages(request: ProviderRequest): Message[] {
  const key = echoKeyOf(request.profile);
  const messages: Message[] = [];
  const push = (role: Message['role'], content: Content[]) => {
    if (!content.length) return;
    const previous = messages[messages.length - 1];
    if (previous?.role === role) previous.content.push(...content);
    else messages.push({ role, content });
  };
  for (const item of historyItems(request.messages)) {
    if (item.kind === 'user') {
      push('user', [{ type: 'text', text: item.text }]);
      continue;
    }
    const { step } = item;
    const content: Content[] = [];
    for (const block of step.blocks) {
      if (block.type === 'thinking') {
        if (step.echoKey !== key) continue;
        if (block.redacted) content.push({ type: 'redacted_thinking', data: block.redacted });
        else if (block.signature) content.push({ type: 'thinking', thinking: block.text, signature: block.signature });
      } else if (block.type === 'text') {
        if (block.text.trim()) content.push({ type: 'text', text: block.text });
      } else {
        content.push({ type: 'tool_use', id: block.id, name: block.name, input: parseArguments(block.argsText) });
      }
    }
    // Thinking alone is not a valid assistant turn.
    if (!content.some((part) => part.type === 'text' || part.type === 'tool_use')) continue;
    push('assistant', content);
    const calls = toolBlocks(step);
    if (calls.length) {
      push(
        'user',
        calls.map((call) => ({
          type: 'tool_result',
          tool_use_id: call.id,
          content: toolResultText(call),
          ...(call.status === 'error' ? { is_error: true } : {}),
        })),
      );
    }
  }
  return messages;
}

/**
 * Anthropic requires max_tokens. We ask for 64000 (the largest output of current Claude models) and,
 * when a model rejects it ("max_tokens: 64000 > 32000, which is the maximum allowed…"), remember that
 * model's real maximum for the rest of the session.
 */
const ANTHROPIC_MAX_TOKENS = 64000;
const learnedLimits = new Map<string, number>();

export function anthropicMaxTokens(model: string): number {
  return learnedLimits.get(model) ?? ANTHROPIC_MAX_TOKENS;
}

/** Records the limit named in a max_tokens error; true when the request is worth retrying. */
export function learnAnthropicLimit(model: string, message: string | undefined): boolean {
  const match = message?.match(/max_tokens:\s*(\d+)\s*>\s*(\d+)/);
  if (!match) return false;
  const limit = Number(match[2]);
  if (!(limit > 0) || limit >= anthropicMaxTokens(model)) return false;
  learnedLimits.set(model, limit);
  return true;
}

export const anthropic: ProviderAdapter = {
  build(request) {
    const { profile, thinking } = request;
    const maxTokens = request.maxTokens ?? anthropicMaxTokens(profile.model);
    const body: Record<string, unknown> = {
      model: profile.model,
      max_tokens: maxTokens,
      system: request.system,
      messages: buildMessages(request),
      stream: true,
    };
    if (request.tools.length) {
      body.tools = request.tools.map((tool) => ({ name: tool.name, description: tool.description, input_schema: tool.parameters }));
    }
    if (thinking) {
      body.thinking =
        profile.anthropicThinking === 'adaptive'
          ? { type: 'adaptive' }
          : { type: 'enabled', budget_tokens: Math.max(1024, Math.min(profile.thinkingBudget, maxTokens - 1)) };
    } else if (profile.temperature !== null) {
      body.temperature = profile.temperature;
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    };
    if (profile.apiKey) headers['x-api-key'] = profile.apiKey;
    return { url: resolveEndpoint('anthropic', profile.baseUrl), headers, body };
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
      const key = typeof data.index === 'number' ? `b${data.index}` : 'b0';
      switch (type) {
        case 'content_block_start': {
          const block = data.content_block;
          if (!isRecord(block)) return [];
          if (block.type === 'tool_use') {
            const events: StreamEvent[] = [{ type: 'tool_start', key, id: str(block.id) ?? key, name: str(block.name) ?? '' }];
            if (isRecord(block.input) && Object.keys(block.input).length) events.push({ type: 'tool_args_final', key, args: JSON.stringify(block.input) });
            return events;
          }
          if (block.type === 'redacted_thinking') return [{ type: 'block_end' }, { type: 'thinking_redacted', data: str(block.data) ?? '' }];
          if (block.type === 'thinking') {
            const events: StreamEvent[] = [{ type: 'block_end' }];
            if (str(block.thinking)) events.push({ type: 'thinking', delta: block.thinking as string });
            return events;
          }
          if (block.type === 'text') {
            const events: StreamEvent[] = [{ type: 'block_end' }];
            if (str(block.text)) events.push({ type: 'text', delta: block.text as string });
            return events;
          }
          return [];
        }
        case 'content_block_delta': {
          const delta = data.delta;
          if (!isRecord(delta)) return [];
          if (delta.type === 'text_delta' && str(delta.text)) return [{ type: 'text', delta: delta.text as string }];
          if (delta.type === 'thinking_delta' && str(delta.thinking)) return [{ type: 'thinking', delta: delta.thinking as string }];
          if (delta.type === 'signature_delta' && str(delta.signature)) return [{ type: 'thinking_signature', signature: delta.signature as string }];
          if (delta.type === 'input_json_delta' && str(delta.partial_json)) return [{ type: 'tool_args', key, delta: delta.partial_json as string }];
          return [];
        }
        case 'content_block_stop':
          return [{ type: 'block_end' }];
        case 'message_delta': {
          const reason = isRecord(data.delta) ? str(data.delta.stop_reason) : undefined;
          return reason ? [{ type: 'stop', reason }] : [];
        }
        case 'error':
          return [{ type: 'error', message: errorMessageOf(data) ?? '模型请求失败' }];
        default:
          return [];
      }
    };
  },

  fromJson(body) {
    if (isRecord(body) && body.type === 'error') return [{ type: 'error', message: errorMessageOf(body) ?? '模型请求失败' }];
    const content = isRecord(body) && Array.isArray(body.content) ? body.content : [];
    const events: StreamEvent[] = [];
    content.forEach((block, index) => {
      if (!isRecord(block)) return;
      events.push({ type: 'block_end' });
      if (block.type === 'text' && str(block.text)) events.push({ type: 'text', delta: block.text as string });
      else if (block.type === 'thinking') {
        events.push({ type: 'thinking', delta: str(block.thinking) ?? '' });
        if (str(block.signature)) events.push({ type: 'thinking_signature', signature: block.signature as string });
      } else if (block.type === 'redacted_thinking') events.push({ type: 'thinking_redacted', data: str(block.data) ?? '' });
      else if (block.type === 'tool_use') {
        events.push({ type: 'tool_start', key: `b${index}`, id: str(block.id) ?? `b${index}`, name: str(block.name) ?? '' });
        events.push({ type: 'tool_args_final', key: `b${index}`, args: JSON.stringify(isRecord(block.input) ? block.input : {}) });
      }
    });
    events.push({ type: 'stop', reason: (isRecord(body) && str(body.stop_reason)) || 'end_turn' });
    return events;
  },

  isTerminal(message) {
    return message.event === 'message_stop' || /"type"\s*:\s*"message_stop"/.test(message.data);
  },
};
