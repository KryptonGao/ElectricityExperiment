import { describe, expect, it } from 'vitest';
import { anthropic } from './providers/anthropic';
import { openaiChat } from './providers/openaiChat';
import { openaiResponses } from './providers/openaiResponses';
import { ThinkTagSplitter } from './providers/shared';
import { PRESETS, profileFromPreset, profileProblems, resolveEndpoint } from './settings';
import { SseDecoder } from './sse';
import { StepBuilder } from './stepBuilder';
import { echoKeyOf, type AssistantMessage, type ChatMessage, type ModelProfile, type ProviderAdapter, type SseMessage } from './types';

function profile(presetId: string, patch: Partial<ModelProfile> = {}): ModelProfile {
  return { ...profileFromPreset(PRESETS.find((p) => p.id === presetId)!), apiKey: 'sk-test', ...patch };
}

function sse(data: unknown, event = 'message'): SseMessage {
  return { event, data: typeof data === 'string' ? data : JSON.stringify(data) };
}

function run(adapter: ProviderAdapter, messages: SseMessage[], key = 'k') {
  const parse = adapter.createParser();
  const builder = new StepBuilder(key, () => 1000);
  for (const message of messages) for (const event of parse(message)) builder.apply(event);
  return builder.finish();
}

describe('SSE decoder', () => {
  it('handles CRLF, split chunks, comments and multi-line data', () => {
    const decoder = new SseDecoder();
    const out = [
      ...decoder.push(': keep-alive\r\nevent: delta\r\ndata: {"a"'),
      ...decoder.push(':1}\r'),
      ...decoder.push('\n\r\ndata: line1\ndata: line2\n\n'),
      ...decoder.push('data: tail'),
      ...decoder.end(),
    ];
    expect(out).toEqual([
      { event: 'delta', data: '{"a":1}' },
      { event: 'message', data: 'line1\nline2' },
      { event: 'message', data: 'tail' },
    ]);
  });
});

describe('endpoint resolution', () => {
  it('appends the protocol path or keeps a full endpoint', () => {
    expect(resolveEndpoint('openai-chat', 'https://api.openai.com/v1/')).toBe('https://api.openai.com/v1/chat/completions');
    expect(resolveEndpoint('openai-responses', 'https://api.openai.com/v1')).toBe('https://api.openai.com/v1/responses');
    expect(resolveEndpoint('openai-chat', 'https://x.test/v1/chat/completions')).toBe('https://x.test/v1/chat/completions');
    expect(resolveEndpoint('anthropic', 'https://api.anthropic.com')).toBe('https://api.anthropic.com/v1/messages');
    expect(resolveEndpoint('anthropic', 'https://proxy.test/v1')).toBe('https://proxy.test/v1/messages');
  });

  it('reports incomplete profiles', () => {
    expect(profileProblems(profile('custom'))).toEqual(['未填写 API 请求地址', '未填写模型名称']);
    expect(profileProblems(profile('openai-chat', { extraHeaders: '[1]' }))).toEqual(['额外请求头必须是 JSON 对象']);
    expect(profileProblems(profile('anthropic'))).toEqual([]);
  });
});

describe('<think> tag splitting', () => {
  it('separates inline reasoning across chunk boundaries', () => {
    const splitter = new ThinkTagSplitter();
    const parts = ['<thi', 'nk>plan ', 'it</th', 'ink>\n\nAnswer', ' done'].map((chunk) => splitter.push(chunk));
    expect(parts.map((p) => p.thinking).join('')).toBe('plan it');
    expect(parts.map((p) => p.text).join('')).toBe('Answer done');
  });

  it('passes ordinary content through', () => {
    const splitter = new ThinkTagSplitter();
    expect(splitter.push('Hello')).toEqual({ thinking: '', text: 'Hello' });
  });
});

/** A finished conversation: user → assistant (tool call + answer) → user. */
function conversation(key: string): ChatMessage[] {
  const assistant: AssistantMessage = {
    id: 'a1',
    role: 'assistant',
    status: 'done',
    createdAt: 0,
    modelLabel: 'm',
    steps: [
      {
        echoKey: key,
        reasoningContent: 'old reasoning',
        reasoningItems: [{ type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'enc' }],
        blocks: [
          { type: 'thinking', text: 'think', signature: 'sig', startedAt: 0, endedAt: 1 },
          { type: 'text', text: '好的' },
          { type: 'tool', id: 'call_1', name: 'get_circuit', argsText: '{}', status: 'done', result: '{"components":[]}' },
        ],
      },
      { echoKey: key, blocks: [{ type: 'text', text: '实验台是空的。' }] },
      { echoKey: key, blocks: [] },
    ],
  };
  return [{ id: 'u1', role: 'user', text: '看看电路', createdAt: 0 }, assistant, { id: 'u2', role: 'user', text: '搭一个', createdAt: 0 }];
}

describe('OpenAI Chat Completions', () => {
  it('streams reasoning, text and accumulates tool call arguments', () => {
    const step = run(openaiChat, [
      sse({ choices: [{ delta: { reasoning_content: '先想' } }] }),
      sse({ choices: [{ delta: { reasoning_content: '一想' } }] }),
      sse({ choices: [{ delta: { content: '我来' } }] }),
      sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_a', type: 'function', function: { name: 'add_components', arguments: '{"compo' } }] } }] }),
      sse({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'nents":[]}' } }] } }] }),
      sse({ choices: [{ delta: { tool_calls: [{ index: 1, id: 'call_b', function: { name: 'simulate_circuit', arguments: '' } }] } }] }),
      sse({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }),
      sse({ choices: [], usage: { total_tokens: 10 } }),
      sse('[DONE]'),
    ]);
    expect(step.blocks).toEqual([
      { type: 'thinking', text: '先想一想', startedAt: 1000, endedAt: 1000 },
      { type: 'text', text: '我来' },
      { type: 'tool', id: 'call_a', name: 'add_components', argsText: '{"components":[]}', status: 'streaming' },
      { type: 'tool', id: 'call_b', name: 'simulate_circuit', argsText: '', status: 'streaming' },
    ]);
    expect(step.reasoningContent).toBe('先想一想');
    expect(step.stopReason).toBe('tool_calls');
    expect(openaiChat.isTerminal(sse('[DONE]'))).toBe(true);
  });

  it('builds tool messages and echoes reasoning_content only inside the running turn', () => {
    const p = profile('deepseek');
    const messages = conversation(echoKeyOf(p));
    const running: AssistantMessage = {
      id: 'a2',
      role: 'assistant',
      status: 'streaming',
      createdAt: 0,
      modelLabel: 'm',
      steps: [{ echoKey: echoKeyOf(p), reasoningContent: 'now', blocks: [{ type: 'tool', id: 'call_2', name: 'clear_circuit', argsText: '', status: 'done', result: '{}' }] }],
    };
    const http = openaiChat.build({ profile: p, system: 'SYS', messages: [...messages, running], tools: [{ name: 't', description: 'd', parameters: { type: 'object' } }], thinking: true });
    expect(http.url).toBe('https://api.deepseek.com/chat/completions');
    expect(http.headers.Authorization).toBe('Bearer sk-test');
    const body = http.body as Record<string, any>;
    expect(body.thinking).toEqual({ type: 'enabled' });
    expect(body.max_tokens).toBeUndefined();
    expect(body.max_completion_tokens).toBeUndefined();
    expect(body.tools[0]).toEqual({ type: 'function', function: { name: 't', description: 'd', parameters: { type: 'object' } } });
    expect(body.messages).toEqual([
      { role: 'system', content: 'SYS' },
      { role: 'user', content: '看看电路' },
      { role: 'assistant', content: '好的', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'get_circuit', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'call_1', content: '{"components":[]}' },
      { role: 'assistant', content: '实验台是空的。' },
      { role: 'user', content: '搭一个' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'call_2', type: 'function', function: { name: 'clear_circuit', arguments: '{}' } }], reasoning_content: 'now' },
      { role: 'tool', tool_call_id: 'call_2', content: '{}' },
    ]);
  });

  it('uses max_completion_tokens (only when a request sets a limit) and reasoning_effort for api.openai.com', () => {
    const body = openaiChat.build({ profile: profile('openai-chat'), system: 's', messages: [], tools: [], thinking: true, maxTokens: 4096 }).body as Record<string, unknown>;
    expect(body.max_completion_tokens).toBe(4096);
    expect(body.max_tokens).toBeUndefined();
    expect(body.reasoning_effort).toBe('medium');
    expect(body.tools).toBeUndefined();
  });

  it('converts a non-streamed JSON reply', () => {
    const events = openaiChat.fromJson({
      choices: [{ message: { content: 'hi', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_circuit', arguments: '{}' } }] }, finish_reason: 'tool_calls' }],
    });
    expect(events.map((e) => e.type)).toEqual(['text', 'tool_start', 'tool_args', 'stop']);
  });
});

describe('OpenAI Responses', () => {
  it('streams reasoning summaries, text and function calls', () => {
    const item = { type: 'reasoning', id: 'rs_9', summary: [{ type: 'summary_text', text: 'S' }], encrypted_content: 'ENC' };
    const step = run(openaiResponses, [
      sse({ type: 'response.created', response: {} }, 'response.created'),
      sse({ type: 'response.output_item.added', output_index: 0, item: { type: 'reasoning', id: 'rs_9' } }),
      sse({ type: 'response.reasoning_summary_text.delta', output_index: 0, summary_index: 0, delta: 'S' }),
      sse({ type: 'response.output_item.done', output_index: 0, item }),
      sse({ type: 'response.output_text.delta', output_index: 1, delta: '好' }),
      sse({ type: 'response.output_item.added', output_index: 2, item: { type: 'function_call', id: 'fc_1', call_id: 'call_x', name: 'connect_terminals', arguments: '' } }),
      sse({ type: 'response.function_call_arguments.delta', output_index: 2, item_id: 'fc_1', delta: '{"wires":' }),
      sse({ type: 'response.function_call_arguments.delta', output_index: 2, item_id: 'fc_1', delta: '[]}' }),
      sse({ type: 'response.function_call_arguments.done', output_index: 2, item_id: 'fc_1', arguments: '{"wires":[]}' }),
      sse({ type: 'response.completed', response: { status: 'completed', output: [{ type: 'function_call' }] } }, 'response.completed'),
    ]);
    expect(step.blocks).toEqual([
      { type: 'thinking', text: 'S', startedAt: 1000, endedAt: 1000 },
      { type: 'text', text: '好' },
      { type: 'tool', id: 'call_x', name: 'connect_terminals', argsText: '{"wires":[]}', status: 'streaming' },
    ]);
    expect(step.reasoningItems).toEqual([item]);
    expect(step.stopReason).toBe('tool_use');
    expect(openaiResponses.isTerminal(sse({ type: 'response.completed' }, 'response.completed'))).toBe(true);
  });

  it('builds stateless input with encrypted reasoning and call outputs', () => {
    const p = profile('openai-responses');
    const http = openaiResponses.build({ profile: p, system: 'SYS', messages: conversation(echoKeyOf(p)), tools: [{ name: 't', description: 'd', parameters: {} }], thinking: true });
    const body = http.body as Record<string, any>;
    expect(http.url).toBe('https://api.openai.com/v1/responses');
    expect(body.instructions).toBe('SYS');
    expect(body.store).toBe(false);
    expect(body.reasoning).toEqual({ effort: 'medium', summary: 'auto' });
    expect(body.include).toEqual(['reasoning.encrypted_content']);
    expect(body.tools[0]).toMatchObject({ type: 'function', name: 't' });
    expect(body.input).toEqual([
      { role: 'user', content: '看看电路' },
      { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'enc' },
      { role: 'assistant', content: '好的' },
      { type: 'function_call', call_id: 'call_1', name: 'get_circuit', arguments: '{}' },
      { type: 'function_call_output', call_id: 'call_1', output: '{"components":[]}' },
      { role: 'assistant', content: '实验台是空的。' },
      { role: 'user', content: '搭一个' },
    ]);
  });

  it('drops reasoning items produced by another model', () => {
    const p = profile('openai-responses');
    const body = openaiResponses.build({ profile: p, system: '', messages: conversation('other|model'), tools: [], thinking: false }).body as Record<string, any>;
    expect(body.max_output_tokens).toBeUndefined();
    expect(body.input.some((item: { type?: string }) => item.type === 'reasoning')).toBe(false);
    expect(body.reasoning).toBeUndefined();
  });

  it('reports failed responses as errors', () => {
    const parse = openaiResponses.createParser();
    expect(parse(sse({ type: 'response.failed', response: { error: { message: 'boom' } } }))).toEqual([{ type: 'error', message: 'boom' }]);
  });
});

describe('Anthropic Messages', () => {
  it('streams thinking with signature, text and tool_use input', () => {
    const step = run(anthropic, [
      sse({ type: 'message_start', message: {} }, 'message_start'),
      sse({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }),
      sse({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '想' } }),
      sse({ type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'SIG' } }),
      sse({ type: 'content_block_stop', index: 0 }),
      sse({ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }),
      sse({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '开始' } }),
      sse({ type: 'content_block_stop', index: 1 }),
      sse({ type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: 'add_components', input: {} } }),
      sse({ type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"components"' } }),
      sse({ type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: ':[]}' } }),
      sse({ type: 'content_block_stop', index: 2 }),
      sse({ type: 'message_delta', delta: { stop_reason: 'tool_use' } }),
      sse({ type: 'message_stop' }, 'message_stop'),
    ]);
    expect(step.blocks).toEqual([
      { type: 'thinking', text: '想', signature: 'SIG', startedAt: 1000, endedAt: 1000 },
      { type: 'text', text: '开始' },
      { type: 'tool', id: 'toolu_1', name: 'add_components', argsText: '{"components":[]}', status: 'streaming' },
    ]);
    expect(step.stopReason).toBe('tool_use');
    expect(anthropic.isTerminal(sse({ type: 'message_stop' }, 'message_stop'))).toBe(true);
  });

  it('builds alternating messages with thinking, tool_use and merged tool_result', () => {
    const p = profile('anthropic', { anthropicThinking: 'budget', thinkingBudget: 2048 });
    const http = anthropic.build({ profile: p, system: 'SYS', messages: conversation(echoKeyOf(p)), tools: [{ name: 't', description: 'd', parameters: { type: 'object' } }], thinking: true });
    expect(http.url).toBe('https://api.anthropic.com/v1/messages');
    expect(http.headers['x-api-key']).toBe('sk-test');
    expect(http.headers['anthropic-version']).toBe('2023-06-01');
    expect(http.headers['anthropic-dangerous-direct-browser-access']).toBe('true');
    const body = http.body as Record<string, any>;
    expect(body.thinking).toEqual({ type: 'enabled', budget_tokens: 2048 });
    expect(body.max_tokens).toBe(64000);
    expect(body.tools).toEqual([{ name: 't', description: 'd', input_schema: { type: 'object' } }]);
    expect(body.messages).toEqual([
      { role: 'user', content: [{ type: 'text', text: '看看电路' }] },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'think', signature: 'sig' },
          { type: 'text', text: '好的' },
          { type: 'tool_use', id: 'call_1', name: 'get_circuit', input: {} },
        ],
      },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_1', content: '{"components":[]}' }] },
      { role: 'assistant', content: [{ type: 'text', text: '实验台是空的。' }] },
      { role: 'user', content: [{ type: 'text', text: '搭一个' }] },
    ]);
  });

  it('uses adaptive thinking by default and keeps cancelled calls answered', () => {
    const p = profile('anthropic');
    const messages: ChatMessage[] = [
      { id: 'u', role: 'user', text: 'go', createdAt: 0 },
      {
        id: 'a',
        role: 'assistant',
        status: 'stopped',
        createdAt: 0,
        modelLabel: '',
        steps: [{ echoKey: 'x', blocks: [{ type: 'tool', id: 't1', name: 'clear_circuit', argsText: '', status: 'cancelled' }] }],
      },
      { id: 'u2', role: 'user', text: 'again', createdAt: 0 },
    ];
    const body = anthropic.build({ profile: p, system: '', messages, tools: [], thinking: true }).body as Record<string, any>;
    expect(body.thinking).toEqual({ type: 'adaptive' });
    expect(body.messages[2]).toEqual({
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 't1', content: JSON.stringify({ ok: false, error: '用户已中止，此调用未执行。' }) },
        { type: 'text', text: 'again' },
      ],
    });
  });

  it('surfaces error events', () => {
    const parse = anthropic.createParser();
    expect(parse(sse({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, 'error'))).toEqual([{ type: 'error', message: 'Overloaded' }]);
  });
});

describe('reasoning effort', () => {
  it('sends the user-entered value verbatim and omits it when empty', () => {
    const chat = (effort: string) => openaiChat.build({ profile: profile('openai-chat', { reasoningEffort: effort }), system: '', messages: [], tools: [], thinking: true }).body as Record<string, unknown>;
    expect(chat(' xhigh ').reasoning_effort).toBe('xhigh');
    expect(chat('').reasoning_effort).toBeUndefined();
    const responses = (effort: string) => openaiResponses.build({ profile: profile('openai-responses', { reasoningEffort: effort }), system: '', messages: [], tools: [], thinking: true }).body as Record<string, unknown>;
    expect(responses('minimal').reasoning).toEqual({ effort: 'minimal', summary: 'auto' });
    expect(responses('').reasoning).toEqual({ summary: 'auto' });
  });
});
