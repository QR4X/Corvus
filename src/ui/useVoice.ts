import { useCallback, useEffect, useRef, useState } from "react";
import { ProviderError } from "../providers/base";
import { transcribeAudio } from "../providers/transcribe";
import { downsampleTo16k, encodeWav, workletDataUri } from "./pcmWav";
import {
  SILENCE_LEVEL,
  bestAudioMime,
  joinTranscripts,
  meterLevel,
  promptTail,
  shouldRotate,
} from "./voiceSegments";
import { tr } from "../i18n/tr";

const AUDIO_BPS = 64000;

const LEVEL_MS = 60;

const LEVEL_SLOTS = 48;

const MAX_SECONDS = 300;

type VoiceState =
  | "idle"

  | "recording"

  | "working";

export interface Voice {
  state: VoiceState;

  seconds: number;

  levels: number[];

  start: () => Promise<boolean>;

  cancel: () => void;

  finish: () => void;
}

interface VoiceOptions {

  apiKey: () => string;

  provider?: () => "openai" | "openrouter" | undefined;

  model: () => string;

  language: () => string;

  onTranscript: (text: string) => void;

  onFinal: (text: string) => void;

  onNotice: (message: string) => void;

  onCancel: () => void;
}

export function extensionFor(mimeType: string): string {
  if (mimeType.includes("mp4")) return "mp4";
  if (mimeType.includes("ogg")) return "ogg";
  if (mimeType.includes("wav")) return "wav";
  return "webm";
}

type Segment =
  | { kind: "pcm"; chunks: Int16Array[] }
  | { kind: "blob"; chunks: Blob[]; mime: string };

export function useVoice(opts: VoiceOptions): Voice {
  const [state, setState] = useState<VoiceState>("idle");
  const [seconds, setSeconds] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);

  const recRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const pcmNodeRef = useRef<AudioNode | null>(null);
  const sinkNodeRef = useRef<GainNode | null>(null);
  const activeRef = useRef(false);
  const pcmModeRef = useRef(false);

  const analyserRef = useRef<AnalyserNode | null>(null);
  const bufRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const pcmRmsRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const tickRef = useRef<number | null>(null);
  const levelTimerRef = useRef<number | null>(null);

  const segsRef = useRef<Segment[]>([]);

  const finalsRef = useRef<(string | undefined)[]>([]);

  const failedRef = useRef<Set<number>>(new Set());

  const lastErrorRef = useRef<Error | null>(null);

  const pendingRef = useRef<Promise<unknown>[]>([]);

  const currentSegRef = useRef(0);

  const silenceSinceRef = useRef<number | null>(null);

  const segStartedRef = useRef(0);

  const rotatingRef = useRef(false);

  const discardedRef = useRef(false);
  const startedAtRef = useRef(0);

  const optsRef = useRef(opts);
  optsRef.current = opts;

  const cleanup = useCallback(() => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    if (tickRef.current !== null) window.clearInterval(tickRef.current);
    if (levelTimerRef.current !== null) window.clearInterval(levelTimerRef.current);
    rafRef.current = null;
    tickRef.current = null;
    levelTimerRef.current = null;
    activeRef.current = false;
    pcmModeRef.current = false;
    const pcmNode = pcmNodeRef.current;
    if (pcmNode) {
      if ("port" in pcmNode && pcmNode instanceof AudioWorkletNode) {
        pcmNode.port.onmessage = null;
      }
      if ("onaudioprocess" in pcmNode) {
        (pcmNode as ScriptProcessorNode).onaudioprocess = null;
      }
      try {
        pcmNode.disconnect();
      } catch { void 0; }
    }
    try {
      sourceNodeRef.current?.disconnect();
    } catch { void 0; }
    try {
      sinkNodeRef.current?.disconnect();
    } catch { void 0; }
    pcmNodeRef.current = null;
    sourceNodeRef.current = null;
    sinkNodeRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    void audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
    analyserRef.current = null;
    bufRef.current = null;
    pcmRmsRef.current = 0;
    recRef.current = null;
  }, []);

  useEffect(() => cleanup, [cleanup]);

  const readLevel = useCallback(() => {
    const analyser = analyserRef.current;
    const buf = bufRef.current;
    const pcmRms = pcmRmsRef.current;
    pcmRmsRef.current = 0;
    let analyserRms = 0;
    if (analyser && buf) {
      analyser.getByteTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) {
        const d = (v - 128) / 128;
        sum += d * d;
      }
      analyserRms = Math.sqrt(sum / buf.length);
    } else if (!pcmModeRef.current) {
      return null;
    }
    const rms = Math.max(analyserRms, pcmRms);
    const rawLevel = Math.min(1, rms * 3);
    if (rawLevel < SILENCE_LEVEL) {
      if (silenceSinceRef.current === null)
        silenceSinceRef.current = Date.now();
    } else {
      silenceSinceRef.current = null;
    }
    return meterLevel(rms);
  }, []);

  const publish = useCallback(() => {
    if (discardedRef.current) return;
    optsRef.current.onTranscript(joinTranscripts(finalsRef.current, ""));
  }, []);

  const upload = useCallback(async (seg: Segment, index: number) => {
    const common = {
      apiKey: optsRef.current.apiKey(),
      provider: optsRef.current.provider?.(),
      model: optsRef.current.model(),
      language: optsRef.current.language() || undefined,
      prompt: promptTail(finalsRef.current.slice(0, index)),
    };
    if (seg.kind === "pcm") {
      return transcribeAudio({
        ...common,
        filename: "voice.wav",
        data: encodeWav(seg.chunks),
      });
    }
    const blob = new Blob(seg.chunks, { type: seg.mime });
    return transcribeAudio({
      ...common,
      filename: `voice.${extensionFor(seg.mime)}`,
      data: new Uint8Array(await blob.arrayBuffer()),
    });
  }, []);

  const transcribeSegment = useCallback(
    async (i: number) => {
      const seg = segsRef.current[i];
      if (!seg || seg.chunks.length === 0) return;
      try {
        const text = await upload(seg, i);
        finalsRef.current[i] = text.trim();
        failedRef.current.delete(i);
        if (failedRef.current.size === 0) lastErrorRef.current = null;
        publish();
      } catch (err) {
        console.error("[corvus] voice transcription failed:", err);
        lastErrorRef.current = err instanceof Error ? err : new Error(String(err));
        failedRef.current.add(i);
      }
    },
    [upload, publish]
  );

  const openRecorder = useCallback((i: number) => {
    const stream = streamRef.current;
    if (!stream) return null;
    const mime = bestAudioMime((t) =>
      typeof MediaRecorder !== "undefined" &&
      typeof MediaRecorder.isTypeSupported === "function"
        ? MediaRecorder.isTypeSupported(t)
        : false
    );
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(stream, {
        ...(mime ? { mimeType: mime } : {}),
        audioBitsPerSecond: AUDIO_BPS,
      });
    } catch {

      rec = new MediaRecorder(stream);
    }
    segsRef.current[i] = {
      kind: "blob",
      chunks: [],
      mime: rec.mimeType || mime || "audio/webm",
    };
    rec.ondataavailable = (e) => {
      const seg = segsRef.current[i];
      if (e.data.size > 0 && seg?.kind === "blob") seg.chunks.push(e.data);
    };
    return rec;
  }, []);

  const rotate = useCallback(
    (onStop: () => void) => {
      const i = currentSegRef.current;
      pendingRef.current.push(transcribeSegment(i));
      currentSegRef.current = i + 1;
      segStartedRef.current = Date.now();
      silenceSinceRef.current = null;

      const rec = openRecorder(currentSegRef.current);
      if (!rec) return;
      rec.onstop = onStop;
      recRef.current = rec;
      rec.start();
    },
    [openRecorder, transcribeSegment]
  );

  const finalize = useCallback(async () => {
    pendingRef.current.push(transcribeSegment(currentSegRef.current));
    await Promise.allSettled(pendingRef.current);
    pendingRef.current = [];
    const failed = [...failedRef.current];
    const retryable =
      lastErrorRef.current instanceof ProviderError &&
      (lastErrorRef.current.code === "network" ||
        lastErrorRef.current.code === "rate-limit");
    if (failed.length && retryable) {
      await Promise.allSettled(failed.map((i) => transcribeSegment(i)));
    }
    publish();
    if (failedRef.current.size) {
      const reason = lastErrorRef.current?.message || tr("Unknown error");
      const hasPartial = finalsRef.current.some(Boolean);
      optsRef.current.onNotice(
        hasPartial
          ? tr("Part of the recording could not be transcribed: {reason}", { reason })
          : tr("Transcription failed: {reason}", { reason })
      );
    }
    if (!discardedRef.current) {
      optsRef.current.onFinal(joinTranscripts(finalsRef.current, ""));
    }
  }, [publish, transcribeSegment]);

  const finish = useCallback(() => {
    if (!activeRef.current) return;
    rotatingRef.current = false;
    if (pcmModeRef.current) {
      cleanup();
      setState("working");
      void finalize().then(() => setState("idle"));
      return;
    }
    const rec = recRef.current;
    if (!rec) return;
    try {
      if (rec.state !== "inactive") rec.stop();
    } catch {
      cleanup();
      setState("idle");
    }
  }, [cleanup, finalize]);

  const start = useCallback(async () => {
    if (activeRef.current) return false;
    if (
      !navigator.mediaDevices ||
      (typeof AudioContext === "undefined" && typeof MediaRecorder === "undefined")
    ) {
      optsRef.current.onNotice(tr("This device can't record audio."));
      return false;
    }
    if (!optsRef.current.apiKey().trim()) {
      optsRef.current.onNotice(
        tr("Voice needs an OpenAI or OpenRouter key — add one in Settings › Providers.")
      );
      return false;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: false,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch {
        optsRef.current.onNotice(
          tr("Microphone blocked — allow it for Obsidian and try again.")
        );
        return false;
      }
    }
    streamRef.current = stream;
    segsRef.current = [];
    finalsRef.current = [];
    failedRef.current = new Set();
    lastErrorRef.current = null;
    pendingRef.current = [];
    currentSegRef.current = 0;
    silenceSinceRef.current = null;
    analyserRef.current = null;
    bufRef.current = null;
    pcmRmsRef.current = 0;
    discardedRef.current = false;
    rotatingRef.current = false;
    setSeconds(0);
    setLevels(new Array(LEVEL_SLOTS).fill(0));

    let pcmReady = false;
    if (typeof AudioContext !== "undefined") {
      try {
        const ctx = new AudioContext();
        audioCtxRef.current = ctx;
        await ctx.resume().catch(() => {});
        const src = ctx.createMediaStreamSource(stream);
        sourceNodeRef.current = src;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        src.connect(analyser);
        analyserRef.current = analyser;
        bufRef.current = new Uint8Array(analyser.frequencyBinCount);

        const sink = ctx.createGain();
        sink.gain.value = 0;
        sink.connect(ctx.destination);
        sinkNodeRef.current = sink;

        const pushSamples = (input: Float32Array) => {
          if (!activeRef.current || discardedRef.current) return;
          let sum = 0;
          for (let i = 0; i < input.length; i++) {
            sum += input[i] * input[i];
          }
          if (input.length > 0) {
            const rms = Math.sqrt(sum / input.length);
            if (rms > pcmRmsRef.current) pcmRmsRef.current = rms;
          }
          const seg = segsRef.current[currentSegRef.current];
          if (!seg || seg.kind !== "pcm") return;
          const pcm = downsampleTo16k(input, ctx.sampleRate);
          if (pcm.length > 0) seg.chunks.push(pcm);
        };

        try {
          if (typeof AudioWorkletNode !== "undefined" && ctx.audioWorklet) {
            await ctx.audioWorklet.addModule(workletDataUri());
            const node = new AudioWorkletNode(ctx, "corvus-pcm-capture");
            node.port.onmessage = (e: MessageEvent<Float32Array>) => {
              if (e.data instanceof Float32Array) pushSamples(e.data);
            };
            src.connect(node);
            node.connect(sink);
            pcmNodeRef.current = node;
            pcmReady = true;
          }
        } catch { void 0; }

        if (!pcmReady && typeof ctx.createScriptProcessor === "function") {
          const proc = ctx.createScriptProcessor(4096, 1, 1);
          proc.onaudioprocess = (e) => {
            pushSamples(e.inputBuffer.getChannelData(0));
          };
          src.connect(proc);
          proc.connect(sink);
          pcmNodeRef.current = proc;
          pcmReady = true;
        }
      } catch { void 0; }
    }

    if (discardedRef.current) {
      cleanup();
      setState("idle");
      return false;
    }

    if (pcmReady) {
      segsRef.current[0] = { kind: "pcm", chunks: [] };
      pcmModeRef.current = true;
      activeRef.current = true;
    } else {
      const rec = openRecorder(0);
      if (!rec) {
        cleanup();
        return false;
      }
      const onStop = () => {
        if (rotatingRef.current) {
          rotatingRef.current = false;
          rotate(onStop);
          return;
        }
        cleanup();
        if (discardedRef.current) {
          setState("idle");
          return;
        }
        setState("working");
        void finalize().then(() => setState("idle"));
      };
      rec.onstop = onStop;
      recRef.current = rec;
      activeRef.current = true;
      rec.start();
    }

    startedAtRef.current = Date.now();
    segStartedRef.current = Date.now();

    tickRef.current = window.setInterval(() => {
      if (!activeRef.current) return;
      const now = Date.now();
      const elapsed = (now - startedAtRef.current) / 1000;
      setSeconds(elapsed);
      if (elapsed >= MAX_SECONDS) {
        optsRef.current.onNotice(tr("Recording stopped at 5 minutes."));
        finish();
        return;
      }
      const silenceMs = silenceSinceRef.current
        ? now - silenceSinceRef.current
        : 0;
      if (
        !rotatingRef.current &&
        shouldRotate({ durationMs: now - segStartedRef.current, silenceMs })
      ) {
        if (pcmModeRef.current) {
          const i = currentSegRef.current;
          currentSegRef.current = i + 1;
          segsRef.current[i + 1] = { kind: "pcm", chunks: [] };
          segStartedRef.current = now;
          silenceSinceRef.current = null;
          pendingRef.current.push(transcribeSegment(i));
          return;
        }
        const active = recRef.current;
        if (active?.state !== "recording") return;
        rotatingRef.current = true;
        try {
          active.stop();
        } catch {
          rotatingRef.current = false;
        }
      }
    }, 200);

    levelTimerRef.current = window.setInterval(() => {
      if (activeRef.current) readLevel();
    }, LEVEL_MS);

    if (analyserRef.current || pcmReady) {
      let last = 0;
      const sample = () => {
        rafRef.current = window.requestAnimationFrame(sample);
        const now = performance.now();
        if (now - last < LEVEL_MS) return;
        last = now;
        const level = readLevel();
        if (level !== null) setLevels((prev) => [...prev, level].slice(-LEVEL_SLOTS));
      };
      sample();
    }

    setState("recording");
    return true;
  }, [openRecorder, cleanup, finalize, finish, readLevel, rotate, transcribeSegment]);

  const cancel = useCallback(() => {
    const rec = recRef.current;
    discardedRef.current = true;
    rotatingRef.current = false;
    optsRef.current.onCancel();
    if (!pcmModeRef.current && rec && rec.state !== "inactive") {
      rec.stop();
    } else {
      cleanup();
      setState("idle");
    }
  }, [cleanup]);

  useEffect(() => {
    if (state === "idle" || state === "working") return;

    const doc = activeDocument ?? document;
    const onHide = () => {
      if (doc.hidden) finish();
    };
    doc.addEventListener("visibilitychange", onHide);
    return () => doc.removeEventListener("visibilitychange", onHide);
  }, [state, finish]);

  return { state, seconds, levels, start, cancel, finish };
}
