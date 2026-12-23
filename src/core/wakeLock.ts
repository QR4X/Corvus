import { useChatStore } from "../store/chat";

export interface NativeKeepAwake {
  keepAwake(): Promise<void>;
  allowSleep(): Promise<void>;
}

export interface WakeLockEnv {
  wakeLock?: {
    request(type: "screen"): Promise<WakeLockSentinel>;
  };
  keepAwake?: NativeKeepAwake;
  document: {
    visibilityState: string;
    addEventListener(type: "visibilitychange", cb: () => void): void;
    removeEventListener(type: "visibilitychange", cb: () => void): void;
  };
}

export interface WakeLockSentinel {
  release(): Promise<void>;
  addEventListener(type: "release", cb: () => void): void;
}

interface WakeLockWatch {

  recheck(): void;

  dispose(): void;
}

function detectNativeKeepAwake(): NativeKeepAwake | undefined {
  const cap = (
    globalThis as {
      Capacitor?: { Plugins?: { KeepAwake?: Partial<NativeKeepAwake> } };
    }
  ).Capacitor;
  const plugin = cap?.Plugins?.KeepAwake;
  if (
    plugin &&
    typeof plugin.keepAwake === "function" &&
    typeof plugin.allowSleep === "function"
  ) {
    return plugin as NativeKeepAwake;
  }
  return undefined;
}

export function browserEnv(
  nav: { wakeLock?: WakeLockEnv["wakeLock"] } = navigator,
  doc: WakeLockEnv["document"] = document,
  keepAwake: NativeKeepAwake | undefined = detectNativeKeepAwake()
): WakeLockEnv {
  return { wakeLock: nav.wakeLock, keepAwake, document: doc };
}

export function watchWakeLock(
  enabled: () => boolean,
  env: WakeLockEnv = browserEnv()
): WakeLockWatch {
  let sentinel: WakeLockSentinel | null = null;
  let nativeHeld = false;

  let generation = 0;

  const release = (): void => {
    generation++;
    const s = sentinel;
    sentinel = null;
    if (s) void s.release().catch(() => {});
    if (nativeHeld) {
      nativeHeld = false;
      void env.keepAwake?.allowSleep().catch(() => {});
    }
  };

  const acquire = (): void => {
    const g = generation;
    if (env.keepAwake && !nativeHeld) {
      void env.keepAwake.keepAwake().then(
        () => {
          if (g !== generation) {
            void env.keepAwake?.allowSleep().catch(() => {});
          } else {
            nativeHeld = true;
          }
        },
        () => {
          nativeHeld = false;
        }
      );
    }
    if (sentinel || !env.wakeLock) return;
    void env.wakeLock.request("screen").then(
      (s) => {
        if (g !== generation) {
          void s.release().catch(() => {});
          return;
        }
        sentinel = s;
        s.addEventListener("release", () => {

          if (sentinel === s) sentinel = null;
        });
      },
      () => {
        sentinel = null;
      }
    );
  };

  const recheck = (): void => {
    const state = useChatStore.getState();
    const active = state.isLoading || state.isVoiceActive;
    if (!active || !enabled() || env.document.visibilityState !== "visible") {
      release();
      return;
    }
    acquire();
  };

  const noStore = useChatStore.subscribe((state, prev) => {
    if (
      state.isLoading !== prev.isLoading ||
      state.isVoiceActive !== prev.isVoiceActive
    ) {
      recheck();
    }
  });
  env.document.addEventListener("visibilitychange", recheck);

  return {
    recheck,
    dispose: () => {
      noStore();
      env.document.removeEventListener("visibilitychange", recheck);
      release();
    },
  };
}
