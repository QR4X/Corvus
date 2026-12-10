import type { AskAnswer, AskQuestion, AskUserResult } from "../agent/types";
import { useChatStore } from "../store/chat";

interface PendingEntry {
  id: string;
  resolve: (result: AskUserResult) => void;
  cleanup: () => void;
}

let activeEntry: PendingEntry | null = null;
let seq = 0;

function finish(entry: PendingEntry, result: AskUserResult): void {
  if (activeEntry?.id !== entry.id) return;
  activeEntry = null;
  entry.cleanup();
  const st = useChatStore.getState();
  if (st.pendingAsk?.id === entry.id) st.setPendingAsk(null);
  st.setWaitingChatId(null);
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
  if (activeEntry) {
    finish(activeEntry, { status: "cancelled", reason: "closed" });
  }
  const id = `ask-${Date.now()}-${++seq}`;
  return new Promise<AskUserResult>((resolve) => {
    const onAbort = () => {
      if (activeEntry?.id === id) {
        finish(activeEntry, { status: "cancelled", reason: "aborted" });
      }
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const entry: PendingEntry = {
      id,
      resolve,
      cleanup: () => signal?.removeEventListener("abort", onAbort),
    };
    activeEntry = entry;
    const st = useChatStore.getState();
    st.setWaitingChatId(chatId);
    st.setPendingAsk({ id, chatId, questions });
  });
}

export function submitAskAnswers(id: string, answers: AskAnswer[]): void {
  if (!activeEntry || activeEntry.id !== id) return;
  finish(activeEntry, { status: "answered", answers });
}

export function cancelAsk(
  id: string,
  reason: "user" | "closed" = "user"
): void {
  if (!activeEntry || activeEntry.id !== id) return;
  finish(activeEntry, { status: "cancelled", reason });
}

export function clearPendingAsk(): void {
  if (!activeEntry) return;
  finish(activeEntry, { status: "cancelled", reason: "closed" });
}
