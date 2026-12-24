import { describe, it, expect } from "vitest";
import { TFile, TFolder } from "obsidian";
import {
  TOOL_DEFINITIONS,
  formatAskResult,
  getToolDefinition,
  parseAskQuestions,
} from "../src/agent/toolSchemas";
import {
  cancelAsk,
  clearPendingAsk,
  requestUserAnswers,
  submitAskAnswers,
} from "../src/core/askBridge";
import { useChatStore } from "../src/store/chat";
import {
  toolVaultList,
  toolVaultRead,
  toolVaultCreate,
  toolVaultCreateFolder,
  toolVaultEdit,
  toolVaultMove,
  toolVaultDelete,
  normalizePath,
  isTransientError,
} from "../src/agent/tools";
import {
  getConfigDir,
  resolveAllowedConfigDir,
  resolveAllowedConfigFile,
} from "../src/agent/configAccess";

function makeApp() {
  const files = new Map<string, string>();
  const nodes = new Map<string, TFile | TFolder>();

  const trash: string[] = [];
  const renamed: Array<[string, string]> = [];
  const adapterAccess: string[] = [];

  const root = Object.assign(new TFolder(), { path: "", name: "", children: [] as unknown[] });
  nodes.set("", root);

  const parentOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
  const nameOf = (p: string) => p.slice(p.lastIndexOf("/") + 1);

  function register(node: TFile | TFolder, p: string) {
    nodes.set(p, node);
    const parent = nodes.get(parentOf(p)) as TFolder | undefined;
    if (parent) (parent.children as unknown[]).push(node);
  }
  function forget(p: string) {
    const node = nodes.get(p);
    const parent = nodes.get(parentOf(p)) as TFolder | undefined;
    if (parent && node) {
      const c = parent.children as unknown[];
      const i = c.indexOf(node);
      if (i >= 0) c.splice(i, 1);
    }
    nodes.delete(p);
  }

  const adapter = new Proxy(
    {},
    {
      get(_target, key) {
        adapterAccess.push(String(key));
        return () => {
          throw new Error(`adapter.${String(key)} must not be used`);
        };
      },
    }
  );

  const vault = {
    adapter,
    getRoot: () => root,
    getAbstractFileByPath: (p: string) => nodes.get(p) ?? null,
    async read(f: TFile) {
      return files.get((f as unknown as { path: string }).path) ?? "";
    },
    async create(p: string, c: string) {
      const f = Object.assign(new TFile(), { path: p, name: nameOf(p), extension: "md" });
      files.set(p, c);
      register(f, p);
      return f;
    },
    async createFolder(p: string) {
      const d = Object.assign(new TFolder(), { path: p, name: nameOf(p), children: [] as unknown[] });
      register(d, p);
      return d;
    },
    async process(f: TFile, fn: (s: string) => string) {
      const p = (f as unknown as { path: string }).path;
      const next = fn(files.get(p) ?? "");
      files.set(p, next);
      return next;
    },
  };

  const fileManager = {
    async renameFile(node: TFile | TFolder, destination: string) {
      const from = (node as unknown as { path: string }).path;
      renamed.push([from, destination]);
      forget(from);
      if (files.has(from)) {
        files.set(destination, files.get(from)!);
        files.delete(from);
      }
      (node as unknown as { path: string; name: string }).path = destination;
      (node as unknown as { path: string; name: string }).name = nameOf(destination);
      register(node, destination);
    },
    async trashFile(node: TFile | TFolder) {
      const p = (node as unknown as { path: string }).path;
      trash.push(p);
      forget(p);
      files.delete(p);
    },
  };
  return { app: { vault, fileManager }, files, trash, renamed, adapterAccess } as {
    app: unknown;
    files: Map<string, string>;
    trash: string[];
    renamed: Array<[string, string]>;
    adapterAccess: string[];
  };
}
function makeCtx(app: unknown, appDataPaths: string[] = []): any {
  return { app, vectorIndex: null, appDataPaths, embed: {} };
}

describe("path sandboxing against traversal", () => {
  const malicious = [
    "../secret.md",
    "../../etc/passwd",
    "notes/../../escape.md",
    "C:\\Windows\\System32",
    "drive:/x",
    "a/" + "b/".repeat(40) + "deep.md",
    "",
  ];
  for (const p of malicious) {
    it(`rejects "${p.slice(0, 24)}"`, async () => {
      const { app, files } = makeApp();
      const ctx = makeCtx(app);
      await expect(toolVaultRead(ctx, { path: p })).rejects.toThrow();

      expect(files.size).toBe(0);
    });
  }

  it("accepts a normal path and reads the existing file", async () => {
    const { app } = makeApp();
    const ctx = makeCtx(app);
    await toolVaultCreate(ctx, { path: "notes/ok.md", content: "hi" });
    expect(await toolVaultRead(ctx, { path: "notes/ok.md" })).toBe("hi");
  });
});

describe("hidden folders are off limits to the agent", () => {
  const forbidden = [
    ".obsidian/plugins/x/main.js",
    ".obsidian/app.json",
    ".corvus/chats/some.md",
    ".git/config",
    ".trash/note.md",
    "notes/.obsidian/x.json",
    "a/.git/config",
  ];
  for (const p of forbidden) {
    it(`rejects "${p}"`, () => {
      expect(() => normalizePath(p)).toThrow(/hidden folders/i);
    });
  }

  it("still accepts a regular note with a dot in its name", () => {
    expect(normalizePath("notes/v1.2.md")).toBe("notes/v1.2.md");
    expect(normalizePath("Dr. Smith/appointment.md")).toBe("Dr. Smith/appointment.md");
  });

  it("routes every tool through the sandbox", async () => {
    const { app, files } = makeApp();
    const ctx = makeCtx(app);
    const target = ".obsidian/plugins/evil/main.js";
    await expect(toolVaultCreate(ctx, { path: target, content: "x" })).rejects.toThrow(
      /hidden folders/i
    );
    await expect(toolVaultRead(ctx, { path: target })).rejects.toThrow(/hidden folders/i);
    await expect(
      toolVaultEdit(ctx, { path: target, oldStr: "a", newStr: "b" })
    ).rejects.toThrow(/hidden folders/i);
    await expect(toolVaultDelete(ctx, { path: target })).rejects.toThrow(/hidden folders/i);
    await expect(
      toolVaultMove(ctx, { from: "a.md", to: target })
    ).rejects.toThrow(/hidden folders/i);
    expect(files.size).toBe(0);
  });
});

describe("visible app storage (chat folder) is off limits to the agent", () => {
  it("normalizePath blocks the exact prefix and everything below it", () => {
    const folders = ["corvus/chats", ".corvus/index"];
    for (const p of ["corvus/chats", "corvus/chats/chat/c1.md", "corvus/chats/agent/x.md", ".corvus/index/embeddings.json"]) {
      expect(() => normalizePath(p, folders)).toThrow(/off limits/i);
    }

    expect(normalizePath("corvus/notes/plan.md", folders)).toBe("corvus/notes/plan.md");
    expect(normalizePath("corvus-chats/anything.md", folders)).toBe("corvus-chats/anything.md");
  });

  it("no tool writes into the visible app storage", async () => {
    const { app, files } = makeApp();
    const ctx = makeCtx(app, ["corvus/chats"]);
    await expect(
      toolVaultCreate(ctx, { path: "corvus/chats/chat/e.md", content: "x" })
    ).rejects.toThrow(/off limits/i);
    await expect(toolVaultRead(ctx, { path: "corvus/chats/chat/e.md" })).rejects.toThrow(
      /off limits/i
    );
    expect(files.size).toBe(0);
  });
});

describe("normalizePath", () => {
  it("normalizes slashes and strips the leading slash", () => {
    expect(normalizePath("/notes//a.md")).toBe("notes/a.md");
    expect(normalizePath("notes\\sub\\a.md")).toBe("notes/sub/a.md");
  });
  it("rejects .., drive colons and excessive depth", () => {
    expect(() => normalizePath("../x")).toThrow();
    expect(() => normalizePath("c:/x")).toThrow();
    expect(() => normalizePath("a/" + "b/".repeat(40) + "c")).toThrow();
    expect(() => normalizePath("")).toThrow();
  });
});

describe("isTransientError", () => {
  it("treats network, timeout, lock and busy errors as transient", () => {
    for (const m of ["network down", "Request timeout", "file is locked", "resource busy"]) {
      expect(isTransientError(m)).toBe(true);
    }
  });
  it("does not retry path or argument errors", () => {
    expect(isTransientError("File does not exist: a.md")).toBe(false);
    expect(isTransientError("String not found")).toBe(false);
    expect(isTransientError("")).toBe(false);
  });
});

describe("toolVaultCreate", () => {
  it("creates a file and refuses to overwrite an existing one", async () => {
    const { app } = makeApp();
    const ctx = makeCtx(app);
    await toolVaultCreate(ctx, { path: "a.md", content: "1" });
    await expect(toolVaultCreate(ctx, { path: "a.md", content: "2" })).rejects.toThrow(
      /already exists/i
    );
  });
});

describe("toolVaultEdit", () => {
  it("replaces a single occurrence", async () => {
    const { app, files } = makeApp();
    const ctx = makeCtx(app);
    await toolVaultCreate(ctx, { path: "a.md", content: "hello world" });
    await toolVaultEdit(ctx, { path: "a.md", oldStr: "world", newStr: "vault" });
    expect(files.get("a.md")).toBe("hello vault");
  });
  it("refuses when the string appears several times", async () => {
    const { app } = makeApp();
    const ctx = makeCtx(app);
    await toolVaultCreate(ctx, { path: "a.md", content: "x x x" });
    await expect(
      toolVaultEdit(ctx, { path: "a.md", oldStr: "x", newStr: "y" })
    ).rejects.toThrow(/appears 3x|ambig/i);
  });
  it("fails when the string is missing", async () => {
    const { app } = makeApp();
    const ctx = makeCtx(app);
    await toolVaultCreate(ctx, { path: "a.md", content: "abc" });
    await expect(
      toolVaultEdit(ctx, { path: "a.md", oldStr: "zzz", newStr: "y" })
    ).rejects.toThrow(/not found/i);
  });
});

describe("toolVaultMove and toolVaultDelete", () => {
  it("moves a file and refuses to overwrite the destination", async () => {
    const { app, files } = makeApp();
    const ctx = makeCtx(app);
    await toolVaultCreate(ctx, { path: "a.md", content: "1" });
    await toolVaultMove(ctx, { from: "a.md", to: "b.md" });
    expect(files.has("a.md")).toBe(false);
    expect(files.get("b.md")).toBe("1");

    await toolVaultCreate(ctx, { path: "c.md", content: "2" });
    await expect(toolVaultMove(ctx, { from: "c.md", to: "b.md" })).rejects.toThrow(
      /already exists/i
    );
  });

  it("moves through the file manager so links get rewritten", async () => {
    const { app, renamed } = makeApp();
    const ctx = makeCtx(app);
    await toolVaultCreate(ctx, { path: "a.md", content: "1" });
    await toolVaultMove(ctx, { from: "a.md", to: "sub/b.md" });
    expect(renamed).toEqual([["a.md", "sub/b.md"]]);
  });

  it("sends deleted files to the trash", async () => {
    const { app, files, trash } = makeApp();
    const ctx = makeCtx(app);
    await toolVaultCreate(ctx, { path: "a.md", content: "1" });
    const msg = await toolVaultDelete(ctx, { path: "a.md" });
    expect(files.has("a.md")).toBe(false);

    expect(trash).toEqual(["a.md"]);
    expect(msg).toMatch(/trash/i);
    await expect(toolVaultDelete(ctx, { path: "nope.md" })).rejects.toThrow(
      /does not exist/i
    );
  });

  it("never touches the vault adapter", async () => {
    const { app, adapterAccess } = makeApp();
    const ctx = makeCtx(app);
    await toolVaultCreateFolder(ctx, { path: "dir" });
    await toolVaultCreate(ctx, { path: "dir/a.md", content: "one" });
    await toolVaultRead(ctx, { path: "dir/a.md" });
    await toolVaultEdit(ctx, { path: "dir/a.md", oldStr: "one", newStr: "two" });
    await toolVaultMove(ctx, { from: "dir/a.md", to: "other/b.md" });
    await toolVaultDelete(ctx, { path: "other/b.md" });
    expect(adapterAccess).toEqual([]);
  });
});

describe("generate_image tool", () => {
  it("is registered in TOOL_DEFINITIONS", () => {
    expect(TOOL_DEFINITIONS.some((t) => t.name === "generate_image")).toBe(true);
  });

  it("is neither destructive nor irreversible because the image modal confirms it", () => {
    const def = getToolDefinition("generate_image");
    expect(def).toBeTruthy();
    expect(def!.destructive).toBe(false);
    expect(def!.irreversible).toBeFalsy();
  });

  it("requires the prompt parameter", () => {
    const def = getToolDefinition("generate_image")!;
    const params = def.parameters as {
      properties: Record<string, unknown>;
      required: string[];
    };
    expect(params.properties.prompt).toBeTruthy();
    expect(params.required).toContain("prompt");
  });
});

describe("ask_user schema and askBridge", () => {
  it("registers ask_user as interactive and non-destructive", () => {
    const def = getToolDefinition("ask_user");
    expect(def?.interactive).toBe(true);
    expect(def?.destructive).toBe(false);
    expect(def?.parameters.required).toContain("questions");
  });

  it("parses and caps questions and options and rejects empty input", () => {
    const qs = parseAskQuestions({
      questions: [
        { question: "  Scope? ", options: ["A", "", "B", "C", "D", "E", "F", "G"], multiSelect: true },
        { question: "Format?" },
        { question: "Third?" },
        { question: "Fourth ignored" },
      ],
    });
    expect(qs).toHaveLength(3);
    expect(qs[0]).toEqual({
      question: "Scope?",
      options: ["A", "B", "C", "D", "E", "F"],
      multiSelect: true,
    });
    expect(qs[1]).toEqual({ question: "Format?" });
    expect(() => parseAskQuestions({ questions: [] })).toThrow();
    expect(() => parseAskQuestions({ questions: [{ question: "  " }] })).toThrow();
  });

  it("formats answered and cancelled results", () => {
    expect(
      formatAskResult({
        status: "answered",
        answers: [{ question: "Scope?", selected: ["A"], customText: "plus tests" }],
      })
    ).toBe("Q: Scope?\nA: A, plus tests");
    expect(formatAskResult({ status: "cancelled", reason: "user" })).toMatch(/skipped/i);
    expect(formatAskResult({ status: "cancelled", reason: "aborted" })).toMatch(/interrupted/i);
  });

  it("resolves on submit, cancel, and abort while clearing store state", async () => {
    clearPendingAsk();
    const p1 = requestUserAnswers("chat-1", [{ question: "Pick one?", options: ["X", "Y"] }]);
    const ask1 = Object.values(useChatStore.getState().pendingAsks).find((a) => a.chatId === "chat-1");
    expect(ask1?.chatId).toBe("chat-1");
    expect(useChatStore.getState().waitingChatIds["chat-1"]).toBe(true);
    submitAskAnswers(ask1!.id, [{ question: "Pick one?", selected: ["X"], customText: "" }]);
    expect(await p1).toEqual({
      status: "answered",
      answers: [{ question: "Pick one?", selected: ["X"], customText: "" }],
    });
    expect(Object.keys(useChatStore.getState().pendingAsks)).toHaveLength(0);
    expect(useChatStore.getState().waitingChatIds["chat-1"]).toBeUndefined();

    const p2 = requestUserAnswers("chat-2", [{ question: "Skip?" }]);
    const ask2 = Object.values(useChatStore.getState().pendingAsks).find((a) => a.chatId === "chat-2");
    cancelAsk(ask2!.id, "user");
    expect(await p2).toEqual({ status: "cancelled", reason: "user" });

    const ac = new AbortController();
    const p3 = requestUserAnswers("chat-3", [{ question: "Abort?" }], ac.signal);
    ac.abort();
    expect(await p3).toEqual({ status: "cancelled", reason: "aborted" });
    expect(Object.keys(useChatStore.getState().pendingAsks)).toHaveLength(0);
  });

  it("keeps concurrent ask_user prompts isolated per chat", async () => {
    clearPendingAsk();
    const p1 = requestUserAnswers("chat-1", [{ question: "Q1?" }]);
    const p2 = requestUserAnswers("chat-2", [{ question: "Q2?" }]);
    const asks = Object.values(useChatStore.getState().pendingAsks);
    expect(asks).toHaveLength(2);
    expect(useChatStore.getState().waitingChatIds).toEqual({ "chat-1": true, "chat-2": true });

    const a2 = asks.find((a) => a.chatId === "chat-2")!;
    const a1 = asks.find((a) => a.chatId === "chat-1")!;
    submitAskAnswers(a2.id, [{ question: "Q2?", selected: ["B"], customText: "" }]);
    expect(await p2).toEqual({
      status: "answered",
      answers: [{ question: "Q2?", selected: ["B"], customText: "" }],
    });
    expect(useChatStore.getState().waitingChatIds).toEqual({ "chat-1": true });

    submitAskAnswers(a1.id, [{ question: "Q1?", selected: ["A"], customText: "" }]);
    expect(await p1).toEqual({
      status: "answered",
      answers: [{ question: "Q1?", selected: ["A"], customText: "" }],
    });
    expect(useChatStore.getState().waitingChatIds).toEqual({});
  });
});

describe("withPathLock", () => {
  it("serializes writes to the same path while allowing different paths in parallel", async () => {
    const { withPathLock } = await import("../src/agent/tools");
    const order: string[] = [];
    let releaseFirst!: () => void;
    const gate = new Promise<void>((r) => {
      releaseFirst = r;
    });

    const first = withPathLock(["notes/a.md"], async () => {
      order.push("a1-start");
      await gate;
      order.push("a1-end");
    });
    const secondSame = withPathLock(["/notes//a.md"], async () => {
      order.push("a2-start");
    });
    const parallelOther = withPathLock(["notes/b.md"], async () => {
      order.push("b-run");
    });

    await parallelOther;
    expect(order).toEqual(["a1-start", "b-run"]);
    releaseFirst();
    await Promise.all([first, secondSame]);
    expect(order).toEqual(["a1-start", "b-run", "a1-end", "a2-start"]);
  });

  it("canonicalizes multi-path locks in sorted order without deadlocking", async () => {
    const { withPathLock } = await import("../src/agent/tools");
    const done: string[] = [];
    await Promise.all([
      withPathLock(["notes/b.md", "notes/a.md"], async () => {
        done.push("first");
      }),
      withPathLock(["notes/a.md", "notes/b.md"], async () => {
        done.push("second");
      }),
    ]);
    expect(done).toHaveLength(2);
  });
});

function makeConfigApp(configDir: string, adapterFiles: Record<string, string>) {
  const { app, files } = makeApp();
  const vault = (app as { vault: Record<string, unknown> }).vault;
  vault.configDir = configDir;
  const allPaths = Object.keys(adapterFiles);

  function dirExists(dir: string): boolean {
    if (dir === configDir) return allPaths.length > 0;
    return allPaths.some((p) => p.startsWith(dir + "/"));
  }

  vault.adapter = {
    async exists(p: string) {
      return p in adapterFiles || dirExists(p);
    },
    async read(p: string) {
      if (!(p in adapterFiles)) throw new Error(`ENOENT: ${p}`);
      return adapterFiles[p];
    },
    async list(dir: string) {
      const prefix = dir + "/";
      const subFolders = new Set<string>();
      const subFiles = new Set<string>();
      for (const p of allPaths) {
        if (!p.startsWith(prefix)) continue;
        const rest = p.slice(prefix.length);
        const slash = rest.indexOf("/");
        if (slash === -1) subFiles.add(p);
        else subFolders.add(`${dir}/${rest.slice(0, slash)}`);
      }
      return {
        folders: Array.from(subFolders),
        files: Array.from(subFiles),
      };
    },
  };
  return { app, files };
}

describe("allowlisted Obsidian config access", () => {
  it("validates configDir and resolves only allowlisted files and folders", () => {
    expect(getConfigDir({ vault: { configDir: ".obsidian" } } as any)).toBe(".obsidian");
    expect(getConfigDir({ vault: { configDir: " /custom-cfg/ " } } as any)).toBe("custom-cfg");
    for (const bad of ["", "   ", "../.obsidian", ".obsidian\\x", "a:b", "a/\0b", undefined]) {
      expect(getConfigDir({ vault: { configDir: bad } } as any)).toBeNull();
    }

    const allowed = [
      [".obsidian/community-plugins.json", ".obsidian/community-plugins.json"],
      ["/.obsidian/app.json", ".obsidian/app.json"],
      [".obsidian/plugins/dataview/manifest.json", ".obsidian/plugins/dataview/manifest.json"],
      [".obsidian/snippets/cards.css", ".obsidian/snippets/cards.css"],
    ];
    for (const [input, expected] of allowed) {
      expect(resolveAllowedConfigFile(input, ".obsidian")).toBe(expected);
    }

    const blocked = [
      ".obsidian/plugins/dataview/data.json",
      ".obsidian/plugins/dataview/main.js",
      ".obsidian/plugins/.git/manifest.json",
      ".obsidian/workspace.json",
      ".obsidian/workspace-mobile.json",
      ".obsidian/snippets/.hidden.css",
      ".obsidian/snippets/.css",
      ".obsidian/snippets/cards.CSS",
      ".obsidian/snippets/sub/cards.css",
      ".obsidian\\app.json",
      ".obsidian/app.json\0",
      ".obsidian/../secret.md",
      ".git/config",
    ];
    for (const bad of blocked) {
      expect(resolveAllowedConfigFile(bad, ".obsidian"), bad).toBeNull();
    }

    expect(resolveAllowedConfigDir(".obsidian", ".obsidian")).toBe(".obsidian");
    expect(resolveAllowedConfigDir(".obsidian/plugins", ".obsidian")).toBe(".obsidian/plugins");
    expect(resolveAllowedConfigDir(".obsidian/plugins/dataview", ".obsidian")).toBe(
      ".obsidian/plugins/dataview"
    );
    expect(resolveAllowedConfigDir(".obsidian/snippets", ".obsidian")).toBe(".obsidian/snippets");
    expect(resolveAllowedConfigDir(".obsidian/themes", ".obsidian")).toBeNull();
    expect(resolveAllowedConfigDir(".obsidian/plugins/.git", ".obsidian")).toBeNull();
  });

  it("lists and reads allowlisted config files only when opt-in is enabled and blocks all writes", async () => {
    const { app } = makeConfigApp(".obsidian-mobile", {
      ".obsidian-mobile/community-plugins.json": '["dataview","corvus"]',
      ".obsidian-mobile/workspace.json": '{"secret":true}',
      ".obsidian-mobile/plugins/dataview/manifest.json": '{"id":"dataview","name":"Dataview"}',
      ".obsidian-mobile/plugins/dataview/data.json": '{"apiKey":"sk-secret"}',
      ".obsidian-mobile/plugins/dataview/main.js": "console.log(1)",
      ".obsidian-mobile/snippets/cards.css": ".card { color: red; }",
      ".obsidian-mobile/snippets/.hidden.css": ".secret {}",
      ".obsidian-mobile/themes/minimal/theme.css": "body {}",
    });

    const ctxOff = makeCtx(app);
    await expect(
      toolVaultRead(ctxOff, { path: ".obsidian-mobile/community-plugins.json" })
    ).rejects.toThrow(/hidden folders/i);

    const ctxOn = { ...makeCtx(app), allowObsidianConfig: true };
    const rootList = await toolVaultList(ctxOn, {});
    expect(rootList).toContain("📁 .obsidian-mobile");

    const cfgList = await toolVaultList(ctxOn, { folder: ".obsidian-mobile" });
    expect(cfgList).toContain("📄 .obsidian-mobile/community-plugins.json");
    expect(cfgList).toContain("📁 .obsidian-mobile/plugins");
    expect(cfgList).toContain("📁 .obsidian-mobile/snippets");
    expect(cfgList).not.toContain("workspace.json");
    expect(cfgList).not.toContain("themes");

    const pluginList = await toolVaultList(ctxOn, {
      folder: ".obsidian-mobile/plugins/dataview",
    });
    expect(pluginList).toContain("manifest.json");
    expect(pluginList).not.toContain("data.json");
    expect(pluginList).not.toContain("main.js");

    const snippetList = await toolVaultList(ctxOn, { folder: ".obsidian-mobile/snippets" });
    expect(snippetList).toContain("cards.css");
    expect(snippetList).not.toContain(".hidden.css");

    expect(
      await toolVaultRead(ctxOn, { path: ".obsidian-mobile/community-plugins.json" })
    ).toBe('["dataview","corvus"]');
    expect(
      await toolVaultRead(ctxOn, { path: ".obsidian-mobile/plugins/dataview/manifest.json" })
    ).toContain("Dataview");
    expect(
      await toolVaultRead(ctxOn, { path: ".obsidian-mobile/snippets/cards.css" })
    ).toBe(".card { color: red; }");

    await expect(
      toolVaultRead(ctxOn, { path: ".obsidian-mobile/plugins/dataview/data.json" })
    ).rejects.toThrow(/hidden folders/i);
    await expect(
      toolVaultRead(ctxOn, { path: ".obsidian-mobile/workspace.json" })
    ).rejects.toThrow(/hidden folders/i);
    await expect(
      toolVaultRead(ctxOn, { path: ".obsidian-mobile/app.json" })
    ).rejects.toThrow(/does not exist/i);

    await expect(
      toolVaultCreate(ctxOn, { path: ".obsidian-mobile/app.json", content: "{}" })
    ).rejects.toThrow(/hidden folders/i);
    await expect(
      toolVaultEdit(ctxOn, {
        path: ".obsidian-mobile/community-plugins.json",
        oldStr: "dataview",
        newStr: "x",
      })
    ).rejects.toThrow(/hidden folders/i);
    await expect(
      toolVaultDelete(ctxOn, { path: ".obsidian-mobile/community-plugins.json" })
    ).rejects.toThrow(/hidden folders/i);
    await expect(
      toolVaultMove(ctxOn, {
        from: ".obsidian-mobile/community-plugins.json",
        to: "leaked.json",
      })
    ).rejects.toThrow(/hidden folders/i);
  });

  it("does not duplicate a non-dot custom configDir already listed in vault root", async () => {
    const { app } = makeConfigApp("obsidian-cfg", {
      "obsidian-cfg/community-plugins.json": "[]",
    });
    const ctxOn = { ...makeCtx(app), allowObsidianConfig: true };
    await toolVaultCreateFolder(ctxOn, { path: "obsidian-cfg" });
    const rootList = await toolVaultList(ctxOn, {});
    const matches = rootList.match(/📁 obsidian-cfg/g) ?? [];
    expect(matches).toHaveLength(1);
  });
});
