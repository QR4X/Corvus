export const SILENCE_LEVEL = 0.05;

export const SILENCE_MS = 900;

export const MIN_SEGMENT_MS = 10000;

export const MAX_SEGMENT_MS = 30000;

export function shouldRotate(p: {
  durationMs: number;
  silenceMs: number;
}): boolean {
  if (p.durationMs >= MAX_SEGMENT_MS) return true;
  return p.durationMs >= MIN_SEGMENT_MS && p.silenceMs >= SILENCE_MS;
}

export function joinTranscripts(
  finals: ReadonlyArray<string | undefined>,
  partial = ""
): string {
  return [...finals, partial]
    .map((t) => (t ?? "").trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export function promptTail(
  finals: ReadonlyArray<string | undefined>,
  maxChars = 120
): string | undefined {
  const joined = joinTranscripts(finals, "");
  if (!joined) return undefined;
  if (joined.length <= maxChars) return joined;
  const slice = joined.slice(-maxChars);
  const space = slice.indexOf(" ");
  return (space > 0 && space < slice.length - 1 ? slice.slice(space + 1) : slice).trim();
}

export function meterLevel(rms: number): number {
  const above = Math.max(0, rms - 0.008);
  if (above === 0) return 0;
  return Math.min(1, Math.pow(above * 12, 0.6));
}

export function formatVoiceDuration(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
}

export function bestAudioMime(supports: (t: string) => boolean): string | undefined {
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/ogg;codecs=opus",
    "audio/webm",
    "audio/mp4",
  ];
  return candidates.find((t) => supports(t));
}
