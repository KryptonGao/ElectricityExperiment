import type { ModelProfile, Protocol } from './types';

/**
 * Model profiles the user configured. Everything (including the API key) stays in this browser's
 * localStorage; requests go straight from the browser to the configured address.
 */

export interface AssistantSettings {
  profiles: ModelProfile[];
  activeId: string | null;
  /** Composer toggle: ask the model to reason before answering. */
  deepThink: boolean;
}

const STORAGE_KEY = 'electricity-lab:ai-settings';

export interface ProfilePreset {
  id: string;
  label: string;
  hint: string;
  profile: Omit<ModelProfile, 'id' | 'apiKey'>;
}

const BASE: Omit<ModelProfile, 'id' | 'apiKey' | 'name' | 'protocol' | 'baseUrl' | 'model'> = {
  temperature: null,
  reasoningEffort: 'medium',
  chatThinkingStyle: 'reasoning_effort',
  anthropicThinking: 'adaptive',
  thinkingBudget: 4096,
  extraHeaders: '',
};

export const PRESETS: ProfilePreset[] = [
  {
    id: 'openai-responses',
    label: 'OpenAI · Responses',
    hint: 'api.openai.com/v1/responses',
    profile: { ...BASE, name: 'OpenAI', protocol: 'openai-responses', baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.1' },
  },
  {
    id: 'openai-chat',
    label: 'OpenAI · Chat Completions',
    hint: 'api.openai.com/v1/chat/completions',
    profile: { ...BASE, name: 'OpenAI Chat', protocol: 'openai-chat', baseUrl: 'https://api.openai.com/v1', model: 'gpt-5.1' },
  },
  {
    id: 'anthropic',
    label: 'Anthropic · Messages',
    hint: 'api.anthropic.com/v1/messages',
    profile: { ...BASE, name: 'Claude', protocol: 'anthropic', baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-5-5' },
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    hint: 'api.deepseek.com，Chat Completions 兼容',
    profile: {
      ...BASE,
      name: 'DeepSeek',
      protocol: 'openai-chat',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      chatThinkingStyle: 'thinking_type',
    },
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    hint: 'openrouter.ai/api/v1，Chat Completions 兼容',
    profile: { ...BASE, name: 'OpenRouter', protocol: 'openai-chat', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-5.1' },
  },
  {
    id: 'ollama',
    label: 'Ollama（本地）',
    hint: 'localhost:11434/v1，无需 API Key',
    profile: {
      ...BASE,
      name: 'Ollama',
      protocol: 'openai-chat',
      baseUrl: 'http://localhost:11434/v1',
      model: 'qwen3',
      chatThinkingStyle: 'none',
    },
  },
  {
    id: 'custom',
    label: '自定义',
    hint: '任意兼容以上三种协议的服务',
    profile: { ...BASE, name: '自定义模型', protocol: 'openai-chat', baseUrl: '', model: '' },
  },
];

export function newProfileId(): string {
  return `model_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function profileFromPreset(preset: ProfilePreset): ModelProfile {
  return { ...preset.profile, id: newProfileId(), apiKey: '' };
}

const ENDPOINT_SUFFIX: Record<Protocol, string> = {
  'openai-chat': '/chat/completions',
  'openai-responses': '/responses',
  anthropic: '/messages',
};

/**
 * Resolves the request URL from what the user typed:
 *   - a full endpoint is used as is;
 *   - OpenAI protocols append /chat/completions or /responses to the base (…/v1);
 *   - Anthropic appends /messages to …/v1, otherwise /v1/messages.
 */
export function resolveEndpoint(protocol: Protocol, baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '');
  const suffix = ENDPOINT_SUFFIX[protocol];
  if (!base) return '';
  if (base.endsWith(suffix)) return base;
  if (protocol === 'anthropic') return /\/v\d+$/.test(base) ? `${base}${suffix}` : `${base}/v1${suffix}`;
  return `${base}${suffix}`;
}

export function parseExtraHeaders(text: string): Record<string, string> {
  if (!text.trim()) return {};
  const raw: unknown = JSON.parse(text);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('额外请求头必须是 JSON 对象');
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) headers[key] = String(value);
  return headers;
}

/** Problems that stop a request from being sent at all. */
export function profileProblems(profile: ModelProfile): string[] {
  const problems: string[] = [];
  if (!profile.baseUrl.trim()) problems.push('未填写 API 请求地址');
  else {
    try {
      const url = new URL(resolveEndpoint(profile.protocol, profile.baseUrl));
      if (url.protocol !== 'https:' && url.protocol !== 'http:') problems.push('API 请求地址必须以 http:// 或 https:// 开头');
    } catch {
      problems.push('API 请求地址不是有效的网址');
    }
  }
  if (!profile.model.trim()) problems.push('未填写模型名称');
  try {
    parseExtraHeaders(profile.extraHeaders);
  } catch (error) {
    problems.push(error instanceof Error ? error.message : '额外请求头格式错误');
  }
  return problems;
}

function sanitizeProfile(raw: unknown): ModelProfile | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const value = raw as Partial<ModelProfile>;
  const base = PRESETS.find((preset) => preset.id === 'custom')!.profile;
  const protocols: Protocol[] = ['openai-chat', 'openai-responses', 'anthropic'];
  if (typeof value.id !== 'string' || !protocols.includes(value.protocol as Protocol)) return null;
  const pick = <K extends keyof ModelProfile>(key: K, fallback: ModelProfile[K]): ModelProfile[K] =>
    typeof value[key] === typeof fallback && value[key] !== undefined ? (value[key] as ModelProfile[K]) : fallback;
  return {
    id: value.id,
    name: pick('name', '模型'),
    protocol: value.protocol as Protocol,
    baseUrl: pick('baseUrl', ''),
    apiKey: pick('apiKey', ''),
    model: pick('model', ''),
    temperature: typeof value.temperature === 'number' && Number.isFinite(value.temperature) ? value.temperature : null,
    reasoningEffort: typeof value.reasoningEffort === 'string' ? value.reasoningEffort.slice(0, 40) : 'medium',
    chatThinkingStyle: (['reasoning_effort', 'thinking_type', 'enable_thinking', 'none'] as const).includes(value.chatThinkingStyle as never)
      ? value.chatThinkingStyle!
      : 'reasoning_effort',
    anthropicThinking: value.anthropicThinking === 'budget' ? 'budget' : 'adaptive',
    thinkingBudget: Math.max(1024, Number(value.thinkingBudget) || base.thinkingBudget),
    extraHeaders: pick('extraHeaders', ''),
  };
}

export function loadSettings(): AssistantSettings {
  const fallback: AssistantSettings = { profiles: [], activeId: null, deepThink: false };
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<AssistantSettings>;
    const profiles = Array.isArray(parsed.profiles) ? parsed.profiles.map(sanitizeProfile).filter((p): p is ModelProfile => !!p) : [];
    const activeId = profiles.some((p) => p.id === parsed.activeId) ? parsed.activeId! : profiles[0]?.id ?? null;
    return { profiles, activeId, deepThink: parsed.deepThink === true };
  } catch {
    return fallback;
  }
}

export function storeSettings(settings: AssistantSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* storage unavailable: settings last for this session */
  }
}
