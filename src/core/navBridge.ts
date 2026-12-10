type OpenChatHandler = (chatId: string | null) => void;

const listeners = new Set<OpenChatHandler>();
let pending: { has: boolean; chatId: string | null } = { has: false, chatId: null };

export function requestOpenChat(chatId: string | null): void {
  if (listeners.size === 0) {
    pending = { has: true, chatId };
    return;
  }
  for (const fn of listeners) fn(chatId);
}

export function listenForOpenChat(fn: OpenChatHandler): () => void {
  listeners.add(fn);
  if (pending.has) {
    const id = pending.chatId;
    pending = { has: false, chatId: null };
    fn(id);
  }
  return () => {
    listeners.delete(fn);
  };
}

export function clearOpenChat(): void {
  pending = { has: false, chatId: null };
}
