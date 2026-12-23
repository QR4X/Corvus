import type { AskAnswer, AskQuestion, AskUserResult } from "../agent/types";
import { useChatStore } from "../store/chat";

interface PendingEntry {
  id: string;
  chatId: string | null;
  resolve: (result: AskUserResult) => void;
  cleanup: () => void;
}

const entries = new Map<string, PendingEntry>();
let seq = 0;

function hasOtherAskForChat(chatId: string | null): boolean {
  if (!chatId) return false;
  for (const e of entries.values()) {
    if (e.chatId === chatId) return true;
  }
  return false;
}

function finish(entry: PendingEntry, result: AskUserResult): void {
  if (!entries.delete(entry.id)) return;
  entry.cleanup();
  const st = useChatStore.getState();
  st.clearPendingAsk(entry.id);
  if (entry.chatId && !hasOtherAskForChat(entry.chatId)) {
    st.setWaitingChat(entry.chatId, false);
  }
  entry.resolve(result);
}

export function requestUserAnswers(
  chatId: string | null,
  questions: AskQuestion[],
  signal?: AbortSignal
): Promise<AskUserResult> {
  if (signal?.aborted) {
    return Promise.resolve({ status: "cancelled", reason: "aborted" });
  }
  const id = `ask-${Date.now()}-${++seq}`;
  return new Promise<AskUserResult>((resolve) => {
    const onAbort = () => {
      const current = entries.get(id);
      if (current) finish(current, { status: "cancelled", reason: "aborted" });
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const entry: PendingEntry = {
      id,
      chatId,
      resolve,
      cleanup: () => signal?.removeEventListener("abort", onAbort),
    };
    entries.set(id, entry);
    const st = useChatStore.getState();
    st.setWaitingChat(chatId, true);
    st.setPendingAsk({ id, chatId, questions });
  });
}

export function submitAskAnswers(id: string, answers: AskAnswer[]): void {
  const entry = entries.get(id);
  if (!entry) return;
  finish(entry, { status: "answered", answers });
}

export function cancelAsk(
  id: string,
  reason: "user" | "closed" = "user"
): void {
  const entry = entries.get(id);
  if (!entry) return;
  finish(entry, { status: "cancelled", reason });
}

export function cancelAsksForChat(
  chatId: string,
  reason: "user" | "closed" | "aborted" = "closed"
): void {
  for (const entry of [...entries.values()]) {
    if (entry.chatId === chatId) finish(entry, { status: "cancelled", reason });
  }
}

export function clearPendingAsk(): void {
  for (const entry of [...entries.values()]) {
    finish(entry, { status: "cancelled", reason: "closed" });
  }
}
