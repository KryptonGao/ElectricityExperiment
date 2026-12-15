import { resolveEndpoint } from '../settings';
import { echoKeyOf, type ProviderAdapter, type ProviderRequest, type StreamEvent } from '../types';
import { errorMessageOf, historyItems, isRecord, str, stepText, ThinkTagSplitter, toolBlocks, toolResultText } from './shared';

/** OpenAI Chat Completions (and the many servers compatible with it). */

function buildMessages(request: ProviderRequest) {
  const key = echoKeyOf(request.profile);
  const messages: Record<string, unknown>[] = [{ role: 'system', content: request.system }];
  for (const item of historyItems(request.messages)) {
    if (item.kind === 'user') {
      messages.push({ role: 'user', content: item.text });
      continue;
    }
    const { step } = item;
    const calls = toolBlocks(step);
    const text = stepText(step);
    const message: Record<string, unknown> = { role: 'assistant', content: text || null };
    if (calls.length) {
      message.tool_calls = calls.map((call) => ({
        id: call.id,
        type: 'function',
        function: { name: call.name, arguments: call.argsText || '{}' },
      }));
    }
    // DeepSeek-style thinking: reasoning must be returned while the same turn's tool loop continues.
    if (item.current && step.reasoningContent && step.echoKey === key) message.reasoning_content = step.reasoningContent;
    messages.push(message);
    for (const call of calls) messages.push({ role: 'tool', tool_call_id: call.id, content: toolResultText(call) });
  }
  return messages;
}

function thinkingFields(request: ProviderRequest): Record<string, unknown> {
  const { profile, thinking } = request;
  switch (profile.chatThinkingStyle) {
    case 'reasoning_effort':
      return thinking && profile.reasoningEffort.trim() ? { reasoning_effort: profile.reasoningEffort.trim() } : {};
    case 'thinking_type':
      return { thinking: { type: thinking ? 'enabled' : 'disabled' } };
    case 'enable_thinking':
      return { enable_thinking: thinking };
    case 'none':
      return {};
  }
}

export const openaiChat: ProviderAdapter = {
  build(request) {
    const { profile } = request;
    const url = resolveEndpoint('openai-chat', profile.baseUrl);
    const body: Record<string, unknown> = {
      model: profile.model,
      messages: buildMessages(request),
      stream: true,
      stream_options: { include_usage: true },
      ...thinkingFields(request),
    };
    if (request.tools.length) {
      body.tools = request.tools.map((tool) => ({
        type: 'function',
        function: { name: tool.name, description: tool.description, parameters: tool.parameters },
      }));
    }
    // OpenAI's own API only accepts max_completion_tokens for reasoning models.
    if (request.maxTokens) body[/(^|\.)openai\.com$/.test(safeHost(url)) ? 'max_completion_tokens' : 'max_tokens'] = request.maxTokens;
    if (profile.temperature !== null) body.temperature = profile.temperature;
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'text/event-stream' };
    if (profile.apiKey) headers.Authorization = `Bearer ${profile.apiKey}`;
    return { url, headers, body };
  },

  createParser() {
    const known = new Set<string>();
    const think = new ThinkTagSplitter();
    let generated = 0;
    return (message) => {
      if (message.data.trim() === '[DONE]') return [];
      let data: unknown;
      try {
        data = JSON.parse(message.data);
      } catch {
        return [];
      }
      const events: StreamEvent[] = [];
      const error = isRecord(data) && data.error !== undefined ? errorMessageOf(data) : undefined;
      if (error) return [{ type: 'error', message: error }];
      const choice = isRecord(data) && Array.isArray(data.choices) ? data.choices[0] : undefined;
      if (!isRecord(choice)) return events;
      const delta = isRecord(choice.delta) ? choice.delta : isRecord(choice.message) ? choice.message : {};
      const reasoning = str(delta.reasoning_content) ?? str(delta.reasoning);
      if (reasoning) {
        events.push({ type: 'thinking', delta: reasoning });
        if (typeof delta.reasoning_content === 'string') events.push({ type: 'reasoning_content', delta: reasoning });
      }
      const content = str(delta.content);
      if (content) {
        const split = think.push(content);
        if (split.thinking) events.push({ type: 'thinking', delta: split.thinking });
        if (split.text) events.push({ type: 'text', delta: split.text });
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const raw of delta.tool_calls) {
          if (!isRecord(raw)) continue;
          const fn = isRecord(raw.function) ? raw.function : {};
          const key = typeof raw.index === 'number' ? `i${raw.index}` : str(raw.id) ?? `g${generated}`;
          if (!known.has(key)) {
            known.add(key);
            generated++;
            events.push({ type: 'tool_start', key, id: str(raw.id) || `call_${Date.now().toString(36)}_${generated}`, name: str(fn.name) ?? '' });
          }
          const args = str(fn.arguments);
          if (args) events.push({ type: 'tool_args', key, delta: args });
        }
      }
      const finish = str(choice.finish_reason);
      if (finish) events.push({ type: 'stop', reason: finish });
      return events;
    };
  },

  fromJson(body) {
    const error = errorMessageOf(body);
    if (isRecord(body) && body.error !== undefined && error) return [{ type: 'error', message: error }];
    const parse = openaiChat.createParser();
    const events = parse({ event: 'message', data: JSON.stringify(body) });
    return events.some((event) => event.type === 'stop') ? events : [...events, { type: 'stop', reason: 'stop' }];
  },

  isTerminal(message) {
    return message.data.trim() === '[DONE]';
  },
};

function safeHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}
