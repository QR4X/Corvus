import { memo, useState } from "react";
import type CorvusPlugin from "../../main";
import { useChatStore, type ChatMessage } from "../../store/chat";
import type { TraceGroup } from "../../core/trace";
import { Markdown } from "../Markdown";
import { Icon } from "../Icon";
import { ImageModal } from "../ImageModal";
import { speak, stopSpeaking } from "../readAloud";
import { attachmentLabel, attachmentThumb } from "../attachSources";
import { ThinkingTrace } from "../ThinkingTrace";
import { tr } from "../../i18n/tr";

export function Pill({
  label,
  logo,
  onClick,
}: {
  label: string;
  logo?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="corvus-pill"
      onClick={onClick}
    >
      {logo && <Icon name={logo} size={16} className="corvus-pill-logo" />}
      <span className="corvus-pill-label">{label}</span>
    </button>
  );
}

function ReadAloudButton({
  plugin,
  text,
}: {
  plugin: CorvusPlugin;
  text: string;
}) {
  const [speaking, setSpeaking] = useState(false);
  return (
    <button
      type="button"
      className={speaking ? "corvus-msg-listen is-on" : "corvus-msg-listen"}
      aria-label={speaking ? tr("Stop") : tr("Read aloud")}
      onClick={() => {
        if (speaking) {
          stopSpeaking();
          setSpeaking(false);
          return;
        }
        setSpeaking(true);
        void speak(plugin, text).finally(() => setSpeaking(false));
      }}
    >
      <Icon name={speaking ? "square" : "volume-2"} size={15} />
      <span>{speaking ? tr("Stop") : tr("Listen")}</span>
    </button>
  );
}

export const MessageRow = memo(function MessageRow({
  msg,
  plugin,
  streaming,
  glow,
  trace,
}: {
  msg: ChatMessage;
  plugin: CorvusPlugin;
  streaming: boolean;
  glow?: boolean;
  trace?: TraceGroup;
}) {
  switch (msg.type) {
    case "user":
      return (
        <div className="corvus-msg corvus-msg-user" data-msg={msg.id}>
          {msg.attachments && msg.attachments.length > 0 && (
            <div className="corvus-msg-attachments">
              {msg.attachments.map((a, i) => {
                const thumb = attachmentThumb(a);
                return thumb.kind === "image" ? (
                  <button
                    key={i}
                    type="button"
                    className="corvus-msg-attachment-img-btn"
                    aria-label={attachmentLabel(a)}
                    onClick={() =>
                      new ImageModal(plugin.app, thumb.url, attachmentLabel(a)).open()
                    }
                  >
                    <img
                      className="corvus-msg-attachment-img"
                      src={thumb.url}
                      alt=""
                    />
                  </button>
                ) : (
                  <span className="corvus-pill-chip" key={i}>
                    <span className="corvus-pill-chip-emoji" aria-hidden="true">
                      <Icon name={thumb.name} size={14} />
                    </span>
                    <span className="corvus-pill-chip-label">
                      {attachmentLabel(a)}
                    </span>
                  </span>
                );
              })}
            </div>
          )}
          <div className="corvus-msg-text">{msg.content}</div>
        </div>
      );
    case "ai-response":
      return (
        <div
          data-msg={msg.id}
          className={
            "corvus-msg corvus-msg-ai" +
            (msg.isError ? " corvus-msg-error" : "") +
            (glow ? " is-done" : "")
          }
        >
          {trace && <ThinkingTrace group={trace} live={false} app={plugin.app} />}
          {msg.isError ? (
            <div className="corvus-msg-text">{msg.content}</div>
          ) : (
            <Markdown
              app={plugin.app}
              text={msg.content}
              streaming={streaming}
            />
          )}
          {plugin.settings.ttsEnabled && !msg.isError && msg.content.trim() && (
            <ReadAloudButton plugin={plugin} text={msg.content} />
          )}
          {msg.truncated && <small className="corvus-msg-note">{tr("truncated")}</small>}
        </div>
      );
    case "ai-comment":
      return (
        <div className="corvus-msg corvus-msg-comment" data-msg={msg.id}>
          <span>{msg.content}</span>
        </div>
      );
    case "ai-options":
      return (
        <div className="corvus-msg corvus-msg-options" data-msg={msg.id}>
          <div>{msg.prompt}</div>
          <div className="corvus-suggestions">
            {msg.options.map((o, i) => (
              <button
                key={i}
                type="button"
                className={
                  msg.selectedIndex === i ? "corvus-chip is-active" : "corvus-chip"
                }
                disabled={msg.selectedIndex !== undefined}
                onClick={() => useChatStore.getState().selectOption(msg.id, i)}
              >
                {o}
              </button>
            ))}
          </div>
        </div>
      );
    default:
      return null;
  }
});
