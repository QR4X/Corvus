import { describe, it, expect } from "vitest";
import {
  getFreeDailyTokens,
  getModelCapabilities,
} from "../src/providers/modelCapabilities";
import { buildModelCatalog, byVendor } from "../src/ui/modelCatalog";
import { getContextWindow } from "../src/core/contextWindows";
import { prettyModelName } from "../src/providers/modelDescriptions";

describe("getFreeDailyTokens", () => {
  it("returns both shared-traffic program quotas", () => {
    expect(getFreeDailyTokens("openai", "gpt-5.4")).toBe(250_000);
    expect(getFreeDailyTokens("openai", "o3")).toBe(250_000);
    expect(getFreeDailyTokens("openai", "gpt-5.4-mini")).toBe(2_500_000);
    expect(getFreeDailyTokens("openai", "o4-mini")).toBe(2_500_000);
  });

  it("accepts the dated id the API returns", () => {
    expect(getFreeDailyTokens("openai", "gpt-4o-2024-08-06")).toBe(250_000);
    expect(getFreeDailyTokens("openai", "gpt-4o-mini-2024-07-18")).toBe(
      2_500_000
    );
  });

  it("matches exactly, not by prefix, so mini and nano have their own quota", () => {
    expect(getFreeDailyTokens("openai", "gpt-5.2")).toBe(250_000);
    expect(getFreeDailyTokens("openai", "gpt-5.2-mini")).toBeNull();
    expect(getFreeDailyTokens("openai", "gpt-4o-audio-preview")).toBeNull();
    expect(getFreeDailyTokens("openai", "dall-e-3")).toBeNull();
  });

  it("applies to OpenAI only", () => {
    expect(getFreeDailyTokens("openrouter", "gpt-4o")).toBeNull();
    expect(getFreeDailyTokens("nim", "o3")).toBeNull();
    expect(getFreeDailyTokens("openai", "")).toBeNull();
  });

  it("marks models with a daily quota as free in capabilities", () => {
    expect(getModelCapabilities("openai", "gpt-5-mini").free).toBe(true);
    expect(getModelCapabilities("openai", "o1").free).toBe(true);
    expect(getModelCapabilities("openai", "tts-1").free).toBeUndefined();
  });
});

describe("buildModelCatalog", () => {
  const models = [
    "gpt-4o",
    "gpt-4o-mini",
    "gpt-5",
    "gpt-5-mini",
    "o3",
    "o3-mini",
    "dall-e-3",
    "tts-1",
  ];

  it("groups by role and returns only roles that have models", () => {
    const roles = buildModelCatalog("openai", models).map((r) => r.id);
    expect(roles).toContain("chat");
    expect(roles).toContain("reasoning");
    expect(roles).toContain("image");
    expect(roles).toContain("tts");
    expect(roles).not.toContain("video");
    expect(roles).not.toContain("embedding");
  });

  it("orders families within a role canonically, newest lineage first", () => {
    const chat = buildModelCatalog("openai", models).find(
      (r) => r.id === "chat"
    );
    expect(chat?.families.map((f) => f.id)).toEqual(["gpt5", "gpt4o"]);
    expect(chat?.count).toBe(4);
  });

  it("sorts models within a family", () => {
    const chat = buildModelCatalog("openai", models).find(
      (r) => r.id === "chat"
    );
    expect(chat?.families[0].models).toEqual(["gpt-5", "gpt-5-mini"]);
  });

  it("gives each family a label and an icon for its section", () => {
    const reasoning = buildModelCatalog("openai", models).find(
      (r) => r.id === "reasoning"
    );
    expect(reasoning?.families[0].label).toBe("o-series");
    expect(reasoning?.families[0].icon).toBeTruthy();
  });

  it("keeps embedding models out of chat", () => {
    const roles = buildModelCatalog("openai", [
      "gpt-4o",
      "text-embedding-3-small",
      "text-embedding-3-large",
    ]);
    const embed = roles.find((r) => r.id === "embedding");
    expect(embed?.count).toBe(2);
    expect(roles.find((r) => r.id === "chat")?.count).toBe(1);
  });

  it("returns no roles for an empty list", () => {
    expect(buildModelCatalog("openai", [])).toEqual([]);
  });

  it("works with OpenRouter vendor ids", () => {
    const roles = buildModelCatalog("openrouter", [
      "meta/llama-3.3-70b-instruct:free",
      "qwen/qwen-2.5-7b:free",
      "deepseek/deepseek-r1",
    ]);
    const families = roles.flatMap((r) => r.families.map((f) => f.id));
    expect(families).toContain("llama");
    expect(families).toContain("qwen");
    expect(families).toContain("deepseek");
  });

  it("classifies openrouter/auto as chat in the router family", () => {
    const roles = buildModelCatalog("openrouter", ["openrouter/auto"]);
    expect(roles).toHaveLength(1);
    expect(roles[0].id).toBe("chat");
    expect(roles[0].families[0].id).toBe("router");
    expect(roles[0].families[0].label).toBe("Auto Router");

    const byMaker = byVendor(roles);
    expect(byMaker[0].vendor.name).toBe("OpenRouter");
  });
});

describe("getContextWindow", () => {
  it("matches known models exactly", () => {
    expect(getContextWindow("gpt-4o")).toBe(128_000);
    expect(getContextWindow("claude-opus-4-8")).toBe(200_000);
    expect(getContextWindow("gpt-5")).toBe(256_000);
  });

  it("matches dated versions by prefix", () => {
    expect(getContextWindow("gpt-4o-2024-08-06")).toBe(128_000);
    expect(getContextWindow("claude-opus-4-8-20260101")).toBe(200_000);
  });

  it("falls back to 128k for unknown models", () => {
    expect(getContextWindow("random-model-xyz")).toBe(128_000);
    expect(getContextWindow("")).toBe(128_000);
  });
});

describe("prettyModelName", () => {
  it("keeps the size apart from the version", () => {
    expect(prettyModelName("meta/llama-3.2-11b-vision-instruct")).toBe("Llama 3.2 11B Vision Instruct");
    expect(prettyModelName("meta/llama-3.1-8b-instruct")).toBe("Llama 3.1 8B Instruct");
    expect(prettyModelName("qwen/qwen2.5-7b-instruct")).toBe("Qwen2.5 7B Instruct");
    expect(prettyModelName("google/gemma-3-27b-it")).toBe("Gemma 3 27B IT");
    expect(prettyModelName("qwen/qwen3-235b-a22b")).toBe("Qwen3 235B A22B");
    expect(prettyModelName("mistralai/mixtral-8x7b-instruct")).toBe("Mixtral 8x7B Instruct");
  });

  it("still joins version numbers", () => {
    expect(prettyModelName("claude-opus-4-8")).toBe("Opus 4.8");
    expect(prettyModelName("claude-3-5-sonnet-20241022")).toBe("3.5 Sonnet 20241022");
    expect(prettyModelName("gpt-5.4-mini")).toBe("GPT 5.4 Mini");
    expect(prettyModelName("gemini-2.5-flash")).toBe("Gemini 2.5 Flash");
  });

  it("keeps the size from an Ollama tag and drops the rest", () => {
    expect(prettyModelName("llama3.2:3b")).toBe("Llama3.2 3B");
    expect(prettyModelName("qwen3-embedding:0.6b")).toBe("Qwen3 Embedding 0.6B");
    expect(prettyModelName("nomic-embed-text:latest")).toBe("Nomic Embed Text");
    expect(prettyModelName("meta-llama/llama-3.2-3b-instruct:free")).toBe("Llama 3.2 3B Instruct");
  });

  it("names openrouter/auto Auto Router", () => {
    expect(prettyModelName("openrouter/auto")).toBe("Auto Router");
  });
});
