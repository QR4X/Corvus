import { describe, it, expect } from "vitest";
import { getPricing } from "../src/usage/pricing";
import { isGeminiBillingError } from "../src/providers/gemini";
import { compactTokens, freeTag } from "../src/usage/freeTag";
import {
  openaiFreeAllowance,
  openaiFreeTierForModel,
} from "../src/usage/freeTokens";

describe("getPricing free and paid tiers", () => {
  it("cloud chat models are paid", () => {
    expect(getPricing("openai", "gpt-4o").tier).toBe("paid");
    expect(getPricing("anthropic", "claude-opus-4-8").tier).toBe("paid");
  });

  it("claude-fable-5 is paid with unknown prices", () => {
    const p = getPricing("anthropic", "claude-fable-5");
    expect(p.tier).toBe("paid");
    expect(p.inputPerMillion).toBeNull();
  });

  it("local Ollama is always free", () => {
    expect(getPricing("ollama", "llama3.2").tier).toBe("free");
    expect(getPricing("ollama", "any-model").tier).toBe("free");
  });

  it("OpenRouter :free models are free and others follow the upstream price", () => {
    expect(getPricing("openrouter", "meta-llama/llama-3.1-8b:free").tier).toBe(
      "free"
    );
    expect(getPricing("openrouter", "anthropic/claude-sonnet-4").tier).toBe(
      "paid"
    );
  });

  it("an unknown provider or model is unknown, so the UI hides the badge", () => {
    expect(getPricing("provider-fake", "x").tier).toBe("unknown");
    expect(getPricing("openai", "").tier).toBe("unknown");
  });
});

describe("isGeminiBillingError", () => {
  it("detects strong billing phrases in any context", () => {
    const cases = [
      "Imagen API is only accessible to billed users at this time.",
      "This model is only available on the paid tier.",
      "Billing account not configured for this project.",
      "FAILED_PRECONDITION: project not allowed.",
      "You must enable a paid tier to use this model.",
      "Free tier does not support image generation.",
    ];
    for (const m of cases) {
      expect(isGeminiBillingError(400, m, "chat")).toBe(true);
      expect(isGeminiBillingError(400, m, "image")).toBe(true);
    }
  });

  it("treats a 429 quota or credit error on image as billing", () => {
    expect(isGeminiBillingError(429, "You exceeded your current quota", "image")).toBe(true);
    expect(isGeminiBillingError(429, "out of credits", "image")).toBe(true);
  });

  it("does not treat a generic 429 quota error on chat as billing", () => {
    expect(isGeminiBillingError(429, "You exceeded your current quota", "chat")).toBe(false);
  });

  it("ignores unrelated errors", () => {
    expect(isGeminiBillingError(400, "Invalid argument: contents is required", "image")).toBe(false);
    expect(isGeminiBillingError(404, "model not found", "chat")).toBe(false);
    expect(isGeminiBillingError(500, "internal error", "image")).toBe(false);
    expect(isGeminiBillingError(429, "", "chat")).toBe(false);
  });

  it("is case-insensitive and tolerates empty or missing messages", () => {
    expect(isGeminiBillingError(400, "PAID TIER required", "chat")).toBe(true);
    expect(isGeminiBillingError(400, "", "chat")).toBe(false);
    expect(isGeminiBillingError(400, undefined, "chat")).toBe(false);
  });
});

describe("compactTokens and freeTag", () => {
  const cfg = (over: Partial<{ free: boolean; dataSharing: boolean; tier: number }> = {}) => ({
    free: false,
    dataSharing: false,
    tier: 1,
    ...over,
  });

  it("shortens without inventing decimals", () => {
    expect(compactTokens(250_000)).toBe("250k");
    expect(compactTokens(2_500_000)).toBe("2.5M");
    expect(compactTokens(1_000_000)).toBe("1M");
    expect(compactTokens(900)).toBe("900");
  });

  it("gives no tag to a model with no free offer", () => {
    expect(freeTag("anthropic", "claude-sonnet-5", cfg())).toBeNull();
  });

  it("labels built-in free models as 'free' without a number", () => {
    const t = freeTag("openrouter", "meta/llama-3.3-70b:free", cfg({ free: true }));
    expect(t?.kind).toBe("always");
    expect(t?.label).toBe("free");
    expect(t?.perDay).toBeUndefined();
  });

  it("shows the daily quota when data sharing is on", () => {
    expect(freeTag("openai", "gpt-5", cfg({ dataSharing: true }))?.label).toBe("250k/day");
    expect(freeTag("openai", "gpt-5-mini", cfg({ dataSharing: true }))?.label).toBe("2.5M/day");
  });

  it("gives tier 3+ a larger quota", () => {
    const t = freeTag("openai", "gpt-5", cfg({ dataSharing: true, tier: 4 }));
    expect(t?.perDay).toBe(1_000_000);
    expect(t?.label).toBe("1M/day");
  });

  it("shows the quota as an offer when data sharing is off", () => {
    const t = freeTag("openai", "gpt-4o", cfg({ dataSharing: false }));
    expect(t?.kind).toBe("offer");
    expect(t?.label).toBe("+250k/day");
    expect(t?.detail).toMatch(/data sharing/i);
  });

  it("gives no quota to OpenAI models outside the eligible list", () => {
    expect(freeTag("openai", "gpt-image-1", cfg({ dataSharing: true }))).toBeNull();
  });

  it("prefers the daily quota over built-in free when both apply", () => {
    const t = freeTag("openai", "gpt-4o-mini", cfg({ free: true, dataSharing: true }));
    expect(t?.kind).toBe("daily");
  });

  it("does not apply the OpenAI program to other providers", () => {
    expect(freeTag("openrouter", "gpt-4o", cfg({ dataSharing: true }))).toBeNull();
  });
});

describe("openaiFreeAllowance and openaiFreeTierForModel", () => {
  it("tier 1 with data sharing gets 250k big and 2.5M mini tokens, without images", () => {
    const a = openaiFreeAllowance(1, true);
    expect(a.eligible).toBe(true);
    expect(a.bigPerDay).toBe(250_000);
    expect(a.miniPerDay).toBe(2_500_000);
    expect(a.imageEligible).toBe(false);
  });

  it("tier 3 and up with data sharing gets 1M big and 10M mini tokens", () => {
    const a = openaiFreeAllowance(3, true);
    expect(a.bigPerDay).toBe(1_000_000);
    expect(a.miniPerDay).toBe(10_000_000);
    expect(a.imageEligible).toBe(false);
  });

  it("is not eligible without data sharing or below tier 1", () => {
    expect(openaiFreeAllowance(1, false).eligible).toBe(false);
    expect(openaiFreeAllowance(0, true).eligible).toBe(false);
    expect(openaiFreeAllowance(1, false).bigPerDay).toBe(0);
  });

  it("classifies mini before big when prefixes overlap", () => {
    expect(openaiFreeTierForModel("gpt-4o-mini")).toBe("mini");
    expect(openaiFreeTierForModel("gpt-4o")).toBe("big");
    expect(openaiFreeTierForModel("gpt-5-nano")).toBe("mini");
    expect(openaiFreeTierForModel("gpt-5")).toBe("big");
    expect(openaiFreeTierForModel("o3-mini")).toBe("mini");
    expect(openaiFreeTierForModel("o3")).toBe("big");
  });

  it("returns null for image models", () => {
    expect(openaiFreeTierForModel("dall-e-3")).toBeNull();
    expect(openaiFreeTierForModel("gpt-image-1")).toBeNull();
  });
});
