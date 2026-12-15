/**
 * Shared model of the AI circuit assistant.
 *
 * The conversation is stored in a provider-neutral form. Every protocol adapter converts this form
 * into its own request body and turns its own stream back into `StreamEvent`s.
 */

export type Protocol = 'openai-chat' | 'openai-responses' | 'anthropic';

export const PROTOCOL_LABEL: Record<Protocol, string> = {
  'openai-chat': 'OpenAI Chat Completions',
  'openai-responses': 'OpenAI Responses',
  anthropic: 'Anthropic Messages',
};

/** How an OpenAI Chat Completions compatible server is asked to think. */
export type ChatThinkingStyle = 'reasoning_effort' | 'thinking_type' | 'enable_thinking' | 'none';
/** Anthropic: adaptive thinking (newer models) or a fixed budget (`budget_tokens`). */
export type AnthropicThinking = 'adaptive' | 'budget';

export interface ModelProfile {
  id: string;
  name: string;
  protocol: Protocol;
  /** API request address: a base URL (…/v1) or the full endpoint. */
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Empty = let the server decide. */
  temperature: number | null;
  /** Free text sent as reasoning_effort / reasoning.effort; empty = not sent. */
  reasoningEffort: string;
  chatThinkingStyle: ChatThinkingStyle;
  anthropicThinking: AnthropicThinking;
  thinkingBudget: number;
  /** Extra request headers as JSON, e.g. {"HTTP-Referer": "..."} */
  extraHeaders: string;
}

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema of the arguments object. */
  parameters: Record<string, unknown>;
}

/* ---------- Conversation ---------- */

export interface TextBlock {
  type: 'text';
  text: string;
}

export interface ThinkingBlock {
  type: 'thinking';
  text: string;
  /** Anthropic signature, echoed back so tool use can continue after thinking. */
  signature?: string;
  /** Anthropic redacted thinking payload. */
  redacted?: string;
  startedAt: number;
  endedAt?: number;
}

export type ToolStatus = 'streaming' | 'running' | 'done' | 'error' | 'cancelled';

export interface ToolBlock {
  type: 'tool';
  /** Provider call id (tool_call_id / call_id / tool_use id). */
  id: string;
  name: string;
  /** Raw JSON arguments as streamed. */
  argsText: string;
  status: ToolStatus;
  /** JSON string sent back to the model. */
  result?: string;
  /** Short human readable outcome for the UI. */
  summary?: string;
}

export type StepBlock = TextBlock | ThinkingBlock | ToolBlock;

/** One request/response round of the agent loop. */
export interface AgentStep {
  blocks: StepBlock[];
  /**
   * Which protocol + model produced this step. Provider specific data below is only echoed back to the
   * same protocol and model.
   */
  echoKey: string;
  /** OpenAI Responses: reasoning output items (with encrypted content) to pass back verbatim. */
  reasoningItems?: unknown[];
  /** OpenAI-compatible `reasoning_content` (DeepSeek etc.) to pass back while a tool loop continues. */
  reasoningContent?: string;
  stopReason?: string;
}

export interface UserMessage {
  id: string;
  role: 'user';
  text: string;
  createdAt: number;
}

export type ChatErrorKind = 'http' | 'network' | 'stream' | 'protocol' | 'config' | 'limit' | 'truncated' | 'empty' | 'refused';

export interface ChatError {
  kind: ChatErrorKind;
  status?: number;
  message: string;
}

export type AssistantStatus = 'streaming' | 'done' | 'stopped' | 'error';

export interface AssistantMessage {
  id: string;
  role: 'assistant';
  steps: AgentStep[];
  status: AssistantStatus;
  error?: ChatError;
  createdAt: number;
  finishedAt?: number;
  /** Display name of the model profile that answered. */
  modelLabel: string;
  /** True once a tool call changed the circuit. */
  changedCircuit?: boolean;
}

export type ChatMessage = UserMessage | AssistantMessage;

/* ---------- Streaming ---------- */

export type StreamEvent =
  | { type: 'text'; delta: string }
  | { type: 'thinking'; delta: string }
  | { type: 'thinking_signature'; signature: string }
  | { type: 'thinking_redacted'; data: string }
  /** Ends the current text / thinking block so the next delta opens a new one. */
  | { type: 'block_end' }
  /** `key` identifies the call inside one response (stream index / item id). */
  | { type: 'tool_start'; key: string; id: string; name: string }
  | { type: 'tool_args'; key: string; delta: string }
  /** Replaces the arguments (used when a provider sends the complete JSON at the end). */
  | { type: 'tool_args_final'; key: string; args: string }
  | { type: 'reasoning_item'; item: unknown }
  | { type: 'reasoning_content'; delta: string }
  | { type: 'stop'; reason: string }
  | { type: 'error'; message: string };

export interface ProviderRequest {
  profile: ModelProfile;
  system: string;
  messages: ChatMessage[];
  tools: ToolSpec[];
  thinking: boolean;
  /**
   * Output limit for this request only. OpenAI-style protocols send no limit unless this is set;
   * Anthropic requires one and otherwise uses the model's largest known value.
   */
  maxTokens?: number;
}

export interface HttpRequest {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

export interface SseMessage {
  event: string;
  data: string;
}

export interface ProviderAdapter {
  build(request: ProviderRequest): HttpRequest;
  /** Returns a stateful parser for one streamed response. */
  createParser(): (message: SseMessage) => StreamEvent[];
  /** Converts a non-streamed JSON response (some servers ignore `stream: true`). */
  fromJson(body: unknown): StreamEvent[];
  /** True when the SSE message marks the end of the stream. */
  isTerminal(message: SseMessage): boolean;
}

export function echoKeyOf(profile: Pick<ModelProfile, 'protocol' | 'model'>): string {
  return `${profile.protocol}|${profile.model}`;
}
