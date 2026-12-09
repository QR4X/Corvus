import type { App } from "obsidian";
import { describe, it, expect } from "vitest";
import { chatIndexSignature } from "../src/core/chatIndex";
import {
  renderChatMarkdown,
  parseChatMarkdown,
  summaryFromFrontmatter,
  isExpiredChat,
  archiveChat,
  listAllChats,
  pruneExpiredChats,
  type ChatData,
} from "../src/core/chatPersistence";

const baseChat: ChatData = {
  id: "abc123",
  title: "Test chat",
  date: "2026-06-10T12:00:00.000Z",
  mode: "chat",
  provider: "anthropic",
  model: "claude-fable-5",
  effort: "high",
  tokensIn: 1234,
  tokensOut: 567,
  persona: "You are a pirate.",
  messages: [
    { type: "user", content: "Explain recursion", timestamp: 1_700_000_000_000 },
    {
      type: "ai-response",
      content: "Recursion is when...\n\n```js\nfunction f() { return f(); }\n```\n\n---\n\nend",
      timestamp: 1_700_000_001_000,
      reaction: "like",
    },
  ],
};

describe("chat persistence round-trip", () => {
  it("preserves failed responses with completed tool actions", () => {
    const chat: ChatData = { ...baseChat, messages: [{
      type: "ai-response", content: "[Error] output limit", timestamp: 1, isError: true,
      agentSteps: [{ id: "call-1", name: "vault_read", arguments: { path: "a.md" }, result: "already read", ok: true }],
    }] };
    expect(parseChatMarkdown(renderChatMarkdown(chat))).toEqual(chat);
  });
  it("keeps every chat field, including code blocks, --- and reactions", () => {
    const restored = parseChatMarkdown(renderChatMarkdown(baseChat));
    expect(restored).toEqual(baseChat);
  });

  it("keeps a missing persona undefined instead of an empty string", () => {
    const noPersona: ChatData = { ...baseChat, persona: undefined };
    const restored = parseChatMarkdown(renderChatMarkdown(noPersona));
    expect(restored.persona).toBeUndefined();
  });

  it("does not add a reaction field to messages without one", () => {
    const restored = parseChatMarkdown(renderChatMarkdown(baseChat));
    expect("reaction" in restored.messages[0]).toBe(false);
    expect(restored.messages[1].reaction).toBe("like");
  });

  it("keeps titles with YAML special characters intact", () => {
    const tricky: ChatData = {
      ...baseChat,
      title: 'Chat: "quotes", colons & commas',
      messages: [{ type: "user", content: "hi", timestamp: 1 }],
    };
    const restored = parseChatMarkdown(renderChatMarkdown(tricky));
    expect(restored.title).toBe(tricky.title);
  });

  it("restores tokens and timestamps as numbers", () => {
    const restored = parseChatMarkdown(renderChatMarkdown(baseChat));
    expect(restored.tokensIn).toBe(1234);
    expect(restored.tokensOut).toBe(567);
    expect(restored.messages[0].timestamp).toBe(1_700_000_000_000);
  });

  it("handles a chat without messages", () => {
    const empty: ChatData = { ...baseChat, messages: [] };
    const restored = parseChatMarkdown(renderChatMarkdown(empty));
    expect(restored.messages).toEqual([]);
    expect(restored.id).toBe("abc123");
  });

  it("throws on invalid frontmatter", () => {
    expect(() => parseChatMarkdown("no frontmatter here")).toThrow();
  });

  it("keeps agentSteps whose result contains '-->' and lists tools_used in frontmatter", () => {
    const steps = [
      {
        id: "c1",
        name: "vault_create",
        arguments: { path: "notes/project.md", content: "x" },
        result: "created <!-- note --> ok",
        ok: true,
      },
      { id: "c2", name: "vault_search", arguments: { query: "architecture" }, result: "3 hits", ok: true },
    ];
    const chat: ChatData = {
      ...baseChat,
      messages: [
        { type: "user", content: "create the project", timestamp: 1 },
        { type: "ai-response", content: "Done", timestamp: 2, agentSteps: steps },
      ],
    };
    const md = renderChatMarkdown(chat);

    expect(md).toContain("tools_used:");
    expect(md).toContain("vault_create notes/project.md");

    const r = parseChatMarkdown(md);
    expect(r.messages[1].agentSteps).toEqual(steps);
    expect(r.messages[1].content).toBe("Done");
  });

  it.each([
    ["openai", "gpt-4o"],
    ["anthropic", "claude-fable-5"],
    ["openrouter", "anthropic/claude-3.5-sonnet"],
    ["openrouter", "meta-llama/llama-3.1-8b-instruct:free"],
    ["nim", "nvidia/llama-3.3-nemotron-super-49b-v1.5"],
    ["gemini", "gemini-2.5-flash-image"],
    ["ollama", "qwen2.5:14b"],
  ])("keeps provider=%s model=%s through a round-trip", (provider, model) => {
    const chat: ChatData = { ...baseChat, provider, model };
    const r = parseChatMarkdown(renderChatMarkdown(chat));
    expect(r.provider).toBe(provider);
    expect(r.model).toBe(model);
  });

  it("persists attachments as small descriptors with an exact round-trip", () => {
    const chat: ChatData = {
      ...baseChat,
      messages: [
        {
          type: "user",
          content: "look at the screenshot",
          timestamp: 1,
          attachments: [
            {
              type: "image",
              path: "corvus-ai/generation/images/1700-print.png",
              name: "print.png",
              mimeType: "image/png",
            },
            { type: "note", path: "PROJECTS/FRAMEWORKS.md" },
            { type: "pdf", name: "contract.pdf" },
            { type: "audio", path: "corvus-ai/generation/audio/1800-speech.webm", durationMs: 1200 },
            { type: "image", path: "https://example.com/photo.png", name: "photo.png" },
          ],
        },
      ],
    };
    const md = renderChatMarkdown(chat);

    expect(md).not.toContain("data:image");
    const r = parseChatMarkdown(md);

    expect(r.messages[0].content).toBe("look at the screenshot");
    expect(r.messages[0].attachments).toEqual(chat.messages[0].attachments);
  });

  it("does not add an attachments field to messages sent without one", () => {
    const md = renderChatMarkdown(baseChat);
    expect(md).not.toContain("corvus-att:");
    const r = parseChatMarkdown(md);
    expect("attachments" in r.messages[0]).toBe(false);
  });
});

describe("legacy axxa markers", () => {
  it("parses old chats with axxa markers, keeping timestamps and agentSteps", () => {
    const oldMd = `---
id: "old1"
title: "Old chat"
date: "2026-10-01T10:00:00.000Z"
mode: "agent"
provider: "openrouter"
model: "deepseek/deepseek-v4-flash-0731"
effort: "low"
tokens_in: 100
tokens_out: 50
message_count: 2
tags:
  - axxa-chat
  - axxa-mode-agent
---

## You
<!-- axxa: ts=1792000000000 -->

Question

## Assistant
<!-- axxa: ts=1792000001000 -->

Answer

<!-- axxa-steps: ${Buffer.from(JSON.stringify([{ id: "s1", name: "vault_search", arguments: { query: "x" }, result: "ok", ok: true }])).toString("base64")} -->
`;
    const chat = parseChatMarkdown(oldMd);
    expect(chat.messages[0].timestamp).toBe(1792000000000);
    expect(chat.messages[1].timestamp).toBe(1792000001000);
    expect(chat.messages[1].agentSteps?.[0].name).toBe("vault_search");
    expect(chat.messages[1].content).toBe("Answer");
  });

  it("does not leak axxa comments into the content", () => {
    const md = renderChatMarkdown(baseChat);
    const oldMd = md.replaceAll("corvus:", "axxa:").replaceAll("corvus-steps:", "axxa-steps:").replaceAll("corvus-att:", "axxa-att:");
    const r = parseChatMarkdown(oldMd);
    expect(r.messages[1].content).toBe(baseChat.messages[1].content);
  });
});

describe("chat starred", () => {
  it("survives a round-trip when starred", () => {
    const starred: ChatData = { ...baseChat, starred: true };
    const md = renderChatMarkdown(starred);
    expect(md).toContain("starred: true");
    expect(parseChatMarkdown(md).starred).toBe(true);
  });

  it("comes back undefined, not false, when absent", () => {
    const md = renderChatMarkdown(baseChat);
    expect(md).not.toContain("starred:");
    const r = parseChatMarkdown(md);
    expect(r.starred).toBeUndefined();
    expect(r).toEqual(baseChat);
  });

  it("leaves no residue in frontmatter when unstarred", () => {
    const off: ChatData = { ...baseChat, starred: false };
    const md = renderChatMarkdown(off);
    expect(md).not.toContain("starred:");
    expect(parseChatMarkdown(md).starred).toBeUndefined();
  });

  it("summaryFromFrontmatter accepts a boolean from metadataCache and a string from our parser", () => {
    const base = { id: "x", date: "2026-01-01", title: "t" };
    expect(summaryFromFrontmatter({ ...base, starred: true }, "chat", "p.md").starred).toBe(true);
    expect(summaryFromFrontmatter({ ...base, starred: "true" }, "chat", "p.md").starred).toBe(true);
    expect(summaryFromFrontmatter(base, "chat", "p.md").starred).toBe(false);

    expect(summaryFromFrontmatter({ ...base, starred: "yes" }, "chat", "p.md").starred).toBe(false);
  });
});

describe("chatIndexSignature", () => {
  const chat = (over: Record<string, unknown> = {}) => ({
    id: "a",
    title: "t",
    date: "2026-09-16T10:00:00.000Z",
    mode: "agent",
    provider: "openai",
    model: "gpt-5",
    effort: "",
    tokensIn: 0,
    tokensOut: 0,
    messageCount: 2,
    toolCount: 3,
    filePath: "p",
    starred: false,
    preview: "moved 18 notes",
    ...over,
  }) as Parameters<typeof chatIndexSignature>[0][number];

  it("gives equal lists the same signature", () => {
    expect(chatIndexSignature([chat()])).toBe(chatIndexSignature([chat()]));
  });

  it("changes when anything the card shows changes", () => {
    const base = chatIndexSignature([chat()]);
    const changes = [
      { title: "other" },
      { date: "2026-09-17T10:00:00.000Z" },
      { model: "gpt-5-mini" },
      { messageCount: 3 },
      { tokensIn: 10 },
      { tokensOut: 10 },
      { toolCount: 4 },
      { starred: true },
      { preview: "something else" },
    ];
    for (const m of changes) {
      expect(chatIndexSignature([chat(m)])).not.toBe(base);
    }
  });

  it("does not treat an old index without the preview field as current", () => {
    const old = { ...chat(), preview: undefined } as Parameters<typeof chatIndexSignature>[0][number];
    expect(chatIndexSignature([old])).not.toBe(chatIndexSignature([chat()]));
  });

  it("changes when the number of chats changes", () => {
    expect(chatIndexSignature([chat(), chat({ id: "b" })])).not.toBe(
      chatIndexSignature([chat()])
    );
  });

  it("gives an empty list its own signature", () => {
    expect(chatIndexSignature([])).toBe("0:");
  });
});

function fakeVaultApp(initial: Record<string, string> = {}) {
  const files = new Map<string, string>(Object.entries(initial));
  const trashed: string[] = [];
  const adapter = {
    exists: async (p: string) =>
      files.has(p) || Array.from(files.keys()).some((k) => k.startsWith(`${p}/`)),
    mkdir: async () => {},
    read: async (p: string) => {
      const v = files.get(p);
      if (v === undefined) throw new Error(`missing ${p}`);
      return v;
    },
    write: async (p: string, data: string) => {
      files.set(p, data);
    },
    remove: async (p: string) => {
      files.delete(p);
    },
    trashSystem: async (p: string) => {
      files.delete(p);
      trashed.push(p);
      return true;
    },
    trashLocal: async (p: string) => {
      files.delete(p);
      trashed.push(p);
    },
    list: async (dir: string) => {
      const prefix = dir.replace(/\/+$/, "") + "/";
      const outFiles: string[] = [];
      const outFolders = new Set<string>();
      for (const k of files.keys()) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        const slash = rest.indexOf("/");
        if (slash === -1) outFiles.push(k);
        else outFolders.add(prefix + rest.slice(0, slash));
      }
      return { files: outFiles, folders: Array.from(outFolders) };
    },
  };
  const app = {
    vault: {
      adapter,
      getAbstractFileByPath: () => null,
    },
    fileManager: {
      trashFile: async () => {},
    },
    metadataCache: {
      getCache: () => null,
    },
  } as unknown as App;
  return { app, files, trashed };
}

describe("chat retention and archiving", () => {
  const now = Date.parse("2026-07-15T12:00:00.000Z");

  it("evaluates expiry while protecting disabled retention, starred chats, and invalid dates", () => {
    expect(isExpiredChat({ date: "2026-06-01T00:00:00.000Z", starred: false }, 30, now)).toBe(true);
    expect(isExpiredChat({ date: "2026-07-01T00:00:00.000Z", starred: false }, 30, now)).toBe(false);
    expect(isExpiredChat({ date: "2026-06-01T00:00:00.000Z", starred: true }, 30, now)).toBe(false);
    expect(isExpiredChat({ date: "2026-06-01T00:00:00.000Z", starred: false }, 0, now)).toBe(false);
    expect(isExpiredChat({ date: "not-a-date", starred: false }, 30, now)).toBe(false);
  });

  it("archives expired chats into <chatsPath>/archive/<mode>/ and excludes them from listAllChats", async () => {
    const oldChat = renderChatMarkdown({ ...baseChat, id: "old1", date: "2026-05-01T00:00:00.000Z" });
    const freshChat = renderChatMarkdown({ ...baseChat, id: "new1", date: "2026-07-10T00:00:00.000Z" });
    const starredChat = renderChatMarkdown({
      ...baseChat,
      id: "star1",
      date: "2026-05-01T00:00:00.000Z",
      starred: true,
    });
    const { app, files } = fakeVaultApp({
      "corvus/chats/chat/old1.md": oldChat,
      "corvus/chats/chat/new1.md": freshChat,
      "corvus/chats/chat/star1.md": starredChat,
    });

    const pruned = await pruneExpiredChats(app, "corvus/chats", {
      retentionDays: 30,
      action: "archive",
      nowMs: now,
    });

    expect(pruned).toEqual(["old1"]);
    expect(files.has("corvus/chats/chat/old1.md")).toBe(false);
    expect(files.get("corvus/chats/archive/chat/old1.md")).toBe(oldChat);
    expect(files.has("corvus/chats/chat/new1.md")).toBe(true);
    expect(files.has("corvus/chats/chat/star1.md")).toBe(true);

    const listed = await listAllChats(app, "corvus/chats", 100);
    expect(listed.map((c) => c.id).sort()).toEqual(["new1", "star1"]);
  });

  it("trashes expired chats when action is delete and skips work when retentionDays is 0", async () => {
    const oldChat = renderChatMarkdown({
      ...baseChat,
      id: "old2",
      mode: "agent",
      date: "2026-05-01T00:00:00.000Z",
    });
    const { app, files, trashed } = fakeVaultApp({
      "corvus/chats/agent/old2.md": oldChat,
    });

    expect(
      await pruneExpiredChats(app, "corvus/chats", {
        retentionDays: 0,
        action: "delete",
        nowMs: now,
      })
    ).toEqual([]);
    expect(files.has("corvus/chats/agent/old2.md")).toBe(true);

    const pruned = await pruneExpiredChats(app, "corvus/chats", {
      retentionDays: 30,
      action: "delete",
      nowMs: now,
    });
    expect(pruned).toEqual(["old2"]);
    expect(files.has("corvus/chats/agent/old2.md")).toBe(false);
    expect(trashed).toEqual(["corvus/chats/agent/old2.md"]);
  });

  it("archiveChat is a safe no-op when the source file does not exist", async () => {
    const { app, files } = fakeVaultApp();
    await archiveChat(app, "corvus/chats", "chat", "missing");
    expect(files.size).toBe(0);
  });
});
