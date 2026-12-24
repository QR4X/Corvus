import { create } from "zustand";
import type { AIToolStep, AskQuestion } from "../agent/types";
import type { TraceItem } from "../core/trace";
import type { MessageAttachment } from "../providers/base";

type MessageType = "user" | "ai-response" | "ai-comment" | "ai-options";

export type AIErrorCode =
  | "no-key"
  | "invalid-key"
  | "rate-limit"
  | "network"
  | "billing"
  | "context-overflow"
  | "unknown";

export interface PendingAsk {
  id: string;
  chatId: string | null;
  questions: AskQuestion[];
}

interface BaseMessage {
  id: string;
  type: MessageType;
  timestamp: number;
}

export interface UserMessage extends BaseMessage {
  type: "user";
  content: string;

  attachments?: MessageAttachment[];
}

export interface AIResponseMessage extends BaseMessage {
  type: "ai-response";
  content: string;

  reaction?: "like" | "dislike" | null;

  isError?: boolean;

  errorCode?: AIErrorCode;

  agentSteps?: AIToolStep[];

  truncated?: boolean;

  reasoning?: string;

  trace?: TraceItem[];

  variants?: string[];
  variantIndex?: number;
}

export interface ActivityMeta {
  phase: "pending" | "done" | "failed";

  toolName?: string;
  toolArguments?: Record<string, unknown>;

  iconPending: string;

  iconDone?: string;

  iconFailed?: string;

  pendingText: string;

  doneText?: string;

  failedText?: string;

  detail?: string;

  placeholder?: "image";

  undoId?: string;

  undone?: boolean;
}

interface AICommentMessage extends BaseMessage {
  type: "ai-comment";
  content: string;

  activity?: ActivityMeta;

  thought?: string;

  steer?: string;
}

interface AIOptionsMessage extends BaseMessage {
  type: "ai-options";
  prompt: string;
  options: string[];
  selectedIndex?: number;
}

export type ChatMessage =
  | UserMessage
  | AIResponseMessage
  | AICommentMessage
  | AIOptionsMessage;

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown
  ? Omit<T, K>
  : never;

type NewMessageInput = DistributiveOmit<ChatMessage, "id" | "timestamp">;

export interface BackgroundRun {
  chatId: string;

  scrollTop: number;
  title: string;
  mode: string;
  provider: string;
  model: string;
  effort: string;
  persona?: string;
  instructions?: string;
  starred?: boolean;
  vault?: boolean | null;
  messages: ChatMessage[];
  tokensIn: number;
  tokensOut: number;
}

export interface RunningChatState {
  streamingMessageId: string | null;
}

interface ChatState {
  messages: ChatMessage[];
  isLoading: boolean;
  isVoiceActive: boolean;

  loadingChat: boolean;

  tokensIn: number;
  tokensOut: number;

  lastPromptTokens: number;

  streamingMessageId: string | null;

  streamStartedAt: number | null;

  streamTokens: number;

  tokensPerSec: number;

  sessionProvider: string | null;
  sessionModel: string | null;
  sessionMode: string | null;

  sessionPersona: string;

  sessionInstructions: string;

  currentChatId: string | null;

  currentChatTitle: string;

  drafts: Record<string, string>;

  attachments: MessageAttachment[];

  queuedByChat: Record<string, string[]>;

  backgrounds: Record<string, BackgroundRun>;

  runningChats: Record<string, RunningChatState>;

  viewScrollTop: number;
  viewChatId: string | null;

  resumeScroll: number | null;
  resumeMessageId: string | null;

  waitingChatIds: Record<string, true>;

  pendingAsks: Record<string, PendingAsk>;

  corvusVisible: boolean;

  activeScreen: string;

  currentChatStarred: boolean;
  getChatMessages: (chatId?: string | null) => ChatMessage[];
  addMessage: (msg: NewMessageInput, chatId?: string | null) => string;
  removeMessage: (id: string) => void;
  appendToMessage: (id: string, text: string, chatId?: string | null) => void;
  appendReasoning: (id: string, text: string, chatId?: string | null) => void;
  appendThought: (id: string, text: string, chatId?: string | null) => void;

  updateActivity: (
    id: string,
    patch: Partial<ActivityMeta>,
    contentPatch?: string,
    chatId?: string | null
  ) => void;

  markUndone: (id: string) => void;

  setReaction: (id: string, reaction: "like" | "dislike" | null) => void;

  setAgentSteps: (id: string, steps: AIToolStep[], chatId?: string | null) => void;

  setTruncated: (id: string, truncated: boolean, chatId?: string | null) => void;

  beginVariant: (id: string) => void;

  syncVariant: (id: string) => void;

  discardEmptyVariant: (id: string) => void;

  navigateVariant: (id: string, dir: number) => void;
  selectOption: (messageId: string, optionIndex: number) => void;
  clearMessages: () => void;
  setLoading: (loading: boolean) => void;
  setVoiceActive: (active: boolean) => void;

  startTurn: (chatId: string) => void;

  endTurn: (chatId: string) => void;

  setWaitingChat: (chatId: string | null, waiting: boolean) => void;

  setPendingAsk: (ask: PendingAsk) => void;

  clearPendingAsk: (id: string) => void;

  setCorvusVisible: (visible: boolean) => void;

  setActiveScreen: (screen: string) => void;

  setResume: (p: { scroll?: number | null; messageId?: string | null }) => void;

  detachTurn: (run: BackgroundRun) => void;

  attachTurn: (chatId: string) => BackgroundRun | null;

  dropBackground: (chatId: string) => void;
  setLoadingChat: (loading: boolean) => void;
  addUsage: (input: number, output: number, chatId?: string | null) => void;
  resetUsage: () => void;
  setStreamingMessageId: (id: string | null, chatId?: string | null) => void;

  startStreamTimer: (chatId?: string | null) => void;

  tickStreamTokens: (chunk: string, chatId?: string | null) => void;

  endStreamTimer: (chatId?: string | null) => void;
  lockSession: (provider: string, model: string, mode?: string) => void;
  unlockSession: () => void;
  setSessionMode: (mode: string) => void;

  setSessionPersona: (persona: string) => void;
  setSessionInstructions: (instructions: string) => void;
  setCurrentChatId: (id: string | null) => void;
  setCurrentChatTitle: (title: string) => void;
  setCurrentChatStarred: (starred: boolean) => void;

  setMessages: (msgs: ChatMessage[]) => void;

  newChat: () => void;

  setDraft: (key: string, text: string) => void;
  pushQueued: (text: string, chatId?: string | null) => void;
  removeQueued: (index: number, chatId?: string | null) => void;
  clearQueued: (chatId?: string | null) => void;
  drainQueued: (chatId?: string | null) => string[];
  addAttachment: (att: MessageAttachment) => void;
  removeAttachment: (index: number) => void;
  setAttachments: (atts: MessageAttachment[]) => void;
}

function makeId(): string {

  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function writeToChat(
  state: ChatState,
  chatId: string | null | undefined,
  update: (msgs: ChatMessage[]) => ChatMessage[]
): Partial<ChatState> {
  if (chatId) {
    const bg = state.backgrounds[chatId];
    if (bg) {
      return {
        backgrounds: {
          ...state.backgrounds,
          [chatId]: { ...bg, messages: update(bg.messages) },
        },
      };
    }
    if (state.currentChatId !== chatId) return {};
    return { messages: update(state.messages) };
  }
  return { messages: update(state.messages) };
}

const BASE_RESET = {
  messages: [] as ChatMessage[],
  attachments: [] as MessageAttachment[],
  isLoading: false,
  tokensIn: 0,
  tokensOut: 0,
  lastPromptTokens: 0,
  streamingMessageId: null as string | null,
  sessionProvider: null as string | null,
  sessionModel: null as string | null,
  sessionMode: null as string | null,
  sessionPersona: "",
  sessionInstructions: "",
} as const;

export const NEW_CHAT_DRAFT = "__new__";

export const EMPTY_QUEUED: readonly string[] = [];

function queueKey(state: ChatState, chatId?: string | null): string {
  return chatId ?? state.currentChatId ?? NEW_CHAT_DRAFT;
}

export const useChatStore = create<ChatState>((set, get) => ({
  messages: [],
  drafts: {},
  attachments: [],
  queuedByChat: {},
  isLoading: false,
  isVoiceActive: false,
  loadingChat: false,
  tokensIn: 0,
  tokensOut: 0,
  lastPromptTokens: 0,
  streamingMessageId: null,
  streamStartedAt: null,
  streamTokens: 0,
  tokensPerSec: 0,
  sessionProvider: null,
  sessionModel: null,
  sessionMode: null,
  sessionPersona: "",
  sessionInstructions: "",
  currentChatId: null,
  backgrounds: {},
  runningChats: {},
  viewScrollTop: 0,
  viewChatId: null,
  resumeScroll: null,
  resumeMessageId: null,
  waitingChatIds: {},
  pendingAsks: {},
  corvusVisible: false,
  activeScreen: "chat",
  currentChatTitle: "",
  currentChatStarred: false,
  getChatMessages: (chatId) => {
    const state = get();
    if (chatId) {
      const bg = state.backgrounds[chatId];
      if (bg) return bg.messages;
      if (state.currentChatId !== chatId) return [];
    }
    return state.messages;
  },
  addMessage: (msg, chatId) => {
    const id = makeId();
    set((state) =>
      writeToChat(state, chatId, (ms) => [
        ...ms,
        { ...msg, id, timestamp: Date.now() },
      ])
    );
    return id;
  },
  removeMessage: (id) =>
    set((state) => ({
      messages: state.messages.filter((m) => m.id !== id),
    })),

  appendToMessage: (id, text, chatId) =>
    set((state) =>
      writeToChat(state, chatId, (ms) =>
        ms.map((m) => {
          if (m.id !== id) return m;
          if (m.type === "ai-options") return m;
          return { ...m, content: m.content + text };
        })
      )
    ),

  appendReasoning: (id, text, chatId) =>
    set((state) =>
      writeToChat(state, chatId, (ms) =>
        ms.map((m) =>
          m.id === id && m.type === "ai-response"
            ? { ...m, reasoning: (m.reasoning ?? "") + text }
            : m
        )
      )
    ),
  appendThought: (id, text, chatId) =>
    set((state) =>
      writeToChat(state, chatId, (ms) =>
        ms.map((m) =>
          m.id === id && m.type === "ai-comment"
            ? { ...m, thought: (m.thought ?? "") + text }
            : m
        )
      )
    ),
  markUndone: (id) =>
    set((state) => {
      const markAll = (ms: ChatMessage[]) =>
        ms.map((m) =>
          m.id === id && m.type === "ai-comment" && m.activity
            ? { ...m, activity: { ...m.activity, undone: true } }
            : m
        );
      const bgKeys = Object.keys(state.backgrounds);
      if (bgKeys.length === 0) {
        return { messages: markAll(state.messages) };
      }
      const nextBackgrounds: Record<string, BackgroundRun> = {};
      for (const k of bgKeys) {
        const bg = state.backgrounds[k];
        nextBackgrounds[k] = { ...bg, messages: markAll(bg.messages) };
      }
      return {
        messages: markAll(state.messages),
        backgrounds: nextBackgrounds,
      };
    }),

  updateActivity: (id, patch, contentPatch, chatId) =>
    set((state) =>
      writeToChat(state, chatId, (ms) =>
        ms.map((m) => {
          if (m.id !== id) return m;
          if (m.type !== "ai-comment") return m;
          if (!m.activity) return m;
          return {
            ...m,
            activity: { ...m.activity, ...patch },
            ...(contentPatch !== undefined ? { content: contentPatch } : {}),
          };
        })
      )
    ),
  setReaction: (id, reaction) =>
    set((state) => ({
      messages: state.messages.map((m) => {
        if (m.id !== id) return m;
        if (m.type !== "ai-response") return m;
        return { ...m, reaction };
      }),
    })),
  setAgentSteps: (id, steps, chatId) =>
    set((state) =>
      writeToChat(state, chatId, (ms) =>
        ms.map((m) =>
          m.id === id && m.type === "ai-response"
            ? { ...m, agentSteps: steps }
            : m
        )
      )
    ),
  setTruncated: (id, truncated, chatId) =>
    set((state) =>
      writeToChat(state, chatId, (ms) =>
        ms.map((m) =>
          m.id === id && m.type === "ai-response" ? { ...m, truncated } : m
        )
      )
    ),
  beginVariant: (id) =>
    set((state) => ({
      messages: state.messages.map((m) => {
        if (m.id !== id || m.type !== "ai-response") return m;

        const variants =
          m.variants && m.variants.length > 0 ? m.variants : [m.content];
        return {
          ...m,
          variants: [...variants, ""],
          variantIndex: variants.length,
          content: "",
          truncated: false,
        };
      }),
    })),

  discardEmptyVariant: (id) =>
    set((state) => ({
      messages: state.messages.map((m) => {
        if (m.id !== id || m.type !== "ai-response" || !m.variants) return m;
        if (m.content.trim() !== "") return m;
        const cur = m.variantIndex ?? m.variants.length - 1;
        const variants = m.variants.filter((_, i) => i !== cur);
        if (variants.length === 0) return m;
        const idx = Math.min(Math.max(0, cur - 1), variants.length - 1);
        if (variants.length === 1) {
          return {
            ...m,
            content: variants[0],
            variants: undefined,
            variantIndex: undefined,
          };
        }
        return { ...m, content: variants[idx], variants, variantIndex: idx };
      }),
    })),
  syncVariant: (id) =>
    set((state) => ({
      messages: state.messages.map((m) => {
        if (m.id !== id || m.type !== "ai-response") return m;
        if (!m.variants || m.variantIndex === undefined) return m;
        const variants = [...m.variants];
        variants[m.variantIndex] = m.content;
        return { ...m, variants };
      }),
    })),
  navigateVariant: (id, dir) =>
    set((state) => ({
      messages: state.messages.map((m) => {
        if (m.id !== id || m.type !== "ai-response" || !m.variants) return m;
        const n = m.variants.length;
        const current = m.variantIndex ?? n - 1;
        let i = current + dir;
        if (i < 0) i = 0;
        if (i > n - 1) i = n - 1;

        const variants = [...m.variants];
        variants[current] = m.content;
        return { ...m, variants, variantIndex: i, content: variants[i] };
      }),
    })),
  selectOption: (messageId, optionIndex) =>
    set((state) => ({
      messages: state.messages.map((m) =>
        m.id === messageId && m.type === "ai-options"
          ? { ...m, selectedIndex: optionIndex }
          : m
      ),
    })),
  clearMessages: () =>
    set((state) => {
      const hasBg = Object.keys(state.backgrounds).length > 0;
      const hasRunning = Object.keys(state.runningChats).length > 0;
      return hasBg || hasRunning
        ? {
            ...BASE_RESET,
            isLoading: state.isLoading || hasRunning,
          }
        : { ...BASE_RESET };
    }),
  setLoading: (loading) => set({ isLoading: loading }),
  setVoiceActive: (active) => set({ isVoiceActive: active }),
  startTurn: (chatId) =>
    set((state) => ({
      runningChats: {
        ...state.runningChats,
        [chatId]: state.runningChats[chatId] ?? { streamingMessageId: null },
      },
      isLoading: true,
    })),
  endTurn: (chatId) =>
    set((state) => {
      if (!(chatId in state.runningChats)) return state;
      const runningChats = { ...state.runningChats };
      delete runningChats[chatId];
      const anyRunning = Object.keys(runningChats).length > 0;
      return {
        runningChats,
        isLoading: anyRunning,
        ...(state.currentChatId === chatId ? { streamingMessageId: null } : {}),
      };
    }),
  setWaitingChat: (chatId, waiting) =>
    set((state) => {
      if (!chatId) return state;
      if (waiting) {
        if (state.waitingChatIds[chatId]) return state;
        return { waitingChatIds: { ...state.waitingChatIds, [chatId]: true } };
      }
      if (!state.waitingChatIds[chatId]) return state;
      const waitingChatIds = { ...state.waitingChatIds };
      delete waitingChatIds[chatId];
      return { waitingChatIds };
    }),
  setPendingAsk: (ask) =>
    set((state) => ({
      pendingAsks: { ...state.pendingAsks, [ask.id]: ask },
    })),
  clearPendingAsk: (id) =>
    set((state) => {
      if (!(id in state.pendingAsks)) return state;
      const pendingAsks = { ...state.pendingAsks };
      delete pendingAsks[id];
      return { pendingAsks };
    }),
  setCorvusVisible: (visible) => set({ corvusVisible: visible }),
  setActiveScreen: (screen) => set({ activeScreen: screen }),
  setResume: (p) =>
    set({
      resumeScroll: p.scroll ?? null,
      resumeMessageId: p.messageId ?? null,
    }),
  detachTurn: (run) =>
    set((state) => ({
      backgrounds: { ...state.backgrounds, [run.chatId]: run },
    })),
  attachTurn: (chatId) => {
    const bg: BackgroundRun | null = get().backgrounds[chatId] ?? null;
    if (bg) {
      set((state) => {
        const backgrounds = { ...state.backgrounds };
        delete backgrounds[chatId];
        return { backgrounds };
      });
    }
    return bg;
  },
  dropBackground: (chatId) =>
    set((state) => {
      if (!(chatId in state.backgrounds)) return state;
      const backgrounds = { ...state.backgrounds };
      delete backgrounds[chatId];
      return { backgrounds };
    }),
  setLoadingChat: (loading) => set({ loadingChat: loading }),

  addUsage: (input, output, chatId) =>
    set((state) => {
      if (chatId) {
        const bg = state.backgrounds[chatId];
        if (bg) {
          return {
            backgrounds: {
              ...state.backgrounds,
              [chatId]: {
                ...bg,
                tokensIn: bg.tokensIn + input,
                tokensOut: bg.tokensOut + output,
              },
            },
          };
        }
        if (state.currentChatId !== chatId) return state;
      }
      return {
        tokensIn: state.tokensIn + input,
        tokensOut: state.tokensOut + output,
        lastPromptTokens: input > 0 ? input : state.lastPromptTokens,
      };
    }),
  resetUsage: () => set({ tokensIn: 0, tokensOut: 0, lastPromptTokens: 0 }),
  setStreamingMessageId: (id, chatId) =>
    set((state) => {
      const targetId = chatId ?? state.currentChatId;
      const runningChats =
        targetId && targetId in state.runningChats
          ? {
              ...state.runningChats,
              [targetId]: { streamingMessageId: id },
            }
          : state.runningChats;
      const isForeground = !chatId || state.currentChatId === chatId;
      return {
        runningChats,
        ...(isForeground ? { streamingMessageId: id } : {}),
      };
    }),
  startStreamTimer: (chatId) =>
    set((state) => {
      if (chatId && state.currentChatId !== chatId) return state;
      return { streamStartedAt: Date.now(), streamTokens: 0, tokensPerSec: 0 };
    }),
  tickStreamTokens: (chunk, chatId) =>
    set((state) => {
      if (chatId && state.currentChatId !== chatId) return state;
      if (state.streamStartedAt === null) {
        const now = Date.now();
        const approx = Math.max(1, Math.ceil(chunk.length / 3.5));
        return {
          streamStartedAt: now,
          streamTokens: approx,
          tokensPerSec: 0,
        };
      }
      const approx = Math.ceil(chunk.length / 3.5);
      const newTokens = state.streamTokens + approx;
      const elapsedSec = (Date.now() - state.streamStartedAt) / 1000;
      const tps = elapsedSec > 0.05 ? newTokens / elapsedSec : 0;
      return {
        streamTokens: newTokens,
        tokensPerSec: tps,
      };
    }),
  endStreamTimer: (chatId) =>
    set((state) => {
      if (chatId && state.currentChatId !== chatId) return state;
      return { streamStartedAt: null };
    }),
  lockSession: (provider, model, mode) =>
    set({
      sessionProvider: provider,
      sessionModel: model,
      sessionMode: mode ?? "chat",
    }),
  unlockSession: () =>
    set({ sessionProvider: null, sessionModel: null, sessionMode: null }),
  setSessionMode: (mode) => set({ sessionMode: mode }),
  setSessionPersona: (persona) => set({ sessionPersona: persona }),
  setSessionInstructions: (instructions) =>
    set({ sessionInstructions: instructions }),
  setCurrentChatId: (id) =>
    set((state) => ({
      currentChatId: id,
      streamingMessageId: id ? (state.runningChats[id]?.streamingMessageId ?? null) : null,
    })),
  setCurrentChatTitle: (title) => set({ currentChatTitle: title }),
  setCurrentChatStarred: (starred) => set({ currentChatStarred: starred }),
  setMessages: (msgs) => set({ messages: msgs }),
  pushQueued: (text, chatId) =>
    set((state) => {
      const k = queueKey(state, chatId);
      const prev = state.queuedByChat[k] ?? [];
      return { queuedByChat: { ...state.queuedByChat, [k]: [...prev, text] } };
    }),
  removeQueued: (index, chatId) =>
    set((state) => {
      const k = queueKey(state, chatId);
      const prev = state.queuedByChat[k];
      if (!prev) return state;
      const next = prev.filter((_, i) => i !== index);
      const queuedByChat = { ...state.queuedByChat };
      if (next.length > 0) queuedByChat[k] = next;
      else delete queuedByChat[k];
      return { queuedByChat };
    }),
  clearQueued: (chatId) =>
    set((state) => {
      const k = queueKey(state, chatId);
      if (!(k in state.queuedByChat)) return state;
      const queuedByChat = { ...state.queuedByChat };
      delete queuedByChat[k];
      return { queuedByChat };
    }),
  drainQueued: (chatId) => {
    let taken: string[] = [];
    set((state) => {
      const k = queueKey(state, chatId);
      taken = state.queuedByChat[k] ?? [];
      if (taken.length === 0) return state;
      const queuedByChat = { ...state.queuedByChat };
      delete queuedByChat[k];
      return { queuedByChat };
    });
    return taken;
  },
  addAttachment: (att) =>
    set((state) => ({ attachments: [...state.attachments, att] })),
  removeAttachment: (index) =>
    set((state) => ({
      attachments: state.attachments.filter((_, i) => i !== index),
    })),
  setAttachments: (atts) => set({ attachments: atts }),
  setDraft: (key, text) =>
    set((state) => {
      if ((state.drafts[key] ?? "") === text) return state;
      const drafts = { ...state.drafts };

      if (text) drafts[key] = text;
      else delete drafts[key];
      return { drafts };
    }),
  newChat: () =>
    set((state) => {
      const hasBg = Object.keys(state.backgrounds).length > 0;
      const hasRunning = Object.keys(state.runningChats).length > 0;
      return {
        ...BASE_RESET,
        ...(hasBg || hasRunning
          ? {
              isLoading: state.isLoading || hasRunning,
            }
          : {}),
        currentChatId: null,
        currentChatTitle: "",
        currentChatStarred: false,
      };
    }),
}));
