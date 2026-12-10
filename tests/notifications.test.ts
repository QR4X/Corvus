import { beforeEach, describe, expect, it, vi } from "vitest";
import { __noticeInstances, __notices, Platform } from "obsidian";
import { clearOpenChat, listenForOpenChat, requestOpenChat } from "../src/core/navBridge";
import { isChatVisible, notifyUser, type NotifyPluginLike } from "../src/core/notifications";
import { useChatStore } from "../src/store/chat";

function fakePlugin(
  overrides: {
    notifyInObsidian?: boolean;
    notifyDesktopOs?: boolean;
    collapsed?: boolean;
  } = {}
): NotifyPluginLike & { opened: Array<string | null> } {
  const opened: Array<string | null> = [];
  return {
    opened,
    app: {
      workspace: {
        rightSplit: { collapsed: overrides.collapsed ?? false },
      },
    } as NotifyPluginLike["app"],
    settings: {
      notifyInObsidian: overrides.notifyInObsidian ?? true,
      notifyDesktopOs: overrides.notifyDesktopOs ?? false,
    },
    openChatFromNotice: async (chatId) => {
      opened.push(chatId);
    },
  };
}

beforeEach(() => {
  __notices.length = 0;
  __noticeInstances.length = 0;
  clearOpenChat();
  Platform.isMobile = false;
  useChatStore.setState({
    corvusVisible: true,
    activeScreen: "chat",
    currentChatId: "chat-1",
    background: null,
  });
});

describe("navBridge", () => {
  it("buffers a cold request until the first listener subscribes", () => {
    requestOpenChat("chat-cold");
    const received: Array<string | null> = [];
    const off = listenForOpenChat((id) => received.push(id));
    expect(received).toEqual(["chat-cold"]);
    requestOpenChat("chat-live");
    expect(received).toEqual(["chat-cold", "chat-live"]);
    off();
  });

  it("drops buffered requests on clearOpenChat", () => {
    requestOpenChat("stale");
    clearOpenChat();
    const received: Array<string | null> = [];
    const off = listenForOpenChat((id) => received.push(id));
    expect(received).toEqual([]);
    off();
  });
});

describe("isChatVisible", () => {
  it("returns true only when Corvus is visible, on chat, expanded, and showing the same chat", () => {
    const p = fakePlugin();
    expect(isChatVisible(p.app, "chat-1")).toBe(true);
    expect(isChatVisible(p.app, null)).toBe(true);
    expect(isChatVisible(p.app, "chat-other")).toBe(false);

    useChatStore.getState().setActiveScreen("home");
    expect(isChatVisible(p.app, "chat-1")).toBe(false);

    useChatStore.getState().setActiveScreen("chat");
    useChatStore.getState().setCorvusVisible(false);
    expect(isChatVisible(p.app, "chat-1")).toBe(false);

    useChatStore.getState().setCorvusVisible(true);
    const collapsedPlugin = fakePlugin({ collapsed: true });
    expect(isChatVisible(collapsedPlugin.app, "chat-1")).toBe(false);
  });
});

describe("notifyUser", () => {
  it("suppresses Obsidian Notice when the target chat is actively visible", () => {
    const p = fakePlugin();
    const h = notifyUser(p, {
      kind: "question",
      chatId: "chat-1",
      title: "Corvus has a question",
      detail: "Which format?",
    });
    expect(__noticeInstances).toHaveLength(0);
    h.dismiss();
  });

  it("shows persistent Notice for question/approval and timed Notice for finished when unfocused", () => {
    const p = fakePlugin({ collapsed: true });
    const h1 = notifyUser(p, {
      kind: "question",
      chatId: "chat-1",
      title: "Corvus has a question",
      detail: "Pick A or B",
    });
    expect(__noticeInstances).toHaveLength(1);
    expect(__noticeInstances[0].duration).toBe(0);
    expect(__notices[0]).toBe("Corvus has a question");
    h1.dismiss();
    expect(__noticeInstances[0].hidden).toBe(true);

    notifyUser(p, {
      kind: "finished",
      chatId: "chat-1",
      title: "Reply ready",
      detail: "Done",
    });
    expect(__noticeInstances).toHaveLength(2);
    expect(__noticeInstances[1].duration).toBe(6000);
  });

  it("respects notifyInObsidian = false", () => {
    const p = fakePlugin({ collapsed: true, notifyInObsidian: false });
    notifyUser(p, { kind: "approval", chatId: "chat-1", title: "Needs approval" });
    expect(__noticeInstances).toHaveLength(0);
  });

  it("never creates Desktop OS Notification on mobile", () => {
    Platform.isMobile = true;
    const spy = vi.fn();
    vi.stubGlobal("Notification", Object.assign(spy, { permission: "granted" }));
    const p = fakePlugin({ collapsed: true, notifyDesktopOs: true });
    notifyUser(p, { kind: "question", chatId: "chat-1", title: "Question" });
    expect(spy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
