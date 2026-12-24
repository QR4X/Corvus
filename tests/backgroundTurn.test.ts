import { afterEach, describe, it, expect, beforeEach, vi } from "vitest";
import { useChatStore, type BackgroundRun } from "../src/store/chat";
import { ChatSession } from "../src/core/session";
import * as persistence from "../src/core/chatPersistence";
import * as agentTurn from "../src/core/agentTurn";
import type CorvusPlugin from "../src/main";

const initial = useChatStore.getState();

const run = (over: Partial<BackgroundRun> = {}): BackgroundRun => ({
  chatId: "chat-A",
  scrollTop: 0,
  title: "The one that is answering",
  mode: "chat",
  provider: "openai",
  model: "gpt-5",
  effort: "medium",
  messages: [],
  tokensIn: 0,
  tokensOut: 0,
  ...over,
});

beforeEach(() => {
  useChatStore.setState({
    ...initial,
    messages: [],
    backgrounds: {},
    runningChats: {},
    waitingChatIds: {},
    pendingAsks: {},
    tokensIn: 0,
    tokensOut: 0,
    queuedByChat: {},
    currentChatId: null,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("turn writes while its chat is on screen", () => {
  it("go to the visible messages", () => {
    const st = useChatStore.getState();
    st.setCurrentChatId("chat-A");
    const id = st.addMessage({ type: "ai-response", content: "hi" }, "chat-A");
    st.appendToMessage(id, " world", "chat-A");
    const s = useChatStore.getState();
    expect(s.backgrounds).toEqual({});
    expect(s.messages).toHaveLength(1);
    expect((s.messages[0] as { content: string }).content).toBe("hi world");
  });
});

describe("turn writes while its chat is off screen", () => {
  beforeEach(() => {
    const st = useChatStore.getState();
    st.setCurrentChatId("chat-A");
    const id = st.addMessage({ type: "user", content: "question" }, "chat-A");
    expect(id).toBeTruthy();
    st.detachTurn(run({ messages: useChatStore.getState().messages }));

    useChatStore.getState().setMessages([]);
    useChatStore.getState().setCurrentChatId("chat-B");
  });

  it("a new message does not show up in the open chat", () => {
    useChatStore.getState().addMessage(
      { type: "ai-response", content: "answer for A" },
      "chat-A"
    );
    const s = useChatStore.getState();
    expect(s.messages).toHaveLength(0);
    expect(s.backgrounds["chat-A"]?.messages).toHaveLength(2);
  });

  it("streamed tokens also go to the background chat", () => {
    const id = useChatStore
      .getState()
      .addMessage({ type: "ai-response", content: "" }, "chat-A");
    useChatStore.getState().appendToMessage(id, "abc", "chat-A");
    useChatStore.getState().appendToMessage(id, "def", "chat-A");
    const s = useChatStore.getState();
    expect(s.messages).toHaveLength(0);
    const last = s.backgrounds["chat-A"]?.messages.at(-1) as { content: string };
    expect(last.content).toBe("abcdef");
  });

  it("agent steps do not leak into the open chat", () => {
    const id = useChatStore
      .getState()
      .addMessage({ type: "ai-response", content: "Interrupted" }, "chat-A");
    useChatStore
      .getState()
      .setAgentSteps(
        id,
        [{ id: "t1", name: "vault_list", arguments: {}, result: "7", ok: true }],
        "chat-A"
      );
    const s = useChatStore.getState();
    expect(s.messages).toHaveLength(0);
    const last = s.backgrounds["chat-A"]?.messages.at(-1) as {
      agentSteps?: unknown[];
    };
    expect(last.agentSteps).toHaveLength(1);
  });

  it("tokens are billed to the chat that spent them", () => {
    useChatStore.getState().addUsage(120, 340, "chat-A");
    const s = useChatStore.getState();
    expect(s.tokensIn).toBe(0);
    expect(s.tokensOut).toBe(0);
    expect(s.backgrounds["chat-A"]?.tokensIn).toBe(120);
    expect(s.backgrounds["chat-A"]?.tokensOut).toBe(340);
  });

  it("writes for a deleted or unknown chat are ignored instead of leaking to foreground", () => {
    useChatStore.getState().addMessage({ type: "ai-response", content: "ghost" }, "chat-deleted");
    useChatStore.getState().addUsage(99, 99, "chat-deleted");
    const s = useChatStore.getState();
    expect(s.messages).toHaveLength(0);
    expect(s.tokensIn).toBe(0);
  });

  it("reactions still apply to the chat on screen", () => {
    expect(useChatStore.getState().backgrounds["chat-A"]).toBeTruthy();
    useChatStore.getState().setMessages([
      { id: "m1", type: "ai-response", content: "from B", timestamp: 1 },
    ] as never);
    useChatStore.getState().setReaction("m1", "like");
    const s = useChatStore.getState();
    expect((s.messages[0] as { reaction?: string }).reaction).toBe("like");
    expect(s.backgrounds["chat-A"]?.messages.some((m) => m.id === "m1")).toBe(false);
  });

  it("clearing the screen does not stop background turns", () => {
    useChatStore.getState().startTurn("chat-A");
    useChatStore.getState().setStreamingMessageId("m9", "chat-A");
    useChatStore.getState().clearMessages();
    const s = useChatStore.getState();
    expect(s.isLoading).toBe(true);
    expect(s.runningChats["chat-A"]?.streamingMessageId).toBe("m9");
    expect(s.backgrounds["chat-A"]).toBeTruthy();
  });

  it("starting a new chat does not stop background turns", () => {
    useChatStore.getState().startTurn("chat-A");
    useChatStore.getState().newChat();
    const s = useChatStore.getState();
    expect(s.isLoading).toBe(true);
    expect(s.currentChatId).toBeNull();
    expect(s.backgrounds["chat-A"]).toBeTruthy();
  });

  it("without a background turn, clearing the screen resets loading state", () => {
    useChatStore.getState().dropBackground("chat-A");
    useChatStore.setState({ isLoading: true, streamingMessageId: "m9" });
    useChatStore.getState().clearMessages();
    const s = useChatStore.getState();
    expect(s.isLoading).toBe(false);
    expect(s.streamingMessageId).toBeNull();
  });
});

describe("returning to the chat that is answering", () => {
  it("hands the turn back and clears only that background entry", () => {
    const st = useChatStore.getState();
    st.detachTurn(
      run({
        chatId: "chat-A",
        messages: [{ id: "m1", type: "user", content: "hi", timestamp: 1 }] as never,
        tokensIn: 7,
      })
    );
    st.detachTurn(run({ chatId: "chat-B", tokensIn: 11 }));
    const returned = useChatStore.getState().attachTurn("chat-A");
    expect(returned?.chatId).toBe("chat-A");
    expect(returned?.messages).toHaveLength(1);
    expect(returned?.tokensIn).toBe(7);
    expect(useChatStore.getState().backgrounds["chat-A"]).toBeUndefined();
    expect(useChatStore.getState().backgrounds["chat-B"]?.tokensIn).toBe(11);
  });

  it("returns null when that chat is not running in the background", () => {
    expect(useChatStore.getState().attachTurn("missing")).toBeNull();
  });
});

describe("concurrent ChatSession turns", () => {
  function makeSession() {
    vi.stubGlobal("window", { setTimeout, clearTimeout });
    const saved = new Map<string, persistence.ChatData>();
    vi.spyOn(persistence, "saveChat").mockImplementation(async (_app, _path, chat) => {
      saved.set(chat.id, chat);
      return `${chat.id}.md`;
    });
    vi.spyOn(persistence, "deleteChat").mockResolvedValue(undefined);
    const plugin = {
      app: {},
      settings: {
        defaultProvider: "openrouter",
        openrouterModel: "deepseek/deepseek-v4-flash-0731",
        openrouterApiKey: "key",
        defaultMode: "agent",
        defaultEffort: "low",
        language: "en",
        chatsPath: ".corvus/chats",
      },
      onSettingsChange: () => () => {},
      saveSettings: async () => {},
      openChatFromNotice: async () => {},
      chats: {
        load: async () => [],
        upsert: vi.fn(),
        remove: vi.fn(),
        markUnread: vi.fn(),
        clearUnread: vi.fn(),
        unread: () => new Set<string>(),
      },
    };
    return { session: new ChatSession(plugin as unknown as CorvusPlugin), saved };
  }

  it("runs two chats concurrently without aborting or leaking messages", async () => {
    const { session, saved } = makeSession();
    const gates = new Map<string, () => void>();
    const started: string[] = [];

    vi.spyOn(agentTurn, "runAgentTurn").mockImplementation(async (ctx, text) => {
      started.push(ctx.chatId);
      ctx.abortRef.current = new AbortController();
      await new Promise<void>((resolve) => {
        gates.set(ctx.chatId, resolve);
      });
      if (ctx.abortRef.current.signal.aborted) return;
      useChatStore
        .getState()
        .addMessage({ type: "ai-response", content: `Reply to ${text}` }, ctx.chatId);
    });

    const p1 = session.send("First chat");
    await vi.waitFor(() => expect(started).toHaveLength(1), { interval: 5 });
    const chatA = started[0];

    session.newChat();
    const p2 = session.send("Second chat");
    await vi.waitFor(() => expect(started).toHaveLength(2), { interval: 5 });
    const chatB = started[1];

    expect(chatA).not.toBe(chatB);
    expect(Object.keys(useChatStore.getState().runningChats).sort()).toEqual([chatA, chatB].sort());
    expect(useChatStore.getState().backgrounds[chatA]).toBeTruthy();

    gates.get(chatA)!();
    await p1;

    expect(saved.get(chatA)?.messages.map((m) => m.content)).toEqual([
      "First chat",
      "Reply to First chat",
    ]);
    expect(useChatStore.getState().currentChatId).toBe(chatB);
    expect(useChatStore.getState().messages.map((m) => m.content)).toEqual(["Second chat"]);

    gates.get(chatB)!();
    await p2;

    expect(useChatStore.getState().messages.map((m) => m.content)).toEqual([
      "Second chat",
      "Reply to Second chat",
    ]);
    expect(useChatStore.getState().isLoading).toBe(false);
    session.dispose();
  });

  it("stopping the foreground chat leaves a background chat running", async () => {
    const { session, saved } = makeSession();
    const gates = new Map<string, () => void>();
    const abortedIds: string[] = [];
    const started: string[] = [];

    vi.spyOn(agentTurn, "runAgentTurn").mockImplementation(async (ctx, text) => {
      started.push(ctx.chatId);
      const ac = new AbortController();
      ctx.abortRef.current = ac;
      await new Promise<void>((resolve) => {
        ac.signal.addEventListener("abort", () => {
          abortedIds.push(ctx.chatId);
          resolve();
        });
        gates.set(ctx.chatId, resolve);
      });
      if (!ac.signal.aborted) {
        useChatStore
          .getState()
          .addMessage({ type: "ai-response", content: `Done ${text}` }, ctx.chatId);
      }
    });

    const p1 = session.send("Keep running");
    await vi.waitFor(() => expect(started).toHaveLength(1), { interval: 5 });
    const chatA = started[0];

    session.newChat();
    const p2 = session.send("Stop me");
    await vi.waitFor(() => expect(started).toHaveLength(2), { interval: 5 });
    const chatB = started[1];

    session.stop();
    await p2;

    expect(abortedIds).toEqual([chatB]);
    expect(useChatStore.getState().runningChats[chatA]).toBeTruthy();

    gates.get(chatA)!();
    await p1;

    expect(saved.get(chatA)?.messages.at(-1)?.content).toBe("Done Keep running");
    session.dispose();
  });

  it("deleting a running chat aborts it and does not resurrect it on disk", async () => {
    const { session, saved } = makeSession();
    const started: string[] = [];

    vi.spyOn(agentTurn, "runAgentTurn").mockImplementation(async (ctx) => {
      started.push(ctx.chatId);
      const ac = new AbortController();
      ctx.abortRef.current = ac;
      await new Promise<void>((resolve) => {
        ac.signal.addEventListener("abort", () => resolve());
      });
      useChatStore
        .getState()
        .addMessage({ type: "ai-response", content: "Should not persist" }, ctx.chatId);
    });

    const p1 = session.send("Delete while running");
    await vi.waitFor(() => expect(started).toHaveLength(1), { interval: 5 });
    const chatId = started[0];

    await session.delete({ id: chatId, mode: "agent" });
    await p1;

    expect(saved.has(chatId)).toBe(false);
    expect(useChatStore.getState().backgrounds[chatId]).toBeUndefined();
    expect(useChatStore.getState().runningChats[chatId]).toBeUndefined();
    session.dispose();
  });
});
