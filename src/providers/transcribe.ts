import { requestUrl } from "obsidian";
import { ProviderError } from "./base";
import { recordUsage } from "../usage/recorder";

const OPENAI_TRANSCRIBE_ENDPOINT =
  "https://api.openai.com/v1/audio/transcriptions";
const OPENROUTER_TRANSCRIBE_ENDPOINT =
  "https://openrouter.ai/api/v1/audio/transcriptions";

export const TRANSCRIBE_MAX_BYTES = 25 * 1024 * 1024;

export const OPENROUTER_STT_MODELS = [
  "openai/whisper-large-v3-turbo",
  "mistralai/voxtral-mini-transcribe-3-0",
  "openai/gpt-4o-mini-transcribe",
  "deepgram/nova-3",
  "elevenlabs/scribe-v2",
  "openai/gpt-4o-transcribe",
  "google/gemini-3.5-transcribe",
] as const;

type MultipartField =
  | { name: string; value: string }
  | {
      name: string;
      filename: string;
      contentType: string;
      data: Uint8Array;
    };

export function buildMultipartBody(
  fields: MultipartField[],
  boundary = `----corvus${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`
): { body: ArrayBuffer; contentType: string } {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  for (const f of fields) {
    if ("value" in f) {
      chunks.push(
        enc.encode(
          `--${boundary}\r\nContent-Disposition: form-data; name="${f.name}"\r\n\r\n${f.value}\r\n`
        )
      );
      continue;
    }
    chunks.push(
      enc.encode(
        `--${boundary}\r\nContent-Disposition: form-data; name="${f.name}"; filename="${f.filename}"\r\n` +
          `Content-Type: ${f.contentType}\r\n\r\n`
      )
    );
    chunks.push(f.data);
    chunks.push(enc.encode("\r\n"));
  }
  chunks.push(enc.encode(`--${boundary}--\r\n`));

  const total = chunks.reduce((n, c) => n + c.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return {
    body: out.buffer.slice(0, total),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

export function audioMimeFor(path: string): string {
  const ext = (path.split(".").pop() ?? "").toLowerCase();
  switch (ext) {
    case "mp3":
      return "audio/mpeg";
    case "m4a":
    case "mp4":
      return "audio/mp4";
    case "ogg":
      return "audio/ogg";
    case "wav":
      return "audio/wav";
    default:
      return "audio/webm";
  }
}

export function audioFormatFor(path: string): string {
  const ext = (path.split(".").pop() ?? "").toLowerCase();
  switch (ext) {
    case "mp3":
      return "mp3";
    case "m4a":
    case "mp4":
      return "m4a";
    case "ogg":
      return "ogg";
    case "wav":
      return "wav";
    case "flac":
      return "flac";
    default:
      return "webm";
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

interface TranscribeOptions {
  apiKey: string;

  provider?: "openai" | "openrouter";

  endpoint?: string;

  model: string;
  data: Uint8Array;

  filename: string;

  language?: string;

  prompt?: string;
}

interface TranscribeCredentialSettings {
  openaiApiKey?: string;
  openrouterApiKey?: string;
  defaultProvider?: string;
  voiceProvider?: string;
}

interface TranscribeCredential {
  apiKey: string;
  provider: "openai" | "openrouter";
}

export function getTranscriptionCredential(
  settings: TranscribeCredentialSettings
): TranscribeCredential | null {
  const oai = settings.openaiApiKey?.trim();
  const or = settings.openrouterApiKey?.trim();
  if (settings.voiceProvider === "openai") {
    return oai ? { apiKey: oai, provider: "openai" } : null;
  }
  if (settings.voiceProvider === "openrouter") {
    return or ? { apiKey: or, provider: "openrouter" } : null;
  }
  if (oai && or) {
    if (settings.defaultProvider === "openrouter") {
      return { apiKey: or, provider: "openrouter" };
    }
    return { apiKey: oai, provider: "openai" };
  }
  if (oai) return { apiKey: oai, provider: "openai" };
  if (or) return { apiKey: or, provider: "openrouter" };
  return null;
}

export async function transcribeAudio(
  opts: TranscribeOptions
): Promise<string> {
  if (!opts.apiKey?.trim()) {
    throw new ProviderError("OpenAI or OpenRouter API key not configured.", "no-key");
  }
  if (opts.data.byteLength === 0) {
    throw new ProviderError("Empty audio file.", "unknown");
  }
  if (opts.data.byteLength > TRANSCRIBE_MAX_BYTES) {
    throw new ProviderError("Audio file too large (max 25MB).", "unknown");
  }

  const isRouter =
    opts.provider === "openrouter" ||
    Boolean(opts.endpoint && opts.endpoint.includes("openrouter.ai")) ||
    (!opts.provider && opts.apiKey.trim().startsWith("sk-or-"));

  const endpoint =
    opts.endpoint ??
    (isRouter ? OPENROUTER_TRANSCRIBE_ENDPOINT : OPENAI_TRANSCRIBE_ENDPOINT);

  const model = isRouter
    ? opts.model.includes("/")
      ? opts.model
      : `openai/${opts.model}`
    : opts.model.replace(/^openai\//, "");

  const headers: Record<string, string> = {
    Authorization: `Bearer ${opts.apiKey.trim()}`,
  };
  let contentType: string;
  let body: string | ArrayBuffer;

  if (isRouter) {
    headers["HTTP-Referer"] = "https://github.com/QR4X/Corvus";
    headers["X-Title"] = "Corvus";
    contentType = "application/json";
    const payload: Record<string, unknown> = {
      model,
      input_audio: {
        data: bytesToBase64(opts.data),
        format: audioFormatFor(opts.filename),
      },
    };
    if (opts.language) payload.language = opts.language;
    body = JSON.stringify(payload);
  } else {
    const fields: MultipartField[] = [
      { name: "model", value: model },
      {
        name: "file",
        filename: opts.filename,
        contentType: audioMimeFor(opts.filename),
        data: opts.data,
      },
    ];
    if (opts.language) fields.push({ name: "language", value: opts.language });
    if (opts.prompt?.trim()) fields.push({ name: "prompt", value: opts.prompt.trim() });
    const multipart = buildMultipartBody(fields);
    contentType = multipart.contentType;
    body = multipart.body;
  }

  let res;
  try {
    res = await requestUrl({
      url: endpoint,
      method: "POST",
      contentType,
      headers,
      body,
      throw: false,
    });
  } catch {
    throw new ProviderError("Transcription connection failed.", "network");
  }

  const bodyJson = safeJson(res);
  const label = isRouter ? "OpenRouter" : "OpenAI";

  if (res.status === 401) {
    throw new ProviderError("Invalid API key.", "invalid-key");
  }
  if (res.status === 402) {
    const msg = extractTranscribeError(bodyJson, res.status, res.text);
    throw new ProviderError(`${label} transcription: ${msg}`, "billing");
  }
  if (res.status === 429) {
    throw new ProviderError(
      isRouter
        ? "OpenRouter transcription rate limit or insufficient credits."
        : "OpenAI transcription rate limit.",
      "rate-limit"
    );
  }
  if (res.status < 200 || res.status >= 300) {
    const msg = extractTranscribeError(bodyJson, res.status, res.text);
    const code =
      res.status >= 500 || res.status === 408 || res.status === 409
        ? "rate-limit"
        : "unknown";
    throw new ProviderError(`${label} transcription: ${msg}`, code);
  }

  const text = extractTranscript(bodyJson, res.text);
  if (!text) {
    throw new ProviderError("Empty transcription response.", "unknown");
  }
  const usage = extractUsage(bodyJson);
  recordUsage(isRouter ? "openrouter" : "openai", model, { r: 1, ...usage });
  return text;
}

function safeJson(res: { json?: unknown; text?: string }): unknown {
  try {
    return res.json;
  } catch {
    return undefined;
  }
}

function unwrapRawError(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as {
        error?: string | { message?: string };
        detail?: string;
        message?: string;
      };
      if (typeof parsed.error === "string" && parsed.error.trim()) return parsed.error.trim();
      if (typeof parsed.error === "object" && parsed.error?.message?.trim()) {
        return parsed.error.message.trim();
      }
      if (typeof parsed.detail === "string" && parsed.detail.trim()) return parsed.detail.trim();
      if (typeof parsed.message === "string" && parsed.message.trim()) return parsed.message.trim();
    } catch {
      void 0;
    }
  }
  return trimmed.length > 200 ? `${trimmed.slice(0, 200)}...` : trimmed;
}

export function extractTranscribeError(
  json: unknown,
  status: number,
  rawText?: string
): string {
  const j = json as
    | {
        error?:
          | string
          | {
              message?: string;
              metadata?: { raw?: string; provider_name?: string };
            };
        detail?: string;
        message?: string;
      }
    | undefined;
  if (typeof j?.error === "string" && j.error.trim()) return j.error.trim();
  if (j?.error && typeof j.error === "object") {
    const msg = j.error.message?.trim() ?? "";
    const meta = j.error.metadata;
    const provider = meta?.provider_name?.trim() ?? "";
    const rawDetail = typeof meta?.raw === "string" ? unwrapRawError(meta.raw) : "";
    if (rawDetail) {
      const detail = provider ? `${provider}: ${rawDetail}` : rawDetail;
      if (!msg || msg.toLowerCase() === "provider returned error") return detail;
      return `${msg} (${detail})`;
    }
    if (msg) return provider ? `${msg} (${provider})` : msg;
  }
  if (typeof j?.detail === "string" && j.detail.trim()) return j.detail.trim();
  if (typeof j?.message === "string" && j.message.trim()) return j.message.trim();
  if (rawText && rawText.trim() && !rawText.trim().startsWith("<")) {
    const t = rawText.trim();
    return t.length > 200 ? `${t.slice(0, 200)}...` : t;
  }
  return `HTTP ${status}`;
}

function extractUsage(json: unknown): { i?: number; o?: number } {
  const u = (json as { usage?: Record<string, unknown> } | undefined)?.usage;
  if (!u || typeof u !== "object") return {};
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
  const input = num(u.input_tokens) || num(u.prompt_tokens);
  const output = num(u.output_tokens) || num(u.completion_tokens);
  const total = num(u.total_tokens);
  const i = input || (output === 0 ? total : 0);
  return { ...(i > 0 ? { i } : {}), ...(output > 0 ? { o: output } : {}) };
}

export function extractTranscript(
  json: unknown,
  raw?: string
): string {
  const j = json as { text?: unknown } | undefined;
  if (typeof j?.text === "string" && j.text.trim()) return j.text.trim();
  if (raw && raw.trim() && !raw.trim().startsWith("{")) return raw.trim();
  return "";
}
