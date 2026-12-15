import { create } from 'zustand';
import type { CircuitDoc } from '../circuit/types';
import { useEditor } from '../store/editorStore';
import { canvasApi } from '../ui/canvas/Canvas';
import { runAgent } from './agent';
import type { CircuitWorkspace } from './circuitTools';
import { ChatFailure, isAbort } from './client';
import { loadSettings, storeSettings, type AssistantSettings } from './settings';
import { snapshotStep } from './stepBuilder';
import { buildSystemPrompt } from './systemPrompt';
import type { AssistantMessage, ChatMessage, ModelProfile, UserMessage } from './types';

const CHAT_STORAGE_KEY = 'electricity-lab:ai-chat';
const MAX_STORED_MESSAGES = 80;

function messageId(prefix: string) {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Strips bulky provider data that is only needed while a turn is running. */
function persistable(messages: ChatMessage[]): ChatMessage[] {
  return messages.slice(-MAX_STORED_MESSAGES).map((message) =>
    message.role === 'user'
      ? message
      : { ...message, steps: message.steps.map(({ reasoningItems: _items, reasoningContent: _content, ...step }) => step) },
  );
}

function loadMessages(): ChatMessage[] {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(CHAT_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((m): m is ChatMessage => typeof m === 'object' && m !== null && (m.role === 'user' || (m.role === 'assistant' && Array.isArray(m.steps))))
      .map((m) => (m.role === 'assistant' && m.status === 'streaming' ? { ...m, status: 'stopped' } : m));
  } catch {
    return [];
  }
}

function storeMessages(messages: ChatMessage[]) {
  try {
    localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(persistable(messages)));
  } catch {
    /* storage full or unavailable: the conversation lasts for this session */
  }
}

interface ChatState extends AssistantSettings {
  messages: ChatMessage[];
  streaming: boolean;
  settingsOpen: boolean;
  /** Circuit before each assistant turn that changed it, for "restore" (memory only). */
  circuitBefore: Record<string, CircuitDoc>;

  send(text: string): void;
  stop(): void;
  regenerate(): void;
  newConversation(): void;
  restoreCircuit(messageId: string): void;

  openSettings(open: boolean): void;
  addProfile(profile: ModelProfile): void;
  updateProfile(id: string, patch: Partial<ModelProfile>): void;
  removeProfile(id: string): void;
  setActive(id: string): void;
  setDeepThink(on: boolean): void;
}

let controller: AbortController | null = null;

const editorWorkspace: CircuitWorkspace = {
  getDoc: () => useEditor.getState().doc,
  commit: (doc) => useEditor.getState().applyDoc(doc),
};

export function activeProfile(state: Pick<AssistantSettings, 'profiles' | 'activeId'>): ModelProfile | undefined {
  return state.profiles.find((profile) => profile.id === state.activeId);
}

export const useChat = create<ChatState>((set, get) => {
  const saveSettings = () => {
    const { profiles, activeId, deepThink } = get();
    storeSettings({ profiles, activeId, deepThink });
  };

  /** Runs the agent for the conversation that ends with a user message. */
  const respond = async () => {
    const profile = activeProfile(get());
    if (!profile) {
      set({ settingsOpen: true });
      return;
    }
    const history = get().messages;
    const message: AssistantMessage = {
      id: messageId('a'),
      role: 'assistant',
      steps: [],
      status: 'streaming',
      createdAt: Date.now(),
      modelLabel: profile.name || profile.model,
    };
    const docBefore = useEditor.getState().doc;
    controller = new AbortController();
    const signal = controller.signal;
    set({ messages: [...history, { ...message }], streaming: true });

    let frame = 0;
    const publish = () => {
      frame = 0;
      const copy: AssistantMessage = { ...message, steps: message.steps.map(snapshotStep) };
      set({ messages: [...history, copy] });
    };
    const schedule = () => {
      if (frame) return;
      frame = typeof requestAnimationFrame === 'function' && !document.hidden ? requestAnimationFrame(publish) : (setTimeout(publish, 16) as unknown as number);
    };

    try {
      await runAgent({
        profile,
        thinking: get().deepThink,
        history,
        message,
        workspace: editorWorkspace,
        system: () => buildSystemPrompt(useEditor.getState().doc, useEditor.getState().experiment.name),
        signal,
        onUpdate: schedule,
        onToolResult: (outcome) => {
          if (outcome.added) requestAnimationFrame(() => canvasApi.fit());
        },
      });
      message.status = 'done';
    } catch (error) {
      if (isAbort(error) || signal.aborted) message.status = 'stopped';
      else {
        message.status = 'error';
        message.error = error instanceof ChatFailure ? error.info : { kind: 'protocol', message: error instanceof Error ? error.message : String(error) };
      }
    } finally {
      if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
      message.finishedAt = Date.now();
      if (controller?.signal === signal) controller = null;
      publish();
      const circuitBefore = message.changedCircuit ? { ...get().circuitBefore, [message.id]: docBefore } : get().circuitBefore;
      set({ streaming: false, circuitBefore });
      storeMessages(get().messages);
    }
  };

  const initial = loadSettings();
  return {
    ...initial,
    messages: loadMessages(),
    streaming: false,
    settingsOpen: false,
    circuitBefore: {},

    send(text) {
      const trimmed = text.trim();
      if (!trimmed || get().streaming) return;
      if (!activeProfile(get())) {
        set({ settingsOpen: true });
        return;
      }
      const user: UserMessage = { id: messageId('u'), role: 'user', text: trimmed, createdAt: Date.now() };
      set({ messages: [...get().messages, user] });
      void respond();
    },
    stop() {
      controller?.abort();
    },
    regenerate() {
      if (get().streaming) return;
      const messages = get().messages;
      const lastUser = messages.map((m) => m.role).lastIndexOf('user');
      if (lastUser === -1) return;
      set({ messages: messages.slice(0, lastUser + 1) });
      void respond();
    },
    newConversation() {
      controller?.abort();
      set({ messages: [], circuitBefore: {} });
      storeMessages([]);
    },
    restoreCircuit(id) {
      const doc = get().circuitBefore[id];
      if (!doc) return;
      useEditor.getState().applyDoc(doc);
      requestAnimationFrame(() => canvasApi.fit());
    },

    openSettings(open) {
      set({ settingsOpen: open });
    },
    addProfile(profile) {
      set({ profiles: [...get().profiles, profile], activeId: get().activeId ?? profile.id });
      saveSettings();
    },
    updateProfile(id, patch) {
      set({ profiles: get().profiles.map((profile) => (profile.id === id ? { ...profile, ...patch } : profile)) });
      saveSettings();
    },
    removeProfile(id) {
      const profiles = get().profiles.filter((profile) => profile.id !== id);
      set({ profiles, activeId: get().activeId === id ? profiles[0]?.id ?? null : get().activeId });
      saveSettings();
    },
    setActive(id) {
      set({ activeId: id });
      saveSettings();
    },
    setDeepThink(deepThink) {
      set({ deepThink });
      saveSettings();
    },
  };
});
