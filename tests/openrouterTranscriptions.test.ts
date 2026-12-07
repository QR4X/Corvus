import { afterEach, describe, expect, it } from "vitest";
import { __setRequestUrl } from "obsidian";
import { openrouterProvider } from "../src/providers/openrouter";

afterEach(() => __setRequestUrl(null));

describe("OpenRouter transcription models", () => {
  it("fetches /audio/transcriptions/models, follows pagination, deduplicates and sorts", async () => {
    const urls: string[] = [];
    __setRequestUrl(async (o) => {
      const { url } = o as { url: string };
      urls.push(url);
      if (url === "https://openrouter.ai/api/v1/audio/transcriptions/models") {
        return {
          status: 200,
          json: {
            data: [
              { id: "openai/whisper-large-v3" },
              { id: "deepgram/nova-3" },
            ],
            links: { next: "https://openrouter.ai/api/v1/audio/transcriptions/models?offset=2" },
          },
        };
      }
      return {
        status: 200,
        json: {
          data: [
            { id: "openai/whisper-large-v3" },
            { id: "openai/gpt-4o-transcribe" },
          ],
          links: { next: null },
        },
      };
    });

    expect(await openrouterProvider.listTranscriptionModels("sk-or-test")).toEqual([
      "deepgram/nova-3",
      "openai/gpt-4o-transcribe",
      "openai/whisper-large-v3",
    ]);
    expect(urls).toHaveLength(2);
  });

  it("returns empty without a key or on HTTP error", async () => {
    expect(await openrouterProvider.listTranscriptionModels("")).toEqual([]);
    __setRequestUrl(async () => ({ status: 500, json: {} }));
    expect(await openrouterProvider.listTranscriptionModels("sk-or-test")).toEqual([]);
  });
});
