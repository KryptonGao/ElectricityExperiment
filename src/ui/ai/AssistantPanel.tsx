import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { messagePlainText } from '../../ai/agent';
import { activeProfile, useChat } from '../../ai/chatStore';
import { TOOL_LABEL } from '../../ai/circuitTools';
import type { AssistantMessage, ChatMessage, ThinkingBlock, ToolBlock } from '../../ai/types';
import { useEditor } from '../../store/editorStore';
import { ASSISTANT_WIDTH, PANEL_EASE, panelMotion } from '../layout';
import { AiIcon, StopIcon } from './AiIcon';
import { Markdown } from './Markdown';
import { SettingsDialog } from './SettingsDialog';
import './assistant.css';

const SUGGESTIONS = [
  '搭建串联电路：两节干电池、开关、两只小灯泡和一只电流表',
  '用伏安法测量 10 Ω 定值电阻，闭合开关后告诉我电表读数',
  '检查当前电路有没有接错或不安全的地方',
  '把两只小灯泡改成并联，电流表测干路电流',
];

/* ---------- Assistant reply ---------- */

type Item =
  | { kind: 'text'; key: string; text: string }
  | { kind: 'thinking'; key: string; block: ThinkingBlock }
  | { kind: 'tools'; key: string; blocks: ToolBlock[] };

function itemsOf(message: AssistantMessage): Item[] {
  const items: Item[] = [];
  message.steps.forEach((step, s) =>
    step.blocks.forEach((block, b) => {
      const key = `${s}-${b}`;
      if (block.type === 'text') {
        const previous = items[items.length - 1];
        if (previous?.kind === 'text') previous.text += block.text;
        else items.push({ kind: 'text', key, text: block.text });
      } else if (block.type === 'thinking') items.push({ kind: 'thinking', key, block });
      else {
        const previous = items[items.length - 1];
        if (previous?.kind === 'tools') previous.blocks.push(block);
        else items.push({ kind: 'tools', key, blocks: [block] });
      }
    }),
  );
  return items;
}

function ThinkingView({ block, active }: { block: ThinkingBlock; active: boolean }) {
  const [open, setOpen] = useState(true);
  const seconds = Math.max(1, Math.round(((block.endedAt ?? Date.now()) - block.startedAt) / 1000));
  const title = active ? '正在思考' : block.redacted ? '已思考（内容已加密）' : `已思考（用时 ${seconds} 秒）`;
  const hasBody = !!block.text.trim();
  return (
    <div className="my-1" data-testid="ai-thinking">
      <button type="button" className="ds-step-title" onClick={() => hasBody && setOpen(!open)} aria-expanded={open}>
        <AiIcon name="think" size={15} className="text-[var(--ds-brand)]" />
        <span className={active ? 'ds-shimmer' : ''}>{title}</span>
        {hasBody && <AiIcon name={open ? 'chevronDown' : 'chevronRight'} size={13} />}
      </button>
      {open && hasBody && <ThinkingBody text={block.text} active={active} />}
    </div>
  );
}

/**
 * Thinking text in a box of limited height. While the model is thinking it follows the newest text
 * (unless the user scrolled up); the edges that hide more text fade out.
 */
function ThinkingBody({ text, active }: { text: string; active: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const [fade, setFade] = useState({ top: false, bottom: false });
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const top = el.scrollTop > 1;
    const bottom = el.scrollHeight - el.scrollTop - el.clientHeight > 1;
    setFade((previous) => (previous.top === top && previous.bottom === bottom ? previous : { top, bottom }));
  }, []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && active && follow.current) el.scrollTop = el.scrollHeight;
    measure();
  }, [text, active, measure]);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure]);
  return (
    <div className="ds-timeline mb-2 mt-0.5">
      <div
        ref={ref}
        className="ds-thinking-body ds-thinking-scroll ds-scroll"
        data-fade-top={fade.top}
        data-fade-bottom={fade.bottom}
        data-testid="ai-thinking-body"
        onScroll={(event) => {
          const el = event.currentTarget;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
          measure();
        }}
      >
        <Markdown source={text} />
      </div>
    </div>
  );
}

function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

function ToolRow({ block }: { block: ToolBlock }) {
  const [open, setOpen] = useState(false);
  const active = block.status === 'streaming' || block.status === 'running';
  const meta = TOOL_LABEL[block.name];
  const title =
    block.status === 'streaming'
      ? `${meta?.running ?? '正在调用工具'}…`
      : block.status === 'running'
        ? `${meta?.running ?? '正在执行'}…`
        : block.status === 'cancelled'
          ? `${meta?.running.replace('正在', '') ?? block.name}（已取消）`
          : block.summary ?? block.name;
  return (
    <div className="ds-tool-row" data-active={active} data-status={block.status} data-testid="ai-tool" data-tool={block.name}>
      <button type="button" className="ds-step-title w-full text-left" onClick={() => setOpen(!open)} aria-expanded={open}>
        <AiIcon name={meta?.icon ?? 'tool'} size={14} className={block.status === 'error' ? 'shrink-0 text-[var(--ds-error)]' : 'shrink-0'} />
        <span className={`min-w-0 truncate ${active ? 'ds-shimmer' : block.status === 'error' ? 'text-[var(--ds-error)]' : ''}`}>{title}</span>
        <AiIcon name={open ? 'chevronDown' : 'chevronRight'} size={12} className="shrink-0 opacity-60" />
      </button>
      {open && (
        <div className="pb-1">
          <div className="text-[11px] text-[var(--ds-label-tertiary)]">调用 {block.name}</div>
          <pre className="ds-json">{prettyJson(block.argsText || '{}')}</pre>
          {block.result && (
            <>
              <div className="text-[11px] text-[var(--ds-label-tertiary)]">结果</div>
              <pre className="ds-json">{prettyJson(block.result)}</pre>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const timer = setTimeout(() => setState('idle'), 1500);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <button
      type="button"
      className="ds-icon-button"
      title={state === 'copied' ? '已复制' : state === 'failed' ? '复制失败，请选中文本后复制' : '复制'}
      aria-label="复制"
      disabled={!text}
      onClick={() => navigator.clipboard?.writeText(text).then(() => setState('copied'), () => setState('failed'))}
    >
      <AiIcon name={state === 'copied' ? 'check' : 'copy'} size={15} />
    </button>
  );
}

const AssistantView = memo(function AssistantView({ message, last }: { message: AssistantMessage; last: boolean }) {
  const regenerate = useChat((s) => s.regenerate);
  const restore = useChat((s) => s.restoreCircuit);
  const canRestore = useChat((s) => !!s.circuitBefore[message.id]);
  const openSettings = useChat((s) => s.openSettings);
  const streaming = message.status === 'streaming';
  const items = itemsOf(message);
  const lastItem = items[items.length - 1];
  const busyTool = lastItem?.kind === 'tools' && lastItem.blocks.some((b) => b.status === 'streaming' || b.status === 'running');
  const waiting = streaming && (!lastItem || (lastItem.kind === 'tools' && !busyTool) || (lastItem.kind === 'thinking' && lastItem.block.endedAt !== undefined));
  const text = messagePlainText(message);
  const send = useChat((s) => s.send);
  const kind = message.error?.kind;
  const settingsFix = !!message.error && (kind === 'config' || kind === 'network' || [400, 401, 403, 404].includes(message.error.status ?? 0));
  const resumable = kind === 'truncated' || kind === 'limit' || kind === 'empty';

  return (
    <div className="ds-message pb-3" data-last={last} data-testid="ai-assistant-message" data-status={message.status}>
      {items.map((item) =>
        item.kind === 'text' ? (
          <Markdown key={item.key} source={item.text} className="my-1" />
        ) : item.kind === 'thinking' ? (
          <ThinkingView key={item.key} block={item.block} active={streaming && item.block.endedAt === undefined} />
        ) : (
          <div key={item.key} className="ds-timeline my-1">
            {item.blocks.map((block) => (
              <ToolRow key={block.id} block={block} />
            ))}
          </div>
        ),
      )}
      {waiting && (
        <div className="ds-dots" aria-label="正在生成">
          <span />
          <span />
          <span />
        </div>
      )}
      {message.status === 'error' && message.error && (
        <div className="mt-1 flex items-start gap-1.5 text-[13px] leading-[21px] text-[var(--ds-error)]" role="alert" data-testid="ai-error">
          <AiIcon name="alert" size={15} className="mt-[3px] shrink-0" />
          <div>
            <span>{message.error.message}</span>
            <span className="ml-2 inline-flex gap-2">
              {last && resumable && (
                <button type="button" className="font-medium text-[var(--ds-brand-text)] hover:underline" onClick={() => send('继续')} data-testid="ai-continue">
                  继续
                </button>
              )}
              {last && (
                <button type="button" className="font-medium text-[var(--ds-brand-text)] hover:underline" onClick={regenerate}>
                  重试
                </button>
              )}
              {settingsFix && (
                <button type="button" className="font-medium text-[var(--ds-brand-text)] hover:underline" onClick={() => openSettings(true)}>
                  检查模型设置
                </button>
              )}
            </span>
          </div>
        </div>
      )}
      {message.status === 'stopped' && <div className="mt-1 text-[12.5px] text-[var(--ds-label-tertiary)]">已停止生成</div>}
      {!streaming && (
        <div className="ds-actions -ml-1.5 mt-1 flex items-center gap-1">
          <CopyButton text={text} />
          {last && (
            <button type="button" className="ds-icon-button" title="重新生成" aria-label="重新生成" onClick={regenerate} data-testid="ai-regenerate">
              <AiIcon name="refresh" size={15} />
            </button>
          )}
          {canRestore && (
            <button
              type="button"
              className="ds-icon-button px-1.5 text-[12px]"
              title="把实验台还原到这次对话修改之前（可再撤销）"
              onClick={() => restore(message.id)}
              data-testid="ai-restore"
            >
              <AiIcon name="undo" size={14} />
              还原电路
            </button>
          )}
          <span className="ml-auto truncate pl-2 text-[11px] text-[var(--ds-label-caption)]">{message.modelLabel}</span>
        </div>
      )}
    </div>
  );
});

function UserView({ text }: { text: string }) {
  return (
    <div className="flex flex-col items-end pb-4 pt-1" data-testid="ai-user-message">
      <div className="ds-user-bubble">{text}</div>
    </div>
  );
}

/* ---------- Composer ---------- */

function Composer() {
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const streaming = useChat((s) => s.streaming);
  const deepThink = useChat((s) => s.deepThink);
  const send = useChat((s) => s.send);
  const stop = useChat((s) => s.stop);
  const setDeepThink = useChat((s) => s.setDeepThink);
  const open = useEditor((s) => s.panels.assistant);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 56), 180)}px`;
  }, [text]);

  useEffect(() => {
    if (open) requestAnimationFrame(() => ref.current?.focus({ preventScroll: true }));
  }, [open]);

  useEffect(() => {
    const fill = (event: Event) => {
      setText((event as CustomEvent<string>).detail);
      requestAnimationFrame(() => ref.current?.focus());
    };
    window.addEventListener('ai-composer-fill', fill);
    return () => window.removeEventListener('ai-composer-fill', fill);
  }, []);

  const submit = () => {
    if (streaming || !text.trim()) return;
    send(text);
    setText('');
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !composing.current && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <div className="ds-composer">
      <textarea
        ref={ref}
        value={text}
        rows={2}
        placeholder="描述你想搭建或检查的电路…"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        onCompositionStart={() => (composing.current = true)}
        onCompositionEnd={() => (composing.current = false)}
        aria-label="给 AI 助手发送消息"
        data-testid="ai-input"
      />
      <div className="flex items-center gap-2 px-3 pb-2.5 pt-1.5">
        <button
          type="button"
          className="ds-toggle"
          aria-pressed={deepThink}
          onClick={() => setDeepThink(!deepThink)}
          title="先思考后回答，适合复杂电路"
          data-testid="ai-deepthink"
        >
          <AiIcon name="think" size={14} />
          深度思考
        </button>
        <div className="flex-1" />
        {streaming ? (
          <button type="button" className="ds-send" onClick={stop} aria-label="停止生成" title="停止生成" data-testid="ai-stop">
            <StopIcon size={11} />
          </button>
        ) : (
          <button type="button" className="ds-send" onClick={submit} disabled={!text.trim()} aria-label="发送" title="发送 (Enter)" data-testid="ai-send">
            <AiIcon name="send" size={17} strokeWidth={2.2} />
          </button>
        )}
      </div>
    </div>
  );
}

/* ---------- Header & empty state ---------- */

function ModelMenu() {
  const profiles = useChat((s) => s.profiles);
  const active = useChat((s) => activeProfile(s));
  const setActive = useChat((s) => s.setActive);
  const openSettings = useChat((s) => s.openSettings);
  const streaming = useChat((s) => s.streaming);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => !ref.current?.contains(event.target as Node) && setOpen(false);
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [open]);
  return (
    <div className="relative min-w-0" ref={ref}>
      <button
        type="button"
        className="flex max-w-full items-center gap-1 rounded-lg px-1.5 py-0.5 text-[11.5px] text-[var(--ds-label-tertiary)] hover:bg-[var(--ds-hover)] hover:text-[var(--ds-label-primary)]"
        onClick={() => (profiles.length ? setOpen(!open) : openSettings(true))}
        data-testid="ai-model-menu"
      >
        <span className="truncate">{active ? `${active.name} · ${active.model}` : '未配置模型'}</span>
        <AiIcon name="chevronDown" size={12} className="shrink-0" />
      </button>
      {open && (
        <div className="absolute left-0 top-7 z-10 w-64 rounded-xl border border-[var(--ds-border)] bg-white p-1 shadow-[var(--ds-shadow)]">
          {profiles.map((profile) => (
            <button
              key={profile.id}
              type="button"
              disabled={streaming}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-[var(--ds-hover)] disabled:opacity-50"
              onClick={() => {
                setActive(profile.id);
                setOpen(false);
              }}
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium">{profile.name}</div>
                <div className="truncate text-[11px] text-[var(--ds-label-tertiary)]">{profile.model}</div>
              </div>
              {profile.id === active?.id && <AiIcon name="check" size={15} className="shrink-0 text-[var(--ds-brand)]" />}
            </button>
          ))}
          <div className="my-1 h-px bg-[var(--ds-border)]" />
          <button
            type="button"
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] hover:bg-[var(--ds-hover)]"
            onClick={() => {
              setOpen(false);
              openSettings(true);
            }}
          >
            <AiIcon name="settings" size={15} />
            管理模型…
          </button>
        </div>
      )}
    </div>
  );
}

function EmptyState() {
  const configured = useChat((s) => s.profiles.length > 0);
  const openSettings = useChat((s) => s.openSettings);
  return (
    <div className="flex min-h-full flex-col justify-center py-6" data-testid="ai-empty">
      <div className="mb-1 flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--ds-bubble)] text-[var(--ds-brand)]">
        <AiIcon name="sparkles" size={24} />
      </div>
      <div className="mt-3 text-[18px] font-semibold">今天想搭建什么电路？</div>
      <div className="mt-1 text-[13px] leading-[21px] text-[var(--ds-label-secondary)]">
        用自然语言描述实验，我会在实验台上放置器材、连好导线，并通过仿真检查读数。
      </div>
      {configured ? (
        <div className="mt-5 flex flex-col gap-2">
          {SUGGESTIONS.map((suggestion) => (
            <button key={suggestion} type="button" className="ds-chip" onClick={() => window.dispatchEvent(new CustomEvent('ai-composer-fill', { detail: suggestion }))}>
              {suggestion}
            </button>
          ))}
        </div>
      ) : (
        <div className="mt-5 rounded-2xl border border-[var(--ds-border)] p-4">
          <div className="flex items-center gap-2 text-[14px] font-medium">
            <AiIcon name="plug" size={16} className="text-[var(--ds-brand)]" />
            先接入一个 AI 模型
          </div>
          <div className="mt-1 text-[12.5px] leading-[20px] text-[var(--ds-label-secondary)]">
            支持 OpenAI Chat Completions、OpenAI Responses 与 Anthropic Messages 协议，可自定义 API 请求地址和 API Key。
          </div>
          <button type="button" className="ds-primary mt-3" onClick={() => openSettings(true)} data-testid="ai-configure">
            <AiIcon name="settings" size={15} />
            配置模型
          </button>
        </div>
      )}
    </div>
  );
}

function MessageList({ messages }: { messages: ChatMessage[] }) {
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages]);
  return (
    <div
      ref={scroller}
      className="ds-scroll min-h-0 flex-1 overflow-y-auto px-5 pt-4"
      onScroll={(event) => {
        const el = event.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
      }}
      data-testid="ai-messages"
    >
      {messages.length === 0 ? (
        <EmptyState />
      ) : (
        messages.map((message, index) =>
          message.role === 'user' ? (
            <UserView key={message.id} text={message.text} />
          ) : (
            <AssistantView key={message.id} message={message} last={index === messages.length - 1} />
          ),
        )
      )}
    </div>
  );
}

/* ---------- Panel ---------- */

export function AssistantPanel() {
  const open = useEditor((s) => s.panels.assistant);
  const togglePanel = useEditor((s) => s.togglePanel);
  const messages = useChat((s) => s.messages);
  const settingsOpen = useChat((s) => s.settingsOpen);
  const openSettings = useChat((s) => s.openSettings);
  const newConversation = useChat((s) => s.newConversation);

  return (
    <>
      <aside
        className={`ds-assistant absolute bottom-3 right-3 top-3 z-20 flex flex-col overflow-hidden rounded-2xl border border-black/[0.06] bg-white shadow-[0_8px_32px_rgba(15,23,42,0.14)] transition-[translate,opacity] ${PANEL_EASE} ${panelMotion('right', open)}`}
        style={{ width: ASSISTANT_WIDTH }}
        inert={!open}
        aria-hidden={!open}
        aria-label="AI 电路助手"
        data-testid="ai-panel"
        data-open={open}
      >
        <header className="flex h-[52px] shrink-0 items-center gap-2 border-b border-[var(--ds-border)] pl-4 pr-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--ds-brand)] text-white">
            <AiIcon name="sparkles" size={16} />
          </div>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="text-[13.5px] font-semibold">AI 电路助手</div>
            <ModelMenu />
          </div>
          <button type="button" className="ds-icon-button h-8 w-8" title="新对话" aria-label="新对话" onClick={newConversation} disabled={!messages.length} data-testid="ai-new-chat">
            <AiIcon name="newChat" size={16} />
          </button>
          <button type="button" className="ds-icon-button h-8 w-8" title="模型设置" aria-label="模型设置" onClick={() => openSettings(true)} data-testid="ai-settings">
            <AiIcon name="settings" size={16} />
          </button>
          <button type="button" className="ds-icon-button h-8 w-8" title="收起" aria-label="收起 AI 助手" onClick={() => togglePanel('assistant')}>
            <AiIcon name="x" size={16} />
          </button>
        </header>
        <MessageList messages={messages} />
        <div className="shrink-0 px-4 pb-2 pt-2">
          <Composer />
          <div className="mt-1.5 text-center text-[11px] text-[var(--ds-label-caption)]">内容由 AI 生成，请仔细甄别 · 每步修改都可撤销</div>
        </div>
      </aside>
      {settingsOpen && <SettingsDialog onClose={() => openSettings(false)} />}
    </>
  );
}
