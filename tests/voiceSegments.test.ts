import { describe, it, expect } from "vitest";
import {
  MAX_SEGMENT_MS,
  MIN_SEGMENT_MS,
  SILENCE_MS,
  bestAudioMime,
  formatVoiceDuration,
  joinTranscripts,
  meterLevel,
  promptTail,
  shouldRotate,
} from "../src/ui/voiceSegments";
import { WAV_SAMPLE_RATE, downsampleTo16k, encodeWav } from "../src/ui/pcmWav";

describe("shouldRotate", () => {
  it("does not cut in the middle of a sentence", () => {
    expect(
      shouldRotate({ durationMs: MIN_SEGMENT_MS + 5000, silenceMs: 0 })
    ).toBe(false);
  });

  it("does not cut on a pause too short to end a sentence", () => {
    expect(
      shouldRotate({ durationMs: MIN_SEGMENT_MS + 1000, silenceMs: SILENCE_MS - 1 })
    ).toBe(false);
  });

  it("cuts on a pause after the minimum length", () => {
    expect(
      shouldRotate({ durationMs: MIN_SEGMENT_MS, silenceMs: SILENCE_MS })
    ).toBe(true);
  });

  it("holds the cut while the segment is short, even in silence", () => {
    expect(
      shouldRotate({ durationMs: MIN_SEGMENT_MS - 1, silenceMs: 5000 })
    ).toBe(false);
  });

  it("cuts at the maximum length even without a pause", () => {
    expect(shouldRotate({ durationMs: MAX_SEGMENT_MS, silenceMs: 0 })).toBe(true);
  });

  it("cuts only at the maximum length without a level meter", () => {
    expect(shouldRotate({ durationMs: MAX_SEGMENT_MS - 1, silenceMs: 0 })).toBe(
      false
    );
    expect(shouldRotate({ durationMs: MAX_SEGMENT_MS + 1, silenceMs: 0 })).toBe(
      true
    );
  });
});

describe("joinTranscripts", () => {
  it("joins the final segments in order and appends the partial", () => {
    expect(joinTranscripts(["hi good morning", "how are you"], "I wanted")).toBe(
      "hi good morning how are you I wanted"
    );
  });

  it("returns only the final segments without a partial", () => {
    expect(joinTranscripts(["hi", "bye"])).toBe("hi bye");
  });

  it("skips a segment still in flight instead of blocking the rest", () => {
    expect(joinTranscripts(["one", undefined, "three"], "four")).toBe(
      "one three four"
    );
  });

  it("collapses duplicate spaces and trims the edges", () => {
    expect(joinTranscripts(["  one  ", "", "  two "], "  three ")).toBe(
      "one two three"
    );
  });

  it("returns an empty string, not 'undefined', when nothing was recorded", () => {
    expect(joinTranscripts([], "")).toBe("");
    expect(joinTranscripts([undefined, undefined])).toBe("");
  });
});

describe("bestAudioMime", () => {
  it("prefers opus, the lightest and fastest", () => {
    expect(bestAudioMime(() => true)).toBe("audio/webm;codecs=opus");
  });

  it("falls back to what the device supports", () => {
    expect(bestAudioMime((t) => t === "audio/mp4")).toBe("audio/mp4");
    expect(bestAudioMime((t) => t.startsWith("audio/ogg"))).toBe(
      "audio/ogg;codecs=opus"
    );
  });

  it("lets the recorder choose when the device supports none", () => {
    expect(bestAudioMime(() => false)).toBeUndefined();
  });
});

describe("pcmWav", () => {
  it("downsamples 48kHz float samples to 16kHz Int16 and clamps out-of-range values", () => {
    const input = new Float32Array([1.5, 1.5, 1.5, -1.5, -1.5, -1.5, 0, 0, 0]);
    const out = downsampleTo16k(input, 48000, WAV_SAMPLE_RATE);
    expect(Array.from(out)).toEqual([32767, -32768, 0]);
  });

  it("encodes a valid 16kHz 16-bit mono RIFF/WAVE file across multiple chunks", () => {
    const wav = encodeWav([new Int16Array([0, 1000]), new Int16Array([-1000, 32767])]);
    const dec = new TextDecoder();
    const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);

    expect(wav.byteLength).toBe(44 + 8);
    expect(dec.decode(wav.subarray(0, 4))).toBe("RIFF");
    expect(view.getUint32(4, true)).toBe(36 + 8);
    expect(dec.decode(wav.subarray(8, 12))).toBe("WAVE");
    expect(dec.decode(wav.subarray(12, 16))).toBe("fmt ");
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(dec.decode(wav.subarray(36, 40))).toBe("data");
    expect(view.getUint32(40, true)).toBe(8);
    expect(view.getInt16(44, true)).toBe(0);
    expect(view.getInt16(46, true)).toBe(1000);
    expect(view.getInt16(48, true)).toBe(-1000);
    expect(view.getInt16(50, true)).toBe(32767);
  });
});

describe("meterLevel and formatVoiceDuration", () => {
  it("keeps silence at zero and boosts typical speech RMS into visible bar heights", () => {
    expect(meterLevel(0)).toBe(0);
    expect(meterLevel(0.005)).toBe(0);
    expect(meterLevel(0.03)).toBeGreaterThan(0.4);
    expect(meterLevel(0.06)).toBeGreaterThan(0.7);
    expect(meterLevel(0.5)).toBe(1);
  });

  it("formats elapsed recording seconds as m:ss", () => {
    expect(formatVoiceDuration(0)).toBe("0:00");
    expect(formatVoiceDuration(5.9)).toBe("0:05");
    expect(formatVoiceDuration(65)).toBe("1:05");
  });
});

describe("pause-chunking cadence and promptTail", () => {
  it("rotates at 10s on a 900ms pause and caps continuous speech at 30s", () => {
    expect(shouldRotate({ durationMs: 9000, silenceMs: 2000 })).toBe(false);
    expect(shouldRotate({ durationMs: 10000, silenceMs: 900 })).toBe(true);
    expect(shouldRotate({ durationMs: 29999, silenceMs: 0 })).toBe(false);
    expect(shouldRotate({ durationMs: 30000, silenceMs: 0 })).toBe(true);
  });

  it("returns undefined when no prior transcript exists and trims long context on a word boundary", () => {
    expect(promptTail([])).toBeUndefined();
    expect(promptTail([undefined, "   "])).toBeUndefined();
    expect(promptTail(["Hello Corvus"])).toBe("Hello Corvus");

    const tail = promptTail(
      ["First segment about Obsidian plugins", "second segment mentioning WakeLock and Whisper"],
      32
    );
    expect(tail).toBe("mentioning WakeLock and Whisper");
    expect(tail!.length).toBeLessThanOrEqual(32);
  });
});
