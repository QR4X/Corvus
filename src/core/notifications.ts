import { Notice, Platform, setIcon, type App } from "obsidian";
import { tr } from "../i18n/tr";
import { useChatStore } from "../store/chat";

export type NotifyKind = "question" | "approval" | "finished";

export interface NotifyPluginLike {
  app: App;
  settings: {
    notifyInObsidian?: boolean;
    notifyDesktopOs?: boolean;
  };
  openChatFromNotice(chatId: string | null): Promise<void>;
}

export interface NotifyHandle {
  dismiss: () => void;
}

const FINISHED_NOTICE_MS = 6000;

const KIND_ICON: Record<NotifyKind, string> = {
  question: "help-circle",
  approval: "shield-alert",
  finished: "check-circle-2",
};

function defaultLabel(kind: NotifyKind): string {
  if (kind === "question") return tr("Needs answer");
  if (kind === "approval") return tr("Needs approval");
  return tr("Reply ready");
}

export function isChatVisible(app: App, chatId: string | null): boolean {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") {
    return false;
  }
  const st = useChatStore.getState();
  if (!st.corvusVisible || st.activeScreen !== "chat") return false;
  if (chatId !== null && st.backgrounds[chatId]) return false;
  if (chatId !== null && st.currentChatId !== chatId) return false;
  const rightSplit = (app as { workspace?: { rightSplit?: { collapsed?: boolean } } })
    .workspace?.rightSplit;
  if (rightSplit?.collapsed === true) return false;
  return true;
}

function buildNoticeContent(
  kind: NotifyKind,
  label: string,
  onClick: () => void
): string | DocumentFragment {
  if (typeof createFragment !== "function") {
    return label;
  }
  return createFragment((frag) => {
    const wrap = frag.createDiv({ cls: `corvus-notice is-${kind}` });
    const iconEl = wrap.createSpan({ cls: "corvus-notice-icon" });
    setIcon(iconEl, KIND_ICON[kind]);
    wrap.createSpan({ cls: "corvus-notice-text", text: label });
    wrap.addEventListener("click", onClick);
  });
}

export function notifyUser(
  plugin: NotifyPluginLike,
  opts: {
    kind: NotifyKind;
    chatId: string | null;
    title?: string;
    detail?: string;
  }
): NotifyHandle {
  const label = opts.title?.trim() || defaultLabel(opts.kind);
  const visible = isChatVisible(plugin.app, opts.chatId);
  const focused = typeof document === "undefined" ? true : document.hasFocus();

  let notice: Notice | null = null;
  let osNote: Notification | null = null;

  const openTarget = () => {
    notice?.hide();
    osNote?.close();
    void plugin.openChatFromNotice(opts.chatId);
  };

  if (!visible && plugin.settings.notifyInObsidian !== false) {
    const duration = opts.kind === "finished" ? FINISHED_NOTICE_MS : 0;
    const content = buildNoticeContent(opts.kind, label, openTarget);
    notice = new Notice(content, duration);
    notice.containerEl?.classList?.add("corvus-notice-box", `is-${opts.kind}`);
  }

  if (
    plugin.settings.notifyDesktopOs === true &&
    !Platform.isMobile &&
    !focused &&
    typeof Notification !== "undefined" &&
    Notification.permission === "granted"
  ) {
    try {
      osNote = new Notification(label, opts.detail ? { body: opts.detail } : undefined);
      osNote.onclick = () => {
        if (typeof window !== "undefined") window.focus();
        openTarget();
      };
    } catch {
      osNote = null;
    }
  }

  return {
    dismiss: () => {
      notice?.hide();
      osNote?.close();
    },
  };
}
