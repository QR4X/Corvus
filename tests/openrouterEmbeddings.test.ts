import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __setRequestUrl, type App, type TFile } from "obsidian";
import { openrouterProvider, nextPageUrl } from "../src/providers/openrouter";
import { embedItems } from "../src/rag/embeddings";
import { indexVault } from "../src/rag/indexer";
import { ProviderError } from "../src/providers/base";
import { registerDiscoveredEmbeddings } from "../src/rag/types";

beforeEach(() => {
  vi.stubGlobal("window", { setTimeout, clearTimeout });
});

afterEach(() => {
  __setRequestUrl(null);
  vi.unstubAllGlobals();
  registerDiscoveredEmbeddings([]);
});

describe("OpenRouter embeddings", () => {
  it("reads the new endpoint, follows pagination and does not filter by name", async () => {
    const urls: string[] = [];
    __setRequestUrl(async (o) => {
      const { url } = o as { url: string };
      urls.push(url);
      if (url === "https://openrouter.ai/api/v1/embeddings/models") {
        return {
          status: 200,
          json: {
            data: [{ id: "openai/text-embedding-3-small" }, { id: "baai/bge-m3" }],
            links: { next: "https://openrouter.ai/api/v1/embeddings/models?offset=2" },
          },
        };
      }
      return { status: 200, json: { data: [{ id: "nvidia/llama-nemotron-embed-vl-1b-v2:free" }], links: { next: null } } };
    });
    expect(await openrouterProvider.listEmbeddingModels("k")).toEqual([
      "baai/bge-m3",
      "nvidia/llama-nemotron-embed-vl-1b-v2:free",
      "openai/text-embedding-3-small",
    ]);
    expect(urls).toHaveLength(2);
  });

  it("falls back to the old catalog filtered by name when the new endpoint fails", async () => {
    __setRequestUrl(async (o) => {
      const { url } = o as { url: string };
      if (url.includes("/embeddings/models")) return { status: 404, json: {} };
      return { status: 200, json: { data: [{ id: "openai/gpt-5" }, { id: "openai/text-embedding-3-large" }] } };
    });
    expect(await openrouterProvider.listEmbeddingModels("k")).toEqual(["openai/text-embedding-3-large"]);
  });

  it("returns nothing without a key", async () => {
    expect(await openrouterProvider.listEmbeddingModels("")).toEqual([]);
  });

  it("follows the next page only on OpenRouter itself", () => {
    expect(nextPageUrl({ links: { next: "https://openrouter.ai/api/v1/embeddings/models?offset=20" } })).toMatch(/offset=20/);
    expect(nextPageUrl({ links: { next: "https://evil.example/x" } })).toBeNull();
    expect(nextPageUrl({ links: {} })).toBeNull();
    expect(nextPageUrl(null)).toBeNull();
  });

  it("batches text embeddings as string[] with OpenRouter headers and dimensions", async () => {
    const calls: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
    __setRequestUrl(async (o) => {
      const req = o as { url: string; headers: Record<string, string>; body: string };
      calls.push({ url: req.url, headers: req.headers, body: JSON.parse(req.body) as Record<string, unknown> });
      return {
        status: 200,
        json: {
          data: [
            { index: 0, embedding: [0.1, 0.2] },
            { index: 1, embedding: [0.3, 0.4] },
          ],
          usage: { prompt_tokens: 4, total_tokens: 4 },
        },
      };
    });

    const vecs = await embedItems(
      [
        { kind: "text", text: "first" },
        { kind: "text", text: "second" },
      ],
      { openrouterApiKey: "or-key" },
      "openai/text-embedding-3-small",
      512,
      "openrouter"
    );

    expect(vecs).toEqual([
      [0.1, 0.2],
      [0.3, 0.4],
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://openrouter.ai/api/v1/embeddings");
    expect(calls[0].headers["HTTP-Referer"]).toBe("https://github.com/QR4X/Corvus");
    expect(calls[0].headers["X-Title"]).toBe("Corvus");
    expect(calls[0].body).toEqual({
      model: "openai/text-embedding-3-small",
      input: ["first", "second"],
      dimensions: 512,
    });
  });

  it("wraps multimodal image inputs in content blocks and surfaces 403/400 errors", async () => {
    const bodies: Record<string, unknown>[] = [];
    __setRequestUrl(async (o) => {
      const req = o as { body: string };
      bodies.push(JSON.parse(req.body) as Record<string, unknown>);
      return {
        status: 200,
        json: { data: [{ index: 0, embedding: [1, 0] }] },
      };
    });

    const vecs = await embedItems(
      [{ kind: "image", dataUrl: "data:image/png;base64,AA==" }],
      { openrouterApiKey: "or-key" },
      "nvidia/llama-nemotron-embed-vl-1b-v2:free"
    );
    expect(vecs).toEqual([[1, 0]]);
    expect(bodies[0]).toEqual({
      model: "nvidia/llama-nemotron-embed-vl-1b-v2:free",
      input: [
        {
          content: [
            { type: "image_url", image_url: { url: "data:image/png;base64,AA==" } },
          ],
        },
      ],
    });

    __setRequestUrl(async () => ({ status: 403, text: "forbidden" }));
    await expect(
      embedItems(
        [{ kind: "image", dataUrl: "data:image/png;base64,AA==" }],
        { openrouterApiKey: "bad" },
        "nvidia/llama-nemotron-embed-vl-1b-v2:free"
      )
    ).rejects.toMatchObject({ code: "invalid-key" });

    __setRequestUrl(async () => ({ status: 400, text: "invalid image payload" }));
    await expect(
      embedItems(
        [{ kind: "image", dataUrl: "data:image/png;base64,AA==" }],
        { openrouterApiKey: "or-key" },
        "nvidia/llama-nemotron-embed-vl-1b-v2:free"
      )
    ).rejects.toThrow(/invalid image payload/);
  });
});

function makeVaultApp(notes: Record<string, string>) {
  const stored = new Map<string, string>();
  const tfiles = Object.keys(notes).map(
    (path) =>
      ({
        path,
        name: path.split("/").pop() ?? path,
        basename: (path.split("/").pop() ?? path).replace(/\.md$/, ""),
      }) as TFile
  );
  const app = {
    vault: {
      getMarkdownFiles: () => tfiles,
      getFiles: () => tfiles,
      cachedRead: async (f: TFile) => notes[f.path] ?? "",
      adapter: {
        exists: async (p: string) => stored.has(p),
        read: async (p: string) => stored.get(p) ?? "",
        write: async (p: string, c: string) => {
          stored.set(p, c);
        },
        remove: async (p: string) => {
          stored.delete(p);
        },
        mkdir: async () => {},
        stat: async (p: string) =>
          stored.has(p) ? { type: "file", ctime: 0, mtime: 0, size: stored.get(p)!.length } : null,
      },
    },
    metadataCache: {
      getFileCache: () => null,
    },
  } as unknown as App;
  return { app, stored };
}

describe("indexVault with OpenRouter", () => {
  it("syncs actual vector dim for discovered models and avoids full re-index on next run", async () => {
    let requests = 0;
    __setRequestUrl(async (o) => {
      requests++;
      const req = o as { body: string };
      const parsed = JSON.parse(req.body) as { input: string[] };
      return {
        status: 200,
        json: {
          data: parsed.input.map((_, index) => ({ index, embedding: [0.5, 0.5, 0.5, 0.5] })),
          usage: { prompt_tokens: 10, total_tokens: 10 },
        },
      };
    });

    const { app } = makeVaultApp({ "a.md": "hello world" });
    const opts = {
      app,
      creds: { openrouterApiKey: "or-key" },
      model: "baai/bge-m3",
      provider: "openrouter" as const,
      profile: "balanced",
      indexPath: ".corvus",
      excludePaths: [".corvus"],
    };

    const first = await indexVault(null, opts);
    expect(first.dim).toBe(4);
    expect(first.size).toBe(1);
    expect(requests).toBe(1);

    const second = await indexVault(first, opts);
    expect(second.dim).toBe(4);
    expect(second.size).toBe(1);
    expect(requests).toBe(1);
  });

  it("fails fast on 401 without mutating previous index and throws when all files fail", async () => {
    const { app: firstApp } = makeVaultApp({ "keep.md": "initial" });
    __setRequestUrl(async () => ({
      status: 200,
      json: { data: [{ index: 0, embedding: [1, 0] }] },
    }));
    const prev = await indexVault(null, {
      app: firstApp,
      creds: { openrouterApiKey: "or-key" },
      model: "baai/bge-m3",
      provider: "openrouter",
      profile: "balanced",
      indexPath: ".corvus",
      excludePaths: [".corvus"],
    });
    expect(prev.size).toBe(1);

    let calls = 0;
    __setRequestUrl(async () => {
      calls++;
      return { status: 401, text: "unauthorized" };
    });
    const { app: nextApp } = makeVaultApp({ "a.md": "one", "b.md": "two" });
    await expect(
      indexVault(prev, {
        app: nextApp,
        creds: { openrouterApiKey: "bad-key" },
        model: "baai/bge-m3",
        provider: "openrouter",
        profile: "balanced",
        indexPath: ".corvus",
        excludePaths: [".corvus"],
      })
    ).rejects.toBeInstanceOf(ProviderError);
    expect(calls).toBe(1);
    expect(prev.size).toBe(1);

    __setRequestUrl(async () => ({ status: 400, text: "bad model" }));
    await expect(
      indexVault(null, {
        app: nextApp,
        creds: { openrouterApiKey: "or-key" },
        model: "baai/bge-m3",
        provider: "openrouter",
        profile: "balanced",
        indexPath: ".corvus",
        excludePaths: [".corvus"],
      })
    ).rejects.toThrow(/All 2 files failed to embed.*bad model/);
  });
});
