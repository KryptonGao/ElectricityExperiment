import { useEffect, useRef, useState, type ReactNode } from 'react';
import { activeProfile, useChat } from '../../ai/chatStore';
import { isAbort, testConnection, ChatFailure } from '../../ai/client';
import { PRESETS, profileFromPreset, profileProblems, resolveEndpoint } from '../../ai/settings';
import { PROTOCOL_LABEL, type ModelProfile, type Protocol } from '../../ai/types';
import { AiIcon } from './AiIcon';

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <div className="mb-1.5 text-[12.5px] font-medium text-[var(--ds-label-secondary)]">{label}</div>
      {children}
      {hint && <div className="mt-1 text-[11.5px] leading-[17px] text-[var(--ds-label-tertiary)]">{hint}</div>}
    </label>
  );
}

function Segmented<T extends string>({ value, options, onChange, testId }: { value: T; options: { value: T; label: string }[]; onChange(v: T): void; testId?: string }) {
  return (
    <div className="flex rounded-[10px] bg-[#f2f4f7] p-0.5" role="radiogroup" data-testid={testId}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={`flex-1 rounded-lg px-2 py-1.5 text-[12px] font-medium transition ${
            value === option.value ? 'bg-white text-[var(--ds-label-primary)] shadow-sm' : 'text-[var(--ds-label-tertiary)] hover:text-[var(--ds-label-primary)]'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

type TestState = { kind: 'idle' } | { kind: 'running' } | { kind: 'ok'; text: string; ms: number } | { kind: 'error'; message: string };

function ProfileForm({ profile }: { profile: ModelProfile }) {
  const update = useChat((s) => s.updateProfile);
  const remove = useChat((s) => s.removeProfile);
  const setActive = useChat((s) => s.setActive);
  const isActive = useChat((s) => s.activeId === profile.id);
  const [showKey, setShowKey] = useState(false);
  const [test, setTest] = useState<TestState>({ kind: 'idle' });
  const abort = useRef<AbortController | null>(null);
  const set = (patch: Partial<ModelProfile>) => {
    update(profile.id, patch);
    if (test.kind !== 'running') setTest({ kind: 'idle' });
  };
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    abort.current?.abort();
    setTest({ kind: 'idle' });
  }, [profile.id]);

  const endpoint = resolveEndpoint(profile.protocol, profile.baseUrl);
  const problems = profileProblems(profile);

  const runTest = async () => {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setTest({ kind: 'running' });
    const timeout = setTimeout(() => controller.abort(), 45_000);
    try {
      const result = await testConnection(profile, controller.signal);
      setTest({ kind: 'ok', ...result });
    } catch (error) {
      if (isAbort(error) && abort.current !== controller) return;
      setTest({ kind: 'error', message: error instanceof ChatFailure ? error.message : isAbort(error) ? '请求超时' : String(error) });
    } finally {
      clearTimeout(timeout);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="ds-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
        <div className="grid grid-cols-2 gap-3">
          <Field label="显示名称">
            <input className="ds-field" value={profile.name} onChange={(e) => set({ name: e.target.value })} data-testid="ai-profile-name" />
          </Field>
          <Field label="模型">
            <input className="ds-field" value={profile.model} placeholder="例如 gpt-5.1、claude-sonnet-5-5" onChange={(e) => set({ model: e.target.value.trim() })} data-testid="ai-profile-model" />
          </Field>
        </div>

        <Field label="接口协议">
          <Segmented<Protocol>
            value={profile.protocol}
            onChange={(protocol) => set({ protocol })}
            options={(Object.keys(PROTOCOL_LABEL) as Protocol[]).map((value) => ({ value, label: PROTOCOL_LABEL[value] }))}
            testId="ai-profile-protocol"
          />
        </Field>

        <Field
          label="API 请求地址"
          hint={
            endpoint ? (
              <>
                实际请求：<span className="break-all font-mono text-[var(--ds-label-secondary)]">{endpoint}</span>
              </>
            ) : (
              '填写服务的基础地址（如 https://api.openai.com/v1），或完整的接口地址。'
            )
          }
        >
          <input
            className="ds-field font-mono"
            value={profile.baseUrl}
            placeholder={profile.protocol === 'anthropic' ? 'https://api.anthropic.com' : 'https://api.openai.com/v1'}
            onChange={(e) => set({ baseUrl: e.target.value.trim() })}
            spellCheck={false}
            data-testid="ai-profile-url"
          />
        </Field>

        <Field label="API Key" hint="只保存在本浏览器（localStorage），请求直接从浏览器发往上面的地址。本地服务可留空。">
          <div className="relative">
            <input
              className="ds-field pr-10 font-mono"
              type={showKey ? 'text' : 'password'}
              value={profile.apiKey}
              placeholder={profile.protocol === 'anthropic' ? 'sk-ant-…' : 'sk-…'}
              onChange={(e) => set({ apiKey: e.target.value.trim() })}
              autoComplete="off"
              spellCheck={false}
              data-testid="ai-profile-key"
            />
            <button
              type="button"
              className="absolute right-1 top-1 ds-icon-button"
              onClick={() => setShowKey(!showKey)}
              aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
              title={showKey ? '隐藏' : '显示'}
            >
              <AiIcon name={showKey ? 'eyeOff' : 'eye'} size={15} />
            </button>
          </div>
        </Field>

        <div className="rounded-2xl bg-[#f7f8fa] p-4">
          <div className="mb-3 text-[12.5px] font-semibold text-[var(--ds-label-secondary)]">深度思考（输入框中开启“深度思考”时生效）</div>
          {profile.protocol === 'openai-chat' && (
            <Field
              label="思考参数"
              hint="不同服务开启推理的方式不同：OpenAI 使用 reasoning_effort；DeepSeek、智谱等使用 thinking.type；通义千问使用 enable_thinking。"
            >
              <select className="ds-field" value={profile.chatThinkingStyle} onChange={(e) => set({ chatThinkingStyle: e.target.value as ModelProfile['chatThinkingStyle'] })}>
                <option value="reasoning_effort">reasoning_effort（OpenAI）</option>
                <option value="thinking_type">thinking: {'{type}'}（DeepSeek / 智谱）</option>
                <option value="enable_thinking">enable_thinking（通义千问）</option>
                <option value="none">不发送（模型自行决定）</option>
              </select>
            </Field>
          )}
          {profile.protocol === 'anthropic' && (
            <Field label="思考方式" hint="自适应思考适用于较新的 Claude 模型；旧模型请选择固定预算。">
              <Segmented
                value={profile.anthropicThinking}
                onChange={(anthropicThinking) => set({ anthropicThinking })}
                options={[
                  { value: 'adaptive', label: '自适应 (adaptive)' },
                  { value: 'budget', label: '固定预算 (budget_tokens)' },
                ]}
              />
            </Field>
          )}
          {(profile.protocol === 'openai-responses' || (profile.protocol === 'openai-chat' && profile.chatThinkingStyle === 'reasoning_effort')) && (
            <div className={profile.protocol === 'openai-chat' ? 'mt-3' : ''}>
              <Field
                label="推理强度"
                hint={
                  <>
                    原样作为 {profile.protocol === 'openai-chat' ? <code>reasoning_effort</code> : <code>reasoning.effort</code>} 发送，取值以模型文档为准（如 none、minimal、low、medium、high、xhigh）；留空则不发送。
                  </>
                }
              >
                <input
                  className="ds-field font-mono"
                  value={profile.reasoningEffort}
                  placeholder="例如 medium"
                  list="ai-effort-options"
                  onChange={(e) => set({ reasoningEffort: e.target.value })}
                  spellCheck={false}
                  data-testid="ai-profile-effort"
                />
                <datalist id="ai-effort-options">
                  {['none', 'minimal', 'low', 'medium', 'high', 'xhigh'].map((value) => (
                    <option key={value} value={value} />
                  ))}
                </datalist>
              </Field>
            </div>
          )}
          {profile.protocol === 'anthropic' && profile.anthropicThinking === 'budget' && (
            <div className="mt-3">
              <Field label="思考预算 tokens">
                <input className="ds-field" type="number" min={1024} step={512} value={profile.thinkingBudget} onChange={(e) => set({ thinkingBudget: Math.max(1024, Number(e.target.value) || 1024) })} />
              </Field>
            </div>
          )}
        </div>

        <details className="group rounded-2xl border border-[var(--ds-border)] px-4 py-3">
          <summary className="cursor-pointer select-none text-[12.5px] font-semibold text-[var(--ds-label-secondary)]">高级选项</summary>
          <div className="mt-3 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="温度（留空 = 默认）">
                <input
                  className="ds-field"
                  type="number"
                  min={0}
                  max={2}
                  step={0.1}
                  value={profile.temperature ?? ''}
                  onChange={(e) => set({ temperature: e.target.value === '' ? null : Math.min(2, Math.max(0, Number(e.target.value))) })}
                />
              </Field>
            </div>
            <Field label="额外请求头（JSON）" hint='例如 {"HTTP-Referer": "https://example.com"}，会覆盖同名的默认请求头。'>
              <textarea className="ds-field" rows={3} value={profile.extraHeaders} onChange={(e) => set({ extraHeaders: e.target.value })} spellCheck={false} />
            </Field>
          </div>
        </details>
      </div>

      <footer className="flex shrink-0 items-center gap-2 border-t border-[var(--ds-border)] px-6 py-3">
        <button type="button" className="ds-secondary" onClick={runTest} disabled={problems.length > 0 || test.kind === 'running'} data-testid="ai-test">
          <AiIcon name="plug" size={15} />
          {test.kind === 'running' ? '测试中…' : '测试连接'}
        </button>
        <div className="min-w-0 flex-1 text-[12px] leading-[17px]" data-testid="ai-test-result">
          {problems.length > 0 && <span className="text-[var(--ds-label-tertiary)]">{problems[0]}</span>}
          {problems.length === 0 && test.kind === 'ok' && (
            <span className="text-emerald-600">
              连接成功（{test.ms} ms）：{test.text.slice(0, 60)}
            </span>
          )}
          {problems.length === 0 && test.kind === 'error' && <span className="text-[var(--ds-error)]">{test.message}</span>}
        </div>
        <button type="button" className="ds-icon-button h-[34px] px-2 text-[12.5px] hover:!text-[var(--ds-error)]" onClick={() => confirm(`删除模型「${profile.name}」？`) && remove(profile.id)}>
          <AiIcon name="trash" size={15} />
          删除
        </button>
        {isActive ? (
          <span className="flex h-[34px] items-center gap-1 px-2 text-[12.5px] font-medium text-[var(--ds-brand-text)]">
            <AiIcon name="check" size={15} />
            当前使用
          </span>
        ) : (
          <button type="button" className="ds-primary" onClick={() => setActive(profile.id)}>
            设为当前
          </button>
        )}
      </footer>
    </div>
  );
}

export function SettingsDialog({ onClose }: { onClose(): void }) {
  const profiles = useChat((s) => s.profiles);
  const active = useChat((s) => activeProfile(s));
  const addProfile = useChat((s) => s.addProfile);
  const [selectedId, setSelectedId] = useState<string | null>(active?.id ?? profiles[0]?.id ?? null);
  const [adding, setAdding] = useState(profiles.length === 0);
  const selected = profiles.find((profile) => profile.id === selectedId) ?? null;

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (selectedId && !profiles.some((profile) => profile.id === selectedId)) {
      setSelectedId(profiles[0]?.id ?? null);
      if (!profiles.length) setAdding(true);
    }
  }, [profiles, selectedId]);

  return (
    <div className="ds-assistant fixed inset-0 z-50 flex items-center justify-center bg-slate-900/30 p-6 backdrop-blur-[2px]" onPointerDown={(e) => e.target === e.currentTarget && onClose()} data-testid="ai-settings-dialog">
      <div className="flex h-[min(640px,100%)] w-[min(860px,100%)] overflow-hidden rounded-[20px] bg-white shadow-[var(--ds-shadow)]" role="dialog" aria-modal="true" aria-label="模型设置">
        <nav className="flex w-[230px] shrink-0 flex-col border-r border-[var(--ds-border)] bg-[#fafbfc]">
          <div className="px-5 pb-2 pt-5">
            <div className="text-[15px] font-semibold">模型设置</div>
            <div className="mt-0.5 text-[11.5px] text-[var(--ds-label-tertiary)]">接入你自己的 AI 模型</div>
          </div>
          <div className="ds-scroll min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 py-1">
            {profiles.map((profile) => (
              <button
                key={profile.id}
                type="button"
                onClick={() => {
                  setSelectedId(profile.id);
                  setAdding(false);
                }}
                className={`flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left transition ${
                  !adding && profile.id === selectedId ? 'bg-[var(--ds-bubble)]' : 'hover:bg-[var(--ds-hover)]'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium">{profile.name || '未命名'}</div>
                  <div className="truncate text-[11px] text-[var(--ds-label-tertiary)]">
                    {PROTOCOL_LABEL[profile.protocol].replace('OpenAI ', '')} · {profile.model || '未填写模型'}
                  </div>
                </div>
                {profile.id === active?.id && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--ds-brand)]" title="当前使用" />}
              </button>
            ))}
          </div>
          <div className="p-3">
            <button type="button" className={`ds-secondary w-full justify-center ${adding ? '!border-[var(--ds-toggle-border)] !bg-[var(--ds-toggle-fill)] !text-[var(--ds-brand-text)]' : ''}`} onClick={() => setAdding(true)} data-testid="ai-add-profile">
              <AiIcon name="plus" size={15} />
              添加模型
            </button>
          </div>
        </nav>

        <section className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-14 shrink-0 items-center gap-3 border-b border-[var(--ds-border)] pl-6 pr-3">
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-semibold">{adding || !selected ? '选择服务类型' : selected.name || '未命名'}</div>
              <div className="truncate text-[11.5px] text-[var(--ds-label-tertiary)]">
                {adding || !selected ? '之后可以修改地址、协议和模型。' : `${PROTOCOL_LABEL[selected.protocol]} · ${selected.model || '未填写模型'}`}
              </div>
            </div>
            <button type="button" className="ds-icon-button h-8 w-8" onClick={onClose} aria-label="关闭">
              <AiIcon name="x" size={17} />
            </button>
          </header>
          {adding || !selected ? (
            <div className="ds-scroll overflow-y-auto px-6 py-5">
              <div className="grid grid-cols-2 gap-2.5">
                {PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`ai-preset-${preset.id}`}
                    className="rounded-2xl border border-[var(--ds-border)] px-4 py-3 text-left transition hover:border-[var(--ds-toggle-border)] hover:bg-[var(--ds-toggle-fill)]"
                    onClick={() => {
                      const profile = profileFromPreset(preset);
                      addProfile(profile);
                      setSelectedId(profile.id);
                      setAdding(false);
                    }}
                  >
                    <div className="text-[13.5px] font-medium">{preset.label}</div>
                    <div className="mt-0.5 text-[11.5px] text-[var(--ds-label-tertiary)]">{preset.hint}</div>
                  </button>
                ))}
              </div>
              <div className="mt-5 rounded-xl bg-[#f7f8fa] px-4 py-3 text-[12px] leading-[19px] text-[var(--ds-label-secondary)]">
                浏览器会直接请求你填写的地址。若服务不允许跨域（CORS），请改用支持浏览器访问的代理地址。
              </div>
            </div>
          ) : (
            <ProfileForm key={selected.id} profile={selected} />
          )}
        </section>
      </div>
    </div>
  );
}
