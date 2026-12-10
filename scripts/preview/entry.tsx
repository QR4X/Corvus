import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { App as CorvusApp } from "../../src/ui/App";
import { useChatStore } from "../../src/store/chat";
import { registerBrandLogos } from "../../src/ui/brandLogos";
import type { ChatSession } from "../../src/core/session";
import type CorvusPlugin from "../../src/main";
import { vaultEnabled } from "../../src/core/vaultContext";
import { providerCredential } from "../../src/core/providersMeta";
import { loadSkills } from "../../src/skills/skills";
import { TFile } from "obsidian";
import { setPreviewPlatform } from "./obsidian-stub";
import {
  SCENARIOS,
  createFixtureData,
  createPreviewSettings,
  isScenarioId,
  type ScenarioId,
} from "./scenarios";
import { installAgentApi, type PreviewState } from "./agentApi";

declare const PREVIEW_VERSION: string;
declare global {
  interface Window {
    __previewLayoutSync?: (opts: {
      theme: "dark" | "light";
      device: "mobile" | "desktop";
      kb: number;
    }) => void;
    __chat?: typeof useChatStore;
  }
}

registerBrandLogos();

const params = new URLSearchParams(location.search);
const agentMode = params.get("agent") === "1";
const rawScenario = params.get("s");
const initialScenario: ScenarioId = isScenarioId(rawScenario)
  ? rawScenario
  : rawScenario === null
    ? "dashboard"
    : "empty";

const state: PreviewState = {
  scenario: initialScenario,
  theme: params.get("theme") === "light" ? "light" : "dark",
  device:
    params.get("device") === "desktop" || params.get("platform") === "desktop"
      ? "desktop"
      : "mobile",
  kb: Math.max(0, Number(params.get("kb") ?? 0)),
  turnMs: params.has("turn") ? Math.max(0, Number(params.get("turn"))) : agentMode ? 0 : 250,
  chrome: !agentMode && params.get("chrome") !== "0",
};

setPreviewPlatform(state.device);

const fixtures = createFixtureData();
const { chats, fakeNotes, skillFiles: SKILL_FILES, fakeArtifacts, threadMessages, mdDemo, tsDemo } =
  fixtures;

function fakeFile(filePath: string, mtime = Date.now() - 3 * 86400000) {
  const f = Object.create(TFile.prototype) as TFile & {
    path: string;
    basename: string;
    extension: string;
    stat: { mtime: number };
  };
  f.path = filePath;
  f.basename = (filePath.split("/").pop() ?? filePath).replace(/\.md$/i, "");
  f.extension = filePath.split(".").pop() ?? "md";
  f.stat = { mtime };
  return f;
}

function listSkillFiles() {
  return [...SKILL_FILES.keys()].map((p) => fakeFile(p));
}

const chatsListeners = new Set<() => void>();
const unreadListeners = new Set<() => void>();
const settingsListeners = new Set<() => void>();

const plugin = {
  manifest: { version: PREVIEW_VERSION, id: "corvus" },
  app: {
    workspace: {
      getLeaf: () => ({
        openFile: async (f: { path: string }) =>
          console.log("[preview] would open note", f.path),
      }),
    },
    fileManager: {
      renameFile: async (f: { path: string }, target: string) => {
        const c = SKILL_FILES.get(f.path);
        if (c === undefined) return;
        SKILL_FILES.delete(f.path);
        SKILL_FILES.set(target, c);
      },
    },
    vault: {
      getMarkdownFiles: () => [...fakeNotes, ...listSkillFiles()],
      getFiles: () => [...fakeNotes, ...fakeArtifacts],
      getAbstractFileByPath: (p: string) => {
        if (SKILL_FILES.has(p)) return fakeFile(p);
        const note = fakeNotes.find((f) => f.path === p);
        if (note) return fakeFile(p, note.stat.mtime);
        return fakeArtifacts.find((f) => f.path === p) ?? null;
      },
      create: async (filePath: string, content: string) => {
        SKILL_FILES.set(filePath, content);
        return fakeFile(filePath);
      },
      modify: async (f: { path: string }, content: string) => {
        SKILL_FILES.set(f.path, content);
      },
      trash: async (f: { path: string }) => {
        SKILL_FILES.delete(f.path);
      },
      adapter: {
        readBinary: async () =>
          Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]).buffer,
        exists: async (filePath: string) =>
          SKILL_FILES.has(filePath) || !filePath.includes("/exports/"),
        read: async (filePath: string) => {
          const id = (filePath.split("/").pop() ?? "").replace(/\.md$/, "");
          const c = chats.find((x) => x.id === id) ?? chats[0];
          return [
            "---",
            `id: "${c.id}"`,
            `title: "${c.title}"`,
            `date: "${c.date}"`,
            `mode: "${c.mode}"`,
            `provider: "${c.provider}"`,
            `model: "${c.model}"`,
            'effort: "med"',
            `tokens_in: ${c.tokensIn}`,
            `tokens_out: ${c.tokensOut}`,
            `message_count: ${c.messageCount}`,
            "tags:",
            "  - corvus",
            "---",
            "",
            `# ${c.title}`,
            "",
            "## You",
            "",
            "summarize this for me",
            "",
            "## Assistant",
            "",
            "Sure. In three points: what changed, what was left out, and what to do next.",
            "",
          ].join("\n");
        },
        mkdir: async () => undefined,
        write: async (filePath: string, content: string) => {
          console.log(`[preview] would write ${filePath}:`, content.slice(0, 200));
        },
      },
      cachedRead: async (f: { path: string }) =>
        SKILL_FILES.get(f.path) ??
        `# ${f.path.split("/").pop()}\n\nMock note content, enough to serve as context.`,
    },
  },
  skills: [],
  chats: {
    list: chats,
    load: async () => chats,
    upsert: () => {},
    remove: () => {},
    markUnread(id: string) {
      if (!id || plugin.settings.unreadChats.includes(id)) return;
      plugin.settings.unreadChats = [...plugin.settings.unreadChats, id];
      unreadListeners.forEach((cb) => cb());
    },
    clearUnread(id: string) {
      if (!id || !plugin.settings.unreadChats.includes(id)) return;
      plugin.settings.unreadChats = plugin.settings.unreadChats.filter((x: string) => x !== id);
      unreadListeners.forEach((cb) => cb());
    },
    unread() {
      return new Set(plugin.settings.unreadChats);
    },
    onUnreadChange: (cb: () => void) => {
      unreadListeners.add(cb);
      return () => unreadListeners.delete(cb);
    },
    onChange: (cb: () => void) => {
      chatsListeners.add(cb);
      return () => chatsListeners.delete(cb);
    },
  },
  rag: {
    index: params.get("index") === "0" ? null : { size: 18430, fileCount: 1274 },
    indexing: null as AbortController | null,
    load: async () => {},
    async run() {
      if (plugin.rag.indexing) {
        plugin.rag.indexing.abort();
        plugin.rag.indexing = null;
        settingsListeners.forEach((cb) => cb());
        return;
      }
      plugin.rag.indexing = new AbortController();
      settingsListeners.forEach((cb) => cb());
      if (state.turnMs > 0) await new Promise((r) => setTimeout(r, state.turnMs));
      plugin.rag.index = {
        size: (plugin.rag.index?.size ?? 0) + 37,
        fileCount: (plugin.rag.index?.fileCount ?? 0) + 3,
      };
      plugin.rag.indexing = null;
      settingsListeners.forEach((cb) => cb());
    },
  },
  settings: createPreviewSettings({
    scenario: state.scenario,
    nokey: Boolean(params.get("nokey")),
    favorites: params.get("favorites") !== "0",
  }),
  saveSettings: async () => {
    settingsListeners.forEach((cb) => cb());
  },
  openChatFromNotice: async (chatId: string | null) => {
    const { requestOpenChat } = await import("../../src/core/navBridge");
    requestOpenChat(chatId);
  },
  onSettingsChange: (cb: () => void) => {
    settingsListeners.add(cb);
    return () => settingsListeners.delete(cb);
  },
  models: {
    scanModels: async (id: string) =>
      id === "openai"
        ? [
            "gpt-5.4", "gpt-5.4-mini", "gpt-5.4-nano", "gpt-5", "gpt-5-mini",
            "gpt-5-nano", "gpt-4.1", "gpt-4.1-mini", "gpt-4o", "gpt-4o-mini",
            "o3", "o3-mini", "o4-mini", "dall-e-3", "gpt-image-1", "tts-1",
            "tts-1-hd", "text-embedding-3-small",
          ]
        : [
            "meta/llama-3.3-70b-instruct:free",
            "qwen/qwen-2.5-7b:free",
            "deepseek/deepseek-r1",
          ],
    scanEmbeddings: async () => [],
    syncOllama: async () => null,
  },
  reloadSkills: async () => {
    plugin.skills = await loadSkills(plugin.app as never, plugin.settings.skillsPath);
    settingsListeners.forEach((cb) => cb());
  },
  seedExampleSkills: async () => {
    const p = "corvus-ai/skills/TL;DR Summary.md";
    if (SKILL_FILES.has(p)) return 0;
    SKILL_FILES.set(
      p,
      [
        "---",
        'name: "TL;DR Summary"',
        'description: "Summarize in 3 bullets + 1 action"',
        'icon: "list"',
        "---",
        "",
        "Summarize the content below in 3 short bullets.",
        "",
      ].join("\n")
    );
    await plugin.reloadSkills();
    return 1;
  },
} as unknown as CorvusPlugin;

const FAKE_DEFAULT_MODEL: Record<string, string> = {
  openai: "gpt-5",
  anthropic: "claude-sonnet-5",
  gemini: "gemini-2.5-flash",
  openrouter: "meta/llama-3.3-70b-instruct:free",
  nim: "nvidia/llama-3.3-nemotron-super-49b",
  ollama: "llama3.2",
};

let mode = "chat";
let effort = "med";
let provider = "openai";
let model = "gpt-5";
let vaultChoice: boolean | null = null;
let aborted = false;

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

const detachRunningTurn = () => {
  const st = useChatStore.getState();
  if (!st.isLoading || st.background) return;
  const owner = st.turnChatId ?? st.currentChatId;
  if (!owner) return;
  st.detachTurn({
    chatId: owner,
    scrollTop: st.viewScrollTop,
    title: st.currentChatTitle,
    mode: st.sessionMode ?? mode,
    provider: st.sessionProvider ?? provider,
    model: st.sessionModel ?? model,
    effort,
    messages: st.messages,
    tokensIn: st.tokensIn,
    tokensOut: st.tokensOut,
  });
};

const session = {
  get config() {
    const st = useChatStore.getState();
    const m = st.sessionMode ?? mode;
    return {
      provider: st.sessionProvider ?? provider,
      model: st.sessionModel ?? model,
      mode: m,
      effort,
      vault: vaultEnabled(m, vaultChoice),
      locked: st.sessionProvider !== null,
    };
  },
  setVault: (on: boolean) => {
    vaultChoice = on;
    emit();
  },
  setMode: (m: string) => {
    mode = m;
    emit();
  },
  setProvider: (p: string) => {
    provider = p;
    model = FAKE_DEFAULT_MODEL[p] ?? "";
    emit();
  },
  setModel: (m: string) => {
    model = m;
    emit();
  },
  setEffort: (e: string) => {
    effort = e;
    emit();
  },
  modelOptions: (p: string) => {
    const shown = plugin.settings.activeModels?.[p] ?? [];
    const cur = FAKE_DEFAULT_MODEL[p];
    return cur && !shown.includes(cur) ? [cur, ...shown] : shown;
  },
  apiKeyFor: () => "sk-test",
  send: async (text: string) => {
    const st = useChatStore.getState();
    if (!providerCredential(plugin.settings, provider)) {
      st.addMessage({
        type: "ai-response",
        content: "Corvus: no API key configured for this provider.",
        isError: true,
        errorCode: "no-key",
      });
      return false;
    }

    if (st.attachments.length > 0) st.setAttachments([]);
    st.addMessage({ type: "user", content: text });
    if (!st.currentChatId) {
      st.setCurrentChatId("preview-" + Date.now());
      st.setCurrentChatTitle(text.slice(0, 40));
      st.lockSession(provider, model, mode);
    }

    st.setTurnChatId(useChatStore.getState().currentChatId);
    st.setLoading(true);
    emit();

    const total = state.turnMs;
    aborted = false;
    const sleep = (ms: number) =>
      ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();

    const narration = st.addMessage({
      type: "ai-comment",
      content: "",
      activity: {
        phase: "pending",
        iconPending: "eye",
        pendingText: "Reading PROJECTS/FRAMEWORKS.md",
      },
    });
    await sleep(Math.round(total * 0.35));
    if (!aborted) {
      useChatStore
        .getState()
        .updateActivity(narration, { phase: "done", doneText: "Read PROJECTS/FRAMEWORKS.md" });
      const answer =
        "Fake answer, fast and responsive, so buttons and views react immediately.";
      const id = useChatStore.getState().addMessage({ type: "ai-response", content: "" });
      useChatStore.getState().setStreamingMessageId(id);
      if (total === 0) {
        useChatStore.getState().appendToMessage(id, answer);
      } else {
        const chunks = answer.split(" ");
        for (const chunk of chunks) {
          if (aborted) break;
          useChatStore.getState().appendToMessage(id, chunk + " ");
          await sleep(Math.max(10, Math.round((total * 0.65) / chunks.length)));
        }
      }
      useChatStore.getState().setStreamingMessageId(null);
    }

    useChatStore.getState().setLoading(false);
    const bgFinal = useChatStore.getState().background;
    if (bgFinal) plugin.chats.markUnread(bgFinal.chatId);
    useChatStore.getState().clearBackground();
    useChatStore.getState().setTurnChatId(null);
    emit();

    const queue = useChatStore.getState().queued;
    if (queue.length > 0) {
      const [next, ...rest] = queue;
      useChatStore.setState({ queued: rest });
      await session.send(next);
    }
    return true;
  },
  stop: () => {
    aborted = true;
    useChatStore.getState().setLoading(false);
    useChatStore.getState().setStreamingMessageId(null);
    useChatStore.getState().clearQueued();
    emit();
  },
  newChat: (m?: string) => {
    detachRunningTurn();
    useChatStore.getState().newChat();
    if (m) {
      mode = m;
      plugin.settings.defaultMode = m;
    }
    emit();
  },
  newChatInProject: async (p: { name: string }) => {
    console.log("[preview] new chat in project", p.name);
  },
  load: async (c: { id: string; title: string; mode: string; provider: string; model: string }) => {
    if (useChatStore.getState().currentChatId === c.id) return;
    const wasUnread = plugin.settings.unreadChats.includes(c.id);
    plugin.chats.clearUnread(c.id);
    const bg = useChatStore.getState().background;
    if (bg?.chatId === c.id) {
      const run = useChatStore.getState().attachTurn();
      if (run) {
        const s2 = useChatStore.getState();
        s2.setMessages(run.messages);
        s2.setCurrentChatId(run.chatId);
        s2.setCurrentChatTitle(run.title);
        s2.lockSession(run.provider, run.model, run.mode);
        s2.setResume({ scroll: run.scrollTop });
        emit();
      }
      return;
    }
    detachRunningTurn();
    const st = useChatStore.getState();
    st.newChat();
    st.setMessages([
      { id: `${c.id}-u`, type: "user", content: c.title, timestamp: Date.now() - 60000 },
      {
        id: `${c.id}-a`,
        type: "ai-response",
        content: `Mock preview conversation loaded from **${c.mode}**.`,
        timestamp: Date.now() - 50000,
      },
    ]);
    st.setCurrentChatId(c.id);
    st.setCurrentChatTitle(c.title);
    st.lockSession(c.provider, c.model, c.mode);
    if (wasUnread) {
      const newest = [...useChatStore.getState().messages]
        .reverse()
        .find((m) => m.type === "ai-response");
      if (newest) st.setResume({ messageId: newest.id });
    }
    mode = c.mode;
    provider = c.provider;
    model = c.model;
    emit();
  },
  delete: async () => {},
  rename: async () => {},
  updateProjects: async (fn: (prev: unknown[]) => unknown[]) => {
    plugin.settings.projects = fn(plugin.settings.projects ?? []) as never;
    settingsListeners.forEach((cb) => cb());
  },
  onChange: (cb: () => void) => {
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
} as unknown as ChatSession;

window.__chat = useChatStore;

const host = document.getElementById("app");
const chromeHost = document.getElementById("preview-chrome");
let activeRoot: ReturnType<typeof createRoot> | null = null;
let activeCleanup: (() => void) | null = null;

function clearHost() {
  activeCleanup?.();
  activeCleanup = null;
  activeRoot?.unmount();
  activeRoot = null;
  if (host) host.textContent = "";
  for (const modal of Array.from(document.querySelectorAll(".modal-container"))) {
    modal.remove();
  }
}

async function mountScenario(scenario: ScenarioId): Promise<void> {
  clearHost();
  if (!host) return;

  useChatStore.getState().newChat();
  plugin.settings.startupChatMode = scenario === "dashboard" ? "dashboard" : "last";

  if (scenario === "thread") {
    const st = useChatStore.getState();
    st.setMessages(threadMessages as never);
    st.setCurrentChatId("2");
    st.setCurrentChatTitle("What did I write about spaced repetition?");
    st.lockSession("openai", "gpt-5", "vault-qa");
  }

  if (scenario === "settings") {
    const { CorvusSettingsTab } = await import("../../src/ui/SettingsTab");
    const tab = new CorvusSettingsTab({} as never, plugin as never) as unknown as {
      containerEl: HTMLElement;
      display: () => void;
    };
    const modal = document.createElement("div");
    modal.className = "modal mod-settings preview-settings-modal";
    const content = document.createElement("div");
    content.className = "modal-content vertical-tabs-container";
    const tabContent = document.createElement("div");
    tabContent.className = "vertical-tab-content-container";
    const inner = document.createElement("div");
    inner.className = "vertical-tab-content";
    tab.containerEl = document.createElement("div");
    tab.containerEl.className = "corvus-settings-preview";
    inner.appendChild(tab.containerEl);
    tabContent.appendChild(inner);
    content.appendChild(tabContent);
    modal.appendChild(content);
    host.appendChild(modal);
    tab.display();
    return;
  }

  activeRoot = createRoot(host);
  activeRoot.render(<CorvusApp plugin={plugin} session={session} />);

  const { hapticsOn, setHapticsEnabled } = await import("../../src/ui/haptics");
  setHapticsEnabled(true);
  activeCleanup = hapticsOn(host);

  if (scenario === "confirm") {
    const { ConfirmationModal } = await import("../../src/agent/ConfirmationModal");
    const { EN_US } = await import("../../src/i18n/en-us");
    const kind = params.get("file") ?? "md";
    const sample =
      kind === "ts"
        ? { path: "corvus-ai/review.ts", content: tsDemo }
        : kind === "txt"
          ? { path: "Inbox/dump.txt", content: "line 1\nline 2\nline 3" }
          : { path: "PROJECTS/CREATIVE SYSTEMS.md", content: mdDemo };
    const content = params.get("big") ? sample.content.repeat(6) : sample.content;
    const modal = new ConfirmationModal({} as never, {
      toolCall: {
        id: "call_1",
        name: "vault_create",
        arguments: { path: sample.path, content },
      },
      definition: {
        name: "vault_create",
        description: "Creates a new vault file with the given content.",
        parameters: { type: "object", properties: {}, required: [] },
      } as never,
      strings: EN_US.agent,
    });
    void modal.openAndWait();
  }

  if (scenario === "ask") {
    const { requestUserAnswers, clearPendingAsk } = await import("../../src/core/askBridge");
    const { formatAskResult } = await import("../../src/agent/toolSchemas");
    const { notifyUser } = await import("../../src/core/notifications");
    const st = useChatStore.getState();
    st.setCurrentChatId("ask-demo");
    st.setCurrentChatTitle("Weekly review setup");
    st.lockSession("openai", "gpt-5", "agent");
    st.addMessage({
      type: "user",
      content: "Organize my 2026 project notes into a clean weekly review.",
    });
    const actId = st.addMessage({
      type: "ai-comment",
      content: "",
      activity: {
        phase: "pending",
        toolName: "ask_user",
        iconPending: "help-circle",
        iconDone: "check-circle-2",
        pendingText: "Waiting for your answer…",
        doneText: "Answered",
      },
    });
    st.setCorvusVisible(false);
    const notice = notifyUser(plugin as never, {
      kind: "question",
      chatId: "ask-demo",
      title: "Question",
      detail: "Where should the weekly review note live?",
    });
    const approvalNotice = notifyUser(plugin as never, {
      kind: "approval",
      chatId: "ask-demo",
      title: "Approval",
      detail: "vault_create · Weekly Review.md",
    });
    const doneNotice = notifyUser(plugin as never, {
      kind: "finished",
      chatId: "ask-demo",
      title: "Done",
      detail: "Weekly review ready",
    });
    st.setCorvusVisible(true);
    const prevCleanup = activeCleanup;
    activeCleanup = () => {
      notice.dismiss();
      approvalNotice.dismiss();
      doneNotice.dismiss();
      clearPendingAsk();
      prevCleanup?.();
    };
    void requestUserAnswers("ask-demo", [
      {
        question: "Where should the weekly review note live?",
        options: ["10 Projects/Weekly Review.md", "Daily Notes/2026-W50.md", "Vault root"],
      },
      {
        question: "Which sections should I include?",
        options: ["Open tasks", "Finished wins", "Blockers", "Next week goals"],
        multiSelect: true,
      },
    ]).then((res) => {
      notice.dismiss();
      const formatted = formatAskResult(res);
      useChatStore.getState().updateActivity(actId, {
        phase: res.status === "answered" ? "done" : "failed",
        detail: formatted,
      });
      useChatStore.getState().addMessage({
        type: "ai-response",
        content:
          res.status === "answered"
            ? `Got it! Here is what you picked:\n\n\`\`\`\n${formatted}\n\`\`\`\n\nI will structure the weekly review accordingly.`
            : "No problem, I will use sensible defaults for the weekly review.",
      });
    });
  }
}

function syncUrl() {
  const next = new URLSearchParams(location.search);
  next.set("s", state.scenario);
  next.set("theme", state.theme);
  next.set("device", state.device);
  if (state.kb > 0) next.set("kb", String(state.kb));
  else next.delete("kb");
  if (!state.chrome) next.set("chrome", "0");
  else next.delete("chrome");
  history.replaceState(null, "", `?${next.toString()}`);
}

const toolbarListeners = new Set<() => void>();
const notifyToolbar = () => toolbarListeners.forEach((fn) => fn());

async function applyState(patch: Partial<PreviewState>): Promise<void> {
  const scenarioChanged =
    patch.scenario !== undefined && patch.scenario !== state.scenario;
  const deviceChanged = patch.device !== undefined && patch.device !== state.device;

  Object.assign(state, patch);
  setPreviewPlatform(state.device);
  window.__previewLayoutSync?.({
    theme: state.theme,
    device: state.device,
    kb: state.kb,
  });
  syncUrl();
  if (scenarioChanged || deviceChanged) {
    await mountScenario(state.scenario);
  }
  notifyToolbar();
}

function PreviewToolbar() {
  const [, bump] = useState(0);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    const fn = () => bump((n) => n + 1);
    toolbarListeners.add(fn);
    return () => {
      toolbarListeners.delete(fn);
    };
  }, []);

  if (!state.chrome) return null;

  if (collapsed) {
    return (
      <div className="preview-toolbar">
        <button type="button" onClick={() => setCollapsed(false)}>
          Preview
        </button>
      </div>
    );
  }

  return (
    <div className="preview-toolbar">
      <select
        aria-label="Preview scenario"
        value={state.scenario}
        onChange={(e) =>
          void applyState({ scenario: (e.target as HTMLSelectElement).value as ScenarioId })
        }
      >
        {SCENARIOS.map((s) => (
          <option key={s.id} value={s.id}>
            {s.label}
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={() => void applyState({ theme: state.theme === "dark" ? "light" : "dark" })}
      >
        {state.theme === "dark" ? "Light" : "Dark"}
      </button>
      <button
        type="button"
        onClick={() =>
          void applyState({ device: state.device === "mobile" ? "desktop" : "mobile" })
        }
      >
        {state.device === "mobile" ? "Desktop" : "Mobile"}
      </button>
      {state.device === "mobile" && (
        <button
          type="button"
          onClick={() => void applyState({ kb: state.kb > 0 ? 0 : 300 })}
        >
          {state.kb > 0 ? "KB off" : "KB 300"}
        </button>
      )}
      <button type="button" onClick={() => void mountScenario(state.scenario)}>
        Reset
      </button>
      <button type="button" aria-label="Collapse toolbar" onClick={() => setCollapsed(true)}>
        x
      </button>
    </div>
  );
}

installAgentApi({
  getState: () => ({ ...state }),
  setState: applyState,
  reset: () => mountScenario(state.scenario),
});

if (chromeHost) {
  createRoot(chromeHost).render(<PreviewToolbar />);
}

void mountScenario(state.scenario);
