import { anthropic, learnAnthropicLimit } from './providers/anthropic';
import { openaiChat } from './providers/openaiChat';
import { openaiResponses } from './providers/openaiResponses';
import { errorMessageOf } from './providers/shared';
import { parseExtraHeaders, profileProblems } from './settings';
import { readSse } from './sse';
import type { ChatError, Protocol, ProviderAdapter, ProviderRequest, StreamEvent } from './types';

export const ADAPTERS: Record<Protocol, ProviderAdapter> = {
  'openai-chat': openaiChat,
  'openai-responses': openaiResponses,
  anthropic,
};

/** A request failure that the chat shows to the user. */
export class ChatFailure extends Error {
  constructor(readonly info: ChatError) {
    super(info.message);
  }
}

export function isAbort(error: unknown): boolean {
  return error instanceof DOMException ? error.name === 'AbortError' : error instanceof Error && error.name === 'AbortError';
}

export function describeHttpError(status: number, serverMessage: string | undefined): string {
  const detail = serverMessage ? `：${serverMessage}` : '';
  if (status === 400) return `请求被拒绝（400）${detail || '，请检查模型名称与参数'}`;
  if (status === 401) return `API Key 无效或缺失（401）${detail}`;
  if (status === 402) return `账户余额不足（402）${detail}`;
  if (status === 403) return `没有权限访问该模型或接口（403）${detail}`;
  if (status === 404) return `接口地址或模型不存在（404），请检查 API 请求地址与模型名称${detail}`;
  if (status === 413) return `请求内容过大（413），可以开始新对话后再试${detail}`;
  if (status === 429) return `请求过于频繁或额度已用尽（429），请稍后再试${detail}`;
  if (status >= 500) return `模型服务暂时不可用（${status}），请稍后再试${detail}`;
  return `请求失败（${status}）${detail}`;
}

async function readErrorBody(response: Response): Promise<string | undefined> {
  try {
    const text = await response.text();
    if (!text) return undefined;
    try {
      return errorMessageOf(JSON.parse(text)) ?? text.slice(0, 300);
    } catch {
      return text.slice(0, 300);
    }
  } catch {
    return undefined;
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * Sends one model request and streams normalized events to `onEvent`. Resolves when the response is
 * complete; rejects with `ChatFailure`, or with an AbortError when `signal` aborts.
 */
export async function streamModel(request: ProviderRequest, signal: AbortSignal, onEvent: (event: StreamEvent) => void): Promise<void> {
  const problems = profileProblems(request.profile);
  if (problems.length) throw new ChatFailure({ kind: 'config', message: `模型配置不完整：${problems.join('；')}` });
  const adapter = ADAPTERS[request.profile.protocol];
  const http = adapter.build(request);
  const headers = { ...http.headers, ...parseExtraHeaders(request.profile.extraHeaders) };

  let response: Response;
  try {
    response = await fetch(http.url, { method: 'POST', headers, body: JSON.stringify(http.body), signal });
  } catch (error) {
    if (isAbort(error) || signal.aborted) throw error;
    throw new ChatFailure({
      kind: 'network',
      message: `无法连接到 ${hostOf(http.url)}：可能是网络问题、地址填写错误，或该服务不允许浏览器直接跨域访问（CORS）。`,
    });
  }

  if (!response.ok) {
    const serverMessage = await readErrorBody(response);
    // Older Claude models allow fewer output tokens than we ask for: retry with the limit they name.
    if (response.status === 400 && request.profile.protocol === 'anthropic' && request.maxTokens === undefined && learnAnthropicLimit(request.profile.model, serverMessage)) {
      return streamModel(request, signal, onEvent);
    }
    throw new ChatFailure({ kind: 'http', status: response.status, message: describeHttpError(response.status, serverMessage) });
  }

  const emit = (events: StreamEvent[]) => {
    for (const event of events) {
      if (event.type === 'error') throw new ChatFailure({ kind: 'stream', message: `模型返回错误：${event.message}` });
      onEvent(event);
    }
  };

  const contentType = response.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new ChatFailure({ kind: 'protocol', message: '模型返回的内容无法解析。' });
    }
    emit(adapter.fromJson(body));
    return;
  }
  if (!response.body) throw new ChatFailure({ kind: 'protocol', message: '模型没有返回内容。' });

  const parse = adapter.createParser();
  let terminal = false;
  let stopped = false;
  try {
    for await (const message of readSse(response.body, signal)) {
      if (adapter.isTerminal(message)) terminal = true;
      const events = parse(message);
      if (events.some((event) => event.type === 'stop')) stopped = true;
      emit(events);
    }
  } catch (error) {
    if (error instanceof ChatFailure || isAbort(error) || signal.aborted) throw error;
    throw new ChatFailure({ kind: 'stream', message: '连接中断，回复不完整。' });
  }
  if (!terminal && !stopped) throw new ChatFailure({ kind: 'stream', message: '连接中断，回复不完整。' });
}

/** Sends a tiny request without tools to check address, key and model. */
export async function testConnection(profile: import('./types').ModelProfile, signal: AbortSignal): Promise<{ text: string; ms: number }> {
  const started = performance.now();
  let text = '';
  let thinking = '';
  await streamModel(
    {
      profile,
      // Only Anthropic needs a limit; other protocols use the server default.
      ...(profile.protocol === 'anthropic' ? { maxTokens: 1024 } : {}),
      system: 'You are a connectivity check. Reply with the single word OK.',
      messages: [{ id: 'ping', role: 'user', text: 'ping', createdAt: Date.now() }],
      tools: [],
      thinking: false,
    },
    signal,
    (event) => {
      if (event.type === 'text') text += event.delta;
      if (event.type === 'thinking') thinking += event.delta;
    },
  );
  return { text: text.trim() || (thinking ? '（模型只返回了思考内容）' : '（空回复）'), ms: Math.round(performance.now() - started) };
}
