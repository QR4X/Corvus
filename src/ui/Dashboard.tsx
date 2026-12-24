import { useState } from "react";
import { Platform } from "obsidian";
import type CorvusPlugin from "../main";
import type { ChatSession } from "../core/session";
import { CHAT_MODES, isChatMode, type ChatMode } from "../core/session";
import { useChatStore } from "../store/chat";
import { ChatList } from "./ChatList";
import { useChatSummaries, useUnreadChats } from "./chatHooks";
import { Icon } from "./Icon";
import { UsageCard } from "./UsageCard";
import { alertCount } from "./chatAlert";
import {
  MODULES,
  chatsOfModule,
  defaultSegment,
  modulePlaceholder,
} from "./modules";
import type { ChatSummary } from "../core/chatPersistence";
import { tr } from "../i18n/tr";

const RECENT_COUNT = 6;

export function Dashboard({
  plugin,
  session,
  tab,
  onTab,
  onOpenMenu,
  onNewChat,
  onStartChat,
  onOpenChat,
  onOpenHistory,
  onOpenUsage,
  onOpenProjects,
  onOpenSkills,
}: {
  plugin: CorvusPlugin;
  session: ChatSession;
  tab: string;
  onTab: (id: string) => void;
  onOpenMenu: () => void;
  onNewChat: (mode: ChatMode) => void;
  onStartChat?: (mode: ChatMode, prompt: string) => void;
  onOpenChat: (chat: ChatSummary) => void;
  onOpenHistory: () => void;
  onOpenUsage: () => void;
  onOpenProjects?: () => void;
  onOpenSkills?: () => void;
}) {
  const [draft, setDraft] = useState("");

  const toggleFullscreen = async () => {
    plugin.settings.mobileFullscreen = !plugin.settings.mobileFullscreen;
    await plugin.saveSettings();
  };

  const chats = useChatSummaries(plugin);
  const unread = useUnreadChats(plugin);
  const waitingIds = useChatStore((s) => s.waitingChatIds);

  const activeMode: ChatMode = isChatMode(tab)
    ? tab
    : defaultSegment(chats, plugin.settings.defaultMode);
  const visible = chatsOfModule(chats, activeMode);

  const launch = () => {
    const text = draft.trim();
    if (text && onStartChat) {
      setDraft("");
      onStartChat(activeMode, text);
      return;
    }
    onNewChat(activeMode);
  };

  return (
    <div className="corvus-chat corvus-dash-view">
      <header className="corvus-topbar is-bare">
        <button
          type="button"
          className="corvus-icon-btn"
          aria-label={tr("Open menu")}
          onClick={onOpenMenu}
        >
          <Icon name="menu" />
        </button>

        <span className="corvus-brand corvus-topbar-brand">Corvus</span>

        <nav className="corvus-topbar-nav" aria-label={tr("Corvus menu")}>
          {onOpenProjects && (
            <button
              type="button"
              className="corvus-topbar-link"
              onClick={onOpenProjects}
            >
              {tr("Projects")}
            </button>
          )}
          {onOpenSkills && (
            <button
              type="button"
              className="corvus-topbar-link"
              onClick={onOpenSkills}
            >
              {tr("Skills")}
            </button>
          )}
          <button
            type="button"
            className="corvus-topbar-link"
            onClick={onOpenUsage}
          >
            {tr("Usage")}
          </button>
        </nav>

        <div className="corvus-topbar-end">
          {Platform.isMobile && (
            <button
              type="button"
              className="corvus-icon-btn"
              aria-label={
                plugin.settings.mobileFullscreen
                  ? tr("Exit fullscreen")
                  : tr("Fullscreen")
              }
              aria-pressed={plugin.settings.mobileFullscreen === true}
              onClick={() => void toggleFullscreen()}
            >
              <Icon
                name={
                  plugin.settings.mobileFullscreen ? "minimize-2" : "maximize-2"
                }
              />
            </button>
          )}
          <button
            type="button"
            className="corvus-icon-btn"
            aria-label={tr("New chat")}
            onClick={() => onNewChat(activeMode)}
          >
            <Icon name="plus" />
          </button>
        </div>
      </header>

      <div className="corvus-messages corvus-home corvus-dash">
        <section className="corvus-dash-launch">
          <div className="corvus-dash-launch-head">
            <div
              className="corvus-dash-modes"
              role="radiogroup"
              aria-label={tr("Chat mode")}
            >
              {CHAT_MODES.map((m) => {
                const active = activeMode === m;
                const hasAlert =
                  alertCount(chats, m, { waitingIds, unread }) > 0;
                return (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-mode={m}
                    className={
                      active ? "corvus-dash-mode is-active" : "corvus-dash-mode"
                    }
                    onClick={() => onTab(m)}
                  >
                    <span className="corvus-dash-mode-dot" aria-hidden="true" />
                    <span>{tr(MODULES[m].short)}</span>
                    {hasAlert && (
                      <span className="corvus-seg-dot" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <textarea
            className="corvus-dash-input"
            rows={2}
            value={draft}
            placeholder={tr(modulePlaceholder(activeMode))}
            onChange={(e) => setDraft(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing)
                return;
              if (!Platform.isMobile || e.ctrlKey || e.metaKey) {
                e.preventDefault();
                launch();
              }
            }}
          />

          <div className="corvus-dash-launch-foot">
            <button
              type="button"
              className="corvus-dash-start-btn"
              onClick={launch}
            >
              <span>{tr("Start")}</span>
              <Icon name="arrow-right" size={14} />
            </button>
          </div>
        </section>

        <section className="corvus-dash-recents">
          <div className="corvus-home-headrow">
            <span className="corvus-section-label">
              {tr("Recent Conversations")}
            </span>

            {visible.length > RECENT_COUNT && (
              <button
                type="button"
                className="corvus-home-filter is-accent"
                onClick={() => {
                  onTab(activeMode);
                  onOpenHistory();
                }}
              >
                <span>{tr("See all {n}", { n: visible.length })}</span>
                <Icon name="chevron-right" size={14} />
              </button>
            )}
          </div>

          {visible.length > 0 ? (
            <ChatList
              plugin={plugin}
              session={session}
              chats={visible.slice(0, RECENT_COUNT)}
              onOpen={onOpenChat}
            />
          ) : (
            <div className="corvus-home-empty">
              <p>{tr(MODULES[activeMode].emptyLine)}</p>
            </div>
          )}
        </section>

        <UsageCard plugin={plugin} chats={chats} onOpen={onOpenUsage} />
      </div>
    </div>
  );
}
