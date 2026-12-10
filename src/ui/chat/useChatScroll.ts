import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { useChatStore, type ChatMessage } from "../../store/chat";
import { decideScroll, shouldShowJump } from "../follow";
import { commit } from "../haptics";

export function useChatScroll({
  scrollRef,
  composerRef,
  messages,
  isLoading,
  streamingId,
  currentChatId,
}: {
  scrollRef: RefObject<HTMLDivElement>;
  composerRef: RefObject<HTMLElement>;
  messages: ChatMessage[];
  isLoading: boolean;
  streamingId: string | null;
  currentChatId: string | null;
}) {
  const [following, setFollowing] = useState(true);
  const followingRef = useRef(true);
  followingRef.current = following;

  const [jumpId, setJumpId] = useState<string | null>(null);
  const prevHeightRef = useRef(0);
  const gestureRef = useRef(false);
  const publishRef = useRef<(() => void) | null>(null);

  const stickToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [scrollRef]);

  const resumeRef = useRef<
    | { scroll: number; since: number }
    | { messageId: string; since: number }
    | null
  >(null);

  const applyResume = useCallback(() => {
    const target = resumeRef.current;
    const el = scrollRef.current;
    if (!target || !el) return false;
    const gaveUp = Date.now() - target.since > 1500;
    if ("messageId" in target) {
      const msg = el.querySelector<HTMLElement>(`[data-msg="${target.messageId}"]`);
      if (!msg) {
        if (!gaveUp) return false;
        resumeRef.current = null;
        return false;
      }

      const dest = Math.max(0, msg.offsetTop - 12);
      el.scrollTop = dest;

      if (!gaveUp && Math.abs(el.scrollTop - dest) > 2) return false;
    } else {
      const dest = target.scroll;
      el.scrollTop = dest;
      if (!gaveUp && Math.abs(el.scrollTop - dest) > 2) return false;
    }
    resumeRef.current = null;
    prevHeightRef.current = el.scrollHeight;
    followingRef.current = false;
    setFollowing(false);
    return true;
  }, [scrollRef]);

  const reevaluate = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;

    if (resumeRef.current) {
      applyResume();
      prevHeightRef.current = el.scrollHeight;
      return;
    }
    const { pin, following: atBottom } = decideScroll({
      gesture: gestureRef.current,
      previousHeight: prevHeightRef.current,
      currentHeight: el.scrollHeight,
      scrollTop: el.scrollTop,
      clientHeight: el.clientHeight,
    });
    if (pin) el.scrollTop = el.scrollHeight;
    prevHeightRef.current = el.scrollHeight;
    if (atBottom !== followingRef.current) {
      followingRef.current = atBottom;
      setFollowing(atBottom);
    }
    if (atBottom) setJumpId(null);
  }, [applyResume, scrollRef]);

  const scrollToBottom = useCallback(() => {
    resumeRef.current = null;
    gestureRef.current = false;
    followingRef.current = true;
    setFollowing(true);
    setJumpId(null);
    stickToBottom();
    const el = scrollRef.current;
    if (el) prevHeightRef.current = el.scrollHeight;
  }, [stickToBottom, scrollRef]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    prevHeightRef.current = el.scrollHeight;

    const obs = new MutationObserver(reevaluate);
    obs.observe(el, { childList: true, subtree: true, characterData: true });

    let settleTimer = 0;
    const startGesture = () => {
      gestureRef.current = true;
      window.clearTimeout(settleTimer);
      settleTimer = 0;
    };
    const endGesture = () => {
      window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => {
        settleTimer = 0;
        gestureRef.current = false;
        reevaluate();
      }, 320);
    };
    const onScroll = () => {
      useChatStore.setState({
        viewScrollTop: el.scrollTop,
        viewChatId: useChatStore.getState().currentChatId,
      });

      if (settleTimer) endGesture();
      reevaluate();
    };

    const captureOpts = { passive: true, capture: true } as const;
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("touchstart", startGesture, captureOpts);
    el.addEventListener("touchend", endGesture, captureOpts);
    el.addEventListener("touchcancel", endGesture, captureOpts);
    el.addEventListener("wheel", startGesture, captureOpts);
    el.addEventListener("wheel", endGesture, captureOpts);
    const mouseDown = (e: PointerEvent) => {
      if (e.pointerType !== "touch") startGesture();
    };
    const mouseUp = (e: PointerEvent) => {
      if (e.pointerType !== "touch") endGesture();
    };
    el.addEventListener("pointerdown", mouseDown, captureOpts);
    window.addEventListener("pointerup", mouseUp);

    return () => {
      obs.disconnect();
      window.clearTimeout(settleTimer);
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("touchstart", startGesture, captureOpts);
      el.removeEventListener("touchend", endGesture, captureOpts);
      el.removeEventListener("touchcancel", endGesture, captureOpts);
      el.removeEventListener("wheel", startGesture, captureOpts);
      el.removeEventListener("wheel", endGesture, captureOpts);
      el.removeEventListener("pointerdown", mouseDown, captureOpts);
      window.removeEventListener("pointerup", mouseUp);
    };
  }, [reevaluate, scrollRef]);

  useEffect(() => {
    reevaluate();
  }, [messages, streamingId, reevaluate]);

  useEffect(() => {
    const el = composerRef.current;
    const root = el?.closest(".corvus-root") as HTMLElement | null;
    if (!el || !root) return;
    const publish = () => {
      root.style.setProperty(
        "--corvus-composer-h",
        `${Math.max(0, Math.round(el.getBoundingClientRect().height))}px`
      );
      reevaluate();
    };
    publishRef.current = publish;
    publish();
    const obs = new ResizeObserver(publish);
    obs.observe(el);
    return () => obs.disconnect();
  }, [reevaluate, composerRef]);

  useLayoutEffect(() => {
    publishRef.current?.();
  });

  useEffect(() => {
    const { resumeScroll, resumeMessageId } = useChatStore.getState();
    if (resumeScroll !== null || resumeMessageId !== null) {
      useChatStore.getState().setResume({});
      gestureRef.current = false;
      setJumpId(null);
      followingRef.current = false;
      setFollowing(false);
      resumeRef.current =
        resumeMessageId !== null
          ? { messageId: resumeMessageId, since: Date.now() }
          : { scroll: resumeScroll as number, since: Date.now() };

      window.requestAnimationFrame(() => applyResume());
      return;
    }

    const { viewChatId, viewScrollTop } = useChatStore.getState();
    if (currentChatId && viewChatId === currentChatId && viewScrollTop > 0) {
      gestureRef.current = false;
      setJumpId(null);
      followingRef.current = false;
      setFollowing(false);
      resumeRef.current = { scroll: viewScrollTop, since: Date.now() };
      window.requestAnimationFrame(() => applyResume());
      return;
    }
    resumeRef.current = null;
    scrollToBottom();
  }, [currentChatId, applyResume, scrollToBottom]);

  const replyingRef = useRef(false);
  useEffect(() => {
    const replyingNow = isLoading || streamingId !== null;
    const finished = replyingRef.current && !replyingNow;
    replyingRef.current = replyingNow;
    if (!finished) return;
    if (followingRef.current) return;
    const last = [...messages]
      .reverse()
      .find((m) => m.type === "ai-response");
    if (!last) return;
    setJumpId(last.id);
    commit();
  }, [isLoading, streamingId, messages]);

  const showJump = shouldShowJump(
    following,
    isLoading || streamingId !== null,
    jumpId !== null
  );

  const onComposerFocus = useCallback(() => {
    if (!followingRef.current) return;
    stickToBottom();
    window.setTimeout(stickToBottom, 350);
  }, [stickToBottom]);

  return {
    jumpId,
    showJump,
    scrollToBottom,
    onComposerFocus,
  };
}
