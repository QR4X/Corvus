import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAgentTurn, type AgentCtx } from "../src/core/agentTurn";
import { streamReply } from "../src/core/chatEngine";
import { useChatStore } from "../src/store/chat";
import { TOOL_REGISTRY } from "../src/agent/tools";
import { submitAskAnswers } from "../src/core/askBridge";
import { __noticeInstances, __notices } from "obsidian";
import { ConfirmationModal } from "../src/agent/ConfirmationModal";
import { EN_US } from "../src/i18n/en-us";
import { storeMessagesToProvider } from "../src/agent/conversation";
import { type Provider, type ProviderMessage, type ProviderResponse } from "../src/providers/base";
import { openrouterProvider } from "../src/providers/openrouter";
import { fakeStreamResponse, sse } from "./helpers/streamMock";
import { __setRequestUrl } from "./obsidian-stub";

const initial = useChatStore.getState();
const t = EN_US;

function context(provider: Provider, effort = "low", chatId = "chat-test"): AgentCtx {

  const plugin = {
    app: { vault: { getConfig: () => "local" } },
    settings: {
      agentPermissionLevel: "ask", agentWeb: true, tavilyApiKey: "test",
      effortConfigs: { low: { agentMaxTurns: 5 }, med: { agentMaxTurns: 12 } },
    },
    rag: { index: null },
  };
  return {
    plugin: plugin as unknown as AgentCtx["plugin"],
    t, chatId, persona: "", instructions: "",
    abortRef: { current: null }, agentApproveAllRef: { current: false },
    activeProviderId: provider.id, activeProvider: provider,
    activeModel: "deepseek/deepseek-v4-flash-0731",
    useVault: false, apiKeyFor: () => "key", effort,
    resolveStyleInstruction: () => "",
  };
}

function provider(responses: ProviderResponse[]): Provider {
  return {
    id: "openrouter", name: "Test", supportsTools: true,
    chat: vi.fn(),
    streamChat: vi.fn(async (_req, _key, onToken) => {
      const res = responses.shift();
      if (!res) throw new Error("Unexpected extra model request");
      if (res.content) onToken(res.content);
      return res;
    }),
  };
}

const step = (index: number, name = "vault_list"): ProviderResponse => ({
  content: "",
  toolCalls: [{ id: `call-${index}`, name, arguments: { folder: `folder-${index}` } }],
});

beforeEach(() => {
  useChatStore.setState({
    ...initial,
    currentChatId: "chat-test",
    messages: [],
    backgrounds: {},
    runningChats: {},
    waitingChatIds: {},
    pendingAsks: {},
    queuedByChat: {},
    tokensIn: 0,
    tokensOut: 0,
  });
  useChatStore.getState().addMessage({ type: "user", content: "Research and answer" });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  __setRequestUrl(null);
});

describe("real Agent loop", () => {
  it.each(["low", "med"])("finishes after 14 rounds despite legacy %s turn settings", async (effort) => {
    const execute = vi.spyOn(TOOL_REGISTRY, "vault_list").mockResolvedValue("already listed");
    const p = provider([...Array.from({ length: 13 }, (_, i) => step(i)), { content: "Final answer" }]);
    await runAgentTurn(context(p, effort), "Research and answer");
    expect(p.streamChat).toHaveBeenCalledTimes(14);
    expect(execute).toHaveBeenCalledTimes(13);
    expect(useChatStore.getState().messages.at(-1)).toMatchObject({
      content: "Final answer", agentSteps: expect.arrayContaining([expect.objectContaining({ id: "call-12" })]),
    });
    expect(useChatStore.getState().isLoading).toBe(false);
  });

  it.each([true, false])("retains prior actions and blocks length-limited calls (invalid flag: %s)", async (invalidToolCalls) => {
    const execute = vi.spyOn(TOOL_REGISTRY, "vault_list").mockResolvedValue("already listed");
    const p = provider([step(1), {
      content: "", reasoning: "thinking", finishReason: "length", invalidToolCalls,
      toolCalls: step(2).toolCalls,
    }]);
    await runAgentTurn(context(p), "Research and answer");
    expect(execute).toHaveBeenCalledTimes(1);
    const last = useChatStore.getState().messages.at(-1);
    expect(last).toMatchObject({ isError: true, content: expect.stringContaining(t.ai.outputLimit), truncated: true });
    expect(useChatStore.getState().messages).toContainEqual(expect.objectContaining({ type: "ai-comment", thought: "thinking" }));
    const history = storeMessagesToProvider(useChatStore.getState().messages, undefined, true);
    expect(history.some((m) => m.role === "tool" && m.content === "already listed")).toBe(true);
    expect(history.some((m) => m.content.includes(t.ai.outputLimit))).toBe(false);
  });

  it("keeps loop detection active without a turn cap", async () => {
    const execute = vi.spyOn(TOOL_REGISTRY, "vault_list").mockResolvedValue("same folder");
    const p = provider(Array.from({ length: 12 }, () => step(1)));
    await runAgentTurn(context(p), "Research and answer");
    expect(useChatStore.getState().messages.at(-1)).toMatchObject({ content: t.agent.loopAborted });
    expect(execute.mock.calls.length).toBeLessThan(12);
  });

  it("still asks for web permission and does not execute denied calls", async () => {
    const confirm = vi.spyOn(ConfirmationModal.prototype, "openAndWait").mockResolvedValue({ approved: false, approveAll: false });
    const execute = vi.spyOn(TOOL_REGISTRY, "web_fetch");
    const p = provider([{
      content: "", toolCalls: [{ id: "web-1", name: "web_fetch", arguments: { url: "https://example.com" } }],
    }, { content: "Permission denied" }]);
    await runAgentTurn(context(p), "Research and answer");
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();
  });

  it("Stop between tools prevents the next model round", async () => {
    const p = provider([step(1), { content: "must not run" }]);
    const ctx = context(p);
    vi.spyOn(TOOL_REGISTRY, "vault_list").mockImplementation(async () => {
      ctx.abortRef.current?.abort();
      return "listed before stopping";
    });
    await runAgentTurn(ctx, "Research and answer");
    expect(p.streamChat).toHaveBeenCalledTimes(1);
    expect(useChatStore.getState().messages.at(-1)).toMatchObject({ content: t.ai.interrupted });
  });

  it("actual OpenRouter recovery after tools does not execute earlier actions twice", async () => {
    const first = [
      sse({ choices: [{ delta: { tool_calls: [{ index: 0, id: "list-1", function: { name: "vault_list", arguments: "{}" } }] } }] }),
      "data: [DONE]\n\n",
    ];
    const second = [
      sse({ choices: [{ delta: { reasoning: "thinking" } }] }),
      sse({ choices: [{ delta: {}, finish_reason: "length" }], usage: { prompt_tokens: 10, completion_tokens: 8192 } }),
      "data: [DONE]\n\n",
    ];
    const fetch = vi.fn()
      .mockResolvedValueOnce(fakeStreamResponse(first))
      .mockResolvedValueOnce(fakeStreamResponse(second));
    vi.stubGlobal("window", { fetch });
    const execute = vi.spyOn(TOOL_REGISTRY, "vault_list").mockResolvedValue("already listed");
    const native = vi.fn(async () => ({
      status: 200, json: { choices: [{ message: { content: "Recovered answer" }, finish_reason: "stop" }],
        usage: { prompt_tokens: 10, completion_tokens: 10 } },
    }));
    __setRequestUrl(native);
    await runAgentTurn(context(openrouterProvider), "Research and answer");
    expect(execute).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(native).toHaveBeenCalledTimes(1);
    expect(useChatStore.getState().messages.at(-1)).toMatchObject({ content: "Recovered answer" });
    expect(useChatStore.getState().tokensOut).toBe(8202);
    expect(useChatStore.getState().messages.some((m) => "content" in m && m.content === t.ai.recovering)).toBe(true);
  });

  it("keeps completed actions when the engine runs in the background", async () => {
    const st = useChatStore.getState();
    st.detachTurn({
      chatId: "background", title: "Research", mode: "agent", provider: "openrouter",
      model: "deepseek/deepseek-v4-flash-0731", effort: "low",
      messages: st.messages, tokensIn: 0, tokensOut: 0, scrollTop: 0,
    });
    st.setMessages([]);
    vi.spyOn(TOOL_REGISTRY, "vault_list").mockResolvedValue("already listed");
    await runAgentTurn(context(provider([step(1), { content: "", reasoning: "thinking", finishReason: "length" }]), "low", "background"), "Research and answer");
    expect(useChatStore.getState().messages).toHaveLength(0);
    const messages = useChatStore.getState().backgrounds["background"].messages;
    expect(messages.at(-1)).toMatchObject({ isError: true, agentSteps: [expect.objectContaining({ id: "call-1" })] });
    expect(storeMessagesToProvider(messages, undefined, true).some((m) => m.role === "tool")).toBe(true);
  });
});

describe("steering queue", () => {
  function recording(responses: ProviderResponse[]) {
    const seen: ProviderMessage[][] = [];
    const p = provider(responses);
    const inner = p.streamChat;
    p.streamChat = vi.fn<Provider["streamChat"]>((req, ...rest) => {
      seen.push([...req.messages]);
      return inner(req, ...rest);
    });
    return { p, seen };
  }

  it("injects queued messages after the tool results and clears the queue", async () => {
    vi.spyOn(TOOL_REGISTRY, "vault_list").mockImplementation(async () => {
      useChatStore.getState().pushQueued("Also check B");
      useChatStore.getState().pushQueued("Skip C");
      return "listed";
    });
    const { p, seen } = recording([step(1), { content: "Final answer" }]);
    await runAgentTurn(context(p), "Research and answer");
    expect(seen).toHaveLength(2);
    expect(seen[1].slice(-2)).toEqual([
      { role: "tool", toolCallId: "call-1", content: "listed" },
      { role: "user", content: "Also check B\n\nSkip C" },
    ]);
    expect(useChatStore.getState().queuedByChat["chat-test"] ?? []).toEqual([]);
    const messages = useChatStore.getState().messages;
    const steerAt = messages.findIndex((m) => m.type === "ai-comment" && m.steer === "Also check B\n\nSkip C");
    const toolAt = messages.findIndex((m) => m.type === "ai-comment" && m.activity?.toolName === "vault_list");
    expect(steerAt).toBeGreaterThan(toolAt);
    expect(messages.at(-1)).toMatchObject({ type: "ai-response", content: "Final answer" });
    expect(messages.filter((m) => m.type === "user")).toHaveLength(1);
    const history = storeMessagesToProvider(messages, undefined, true);
    expect(history.slice(-3)).toEqual([
      { role: "tool", toolCallId: "call-1", content: "listed" },
      { role: "user", content: "Also check B\n\nSkip C" },
      { role: "assistant", content: "Final answer" },
    ]);
  });

  it("does not inject before the first model call and leaves the final-answer queue intact", async () => {
    useChatStore.getState().pushQueued("Queued early");
    const { p, seen } = recording([{ content: "Final answer" }]);
    await runAgentTurn(context(p), "Research and answer");
    expect(seen).toHaveLength(1);
    expect(seen[0].some((m) => m.content === "Queued early")).toBe(false);
    expect(useChatStore.getState().queuedByChat["chat-test"]).toEqual(["Queued early"]);
    expect(useChatStore.getState().messages.some((m) => m.type === "ai-comment" && m.steer !== undefined)).toBe(false);
  });
});

describe("Chat uses the same response diagnostics", () => {
  it("reasoning-only is an explicit error, not a successful blank reply", async () => {
    await streamReply(context(provider([{ content: "", reasoning: "thinking", finishReason: "stop" }])), "Question");
    const last = useChatStore.getState().messages.at(-1);
    expect(last).toMatchObject({ isError: true, content: expect.stringContaining(t.ai.emptyResponse) });
    expect(useChatStore.getState().messages).toContainEqual(expect.objectContaining({ type: "ai-comment", thought: "thinking" }));
    expect(last).not.toHaveProperty("truncated", true);
  });

  it("retains partial text when the stream ends early", async () => {
    await streamReply(context(provider([{ content: "Partial answer", streamCompleted: false }])), "Question");
    expect(useChatStore.getState().messages).toContainEqual(expect.objectContaining({ content: "Partial answer", truncated: true }));
    expect(useChatStore.getState().messages.at(-1)).toMatchObject({ isError: true, content: expect.stringContaining(t.ai.streamIncomplete) });
  });
});

describe("Chat web tools", () => {
  it("exposes only web tools, executes web_search after approval, and blocks vault calls", async () => {
    vi.spyOn(ConfirmationModal.prototype, "openAndWait").mockResolvedValue({ approved: true, approveAll: false });
    const search = vi.spyOn(TOOL_REGISTRY, "web_search").mockResolvedValue("1. Result\n   https://example.com");
    const vaultSearch = vi.spyOn(TOOL_REGISTRY, "vault_search").mockResolvedValue("secret note");
    const p = provider([
      {
        content: "",
        toolCalls: [
          { id: "web-1", name: "web_search", arguments: { query: "obsidian news" } },
          { id: "vault-1", name: "vault_search", arguments: { query: "private" } },
        ],
      },
      { content: "Found it on example.com" },
    ]);
    await streamReply(context(p), "Latest obsidian news?");

    const firstReq = vi.mocked(p.streamChat).mock.calls[0][0];
    expect(firstReq.tools?.map((tool) => tool.name)).toEqual(["web_search", "web_fetch", "ask_user"]);
    expect(firstReq.messages[0].content).toContain("web_search");
    expect(firstReq.messages[0].content).toContain("ask_user");
    expect(firstReq.messages[0].content).not.toContain("vault_search");
    expect(search).toHaveBeenCalledTimes(1);
    expect(vaultSearch).not.toHaveBeenCalled();
    expect(useChatStore.getState().messages.at(-1)).toMatchObject({
      content: "Found it on example.com",
      agentSteps: expect.arrayContaining([
        expect.objectContaining({ id: "web-1", name: "web_search", ok: true }),
        expect.objectContaining({ id: "vault-1", name: "vault_search", ok: false }),
      ]),
    });
  });

  it("omits web_search when Tavily key is missing but keeps web_fetch", async () => {
    const p = provider([{ content: "Direct reply" }]);
    const ctx = context(p);
    ctx.plugin.settings.tavilyApiKey = "";
    await streamReply(ctx, "Read https://example.com");
    expect(vi.mocked(p.streamChat).mock.calls[0][0].tools?.map((tool) => tool.name)).toEqual(["web_fetch", "ask_user"]);
  });

  it.each([
    ["web and ask disabled", { agentWeb: false, agentAskUser: false, supportsTools: true }],
    ["provider without tools", { agentWeb: true, agentAskUser: true, supportsTools: false }],
  ] as const)("falls back to plain chat without error when %s", async (_label, cfg) => {
    const p = provider([{ content: "Plain reply" }]);
    p.supportsTools = cfg.supportsTools;
    const ctx = context(p);
    ctx.plugin.settings.agentWeb = cfg.agentWeb;
    ctx.plugin.settings.agentAskUser = cfg.agentAskUser;
    await streamReply(ctx, "Hello");
    expect(vi.mocked(p.streamChat).mock.calls[0][0].tools).toBeUndefined();
    expect(useChatStore.getState().messages.at(-1)).toMatchObject({ content: "Plain reply" });
  });

  it("pauses for ask_user, notifies when hidden, dismisses notice on answer, and resumes turn", async () => {
    __notices.length = 0;
    __noticeInstances.length = 0;
    useChatStore.setState({ corvusVisible: false, currentChatId: "c-ask" });
    const p = provider([
      {
        content: "",
        toolCalls: [
          {
            id: "ask-1",
            name: "ask_user",
            arguments: { questions: [{ question: "Which tone?", options: ["Short", "Detailed"] }] },
          },
        ],
      },
      { content: "Here is the short summary." },
    ]);
    const ctx = context(p, "low", "c-ask");
    ctx.plugin.settings.agentWeb = false;
    ctx.plugin.settings.agentAskUser = true;
    ctx.plugin.settings.notifyInObsidian = true;
    ctx.plugin.openChatFromNotice = async () => {};

    const turnPromise = streamReply(ctx, "Summarize my plan");
    await vi.waitFor(
      () => expect(Object.keys(useChatStore.getState().pendingAsks).length).toBeGreaterThan(0),
      { interval: 5 }
    );
    expect(__noticeInstances).toHaveLength(1);
    expect(__noticeInstances[0].duration).toBe(0);

    const askId = Object.values(useChatStore.getState().pendingAsks)[0].id;
    submitAskAnswers(askId, [{ question: "Which tone?", selected: ["Short"], customText: "" }]);
    await turnPromise;

    expect(__noticeInstances[0].hidden).toBe(true);
    expect(useChatStore.getState().messages.at(-1)).toMatchObject({
      content: "Here is the short summary.",
      agentSteps: [expect.objectContaining({ id: "ask-1", name: "ask_user", ok: true })],
    });
    const secondReq = vi.mocked(p.streamChat).mock.calls[1][0];
    expect(secondReq.messages.some((m) => m.role === "tool" && String(m.content).includes("A: Short"))).toBe(true);
  });
});

describe("missing credential", () => {
  it.each([
    ["agent", (ctx: AgentCtx) => runAgentTurn(ctx, "Hi")],
    ["chat", (ctx: AgentCtx) => streamReply(ctx, "Hi")],
  ] as const)("the %s turn explains it and never calls the provider", async (_mode, run) => {
    const p = provider([]);
    await run({ ...context(p), apiKeyFor: () => "" });
    expect(p.streamChat).not.toHaveBeenCalled();
    expect(useChatStore.getState().messages.at(-1)).toMatchObject({ isError: true, errorCode: "no-key" });
    expect(useChatStore.getState().isLoading).toBe(false);
  });
});
