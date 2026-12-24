import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ClipboardEvent } from "react";
import {
  arrayBufferToBase64,
  Notice,
  Platform,
  requestUrl,
} from "obsidian";
import type CorvusPlugin from "../main";
import {
  NEW_CHAT_DRAFT,
  useChatStore,
} from "../store/chat";
import { CHAT_MODES, type ChatSession } from "../core/session";
import {
  PROVIDERS,
  providerCredential,
} from "../core/providersMeta";
import {
  getModelCard,
  prettyModelName,
} from "../providers/modelDescriptions";
import { type EffortLevel } from "../core/effort";
import type { Skill } from "../skills/skills";
import { Icon } from "./Icon";
import { useVoice } from "./useVoice";
import { commit, screen, warn } from "./haptics";
import { composerMaxHeight, readKeyboardHeight } from "./composerSize";
import { pasteIsBig, pastedNote } from "./pasteAttachment";
import { htmlTitle, htmlToText } from "../core/html";
import { isImageExt } from "../core/imageStore";
import {
  attachImageFiles,
  linkNote,
  normalizeUrl,
  rankArtifacts,
  vaultArtifacts,
  attachmentLabel,
  attachmentThumb,
  type ArtifactLike,
} from "./attachSources";
import { getModelCapabilities } from "../providers/modelCapabilities";
import { getTranscriptionCredential } from "../providers/transcribe";
import { ConfirmModal, PromptModal, openPluginSettings } from "./modals";
import { openActions } from "./menu";
import { VoiceDock } from "./VoiceBar";
import {
  rankNotes,
  readNote,
  vaultNotes,
  wikilinkQuery,
  type NoteLike,
} from "./notePicker";
import { StarterScreen } from "./StarterScreen";
import { ThinkingTrace } from "./ThinkingTrace";
import { buildTurnTraces, type TurnTraces } from "../core/trace";
import type { ComposerInject } from "./App";
import { MODULES, moduleFabLabel, modulePlaceholder } from "./modules";
import { mergeModelOptions } from "./modelGroups";
import { MessageRow, Pill } from "./chat/MessageRow";
import { useChatScroll } from "./chat/useChatScroll";
import { EffortSheet, ModelSheet } from "./chat/ModelSheet";
import { PlusSheet } from "./chat/PlusSheet";
import { AskUserCard } from "./chat/AskUserCard";

import { FAVORITE_LIMIT } from "./SettingsTab";
import { asText } from "../core/text";
import { tr } from "../i18n/tr";

export function ChatView({
  plugin,
  session,
  inject,
  onOpenMenu,
  onBackHome,
  onUseSkill,
}: {
  plugin: CorvusPlugin;
  session: ChatSession;
  inject: ComposerInject | null;
  onOpenMenu?: () => void;
  onBackHome: () => void;
  onUseSkill: (skill: Skill) => void;
}) {
  const messages = useChatStore((s) => s.messages);

  const anyReplying = useChatStore((s) => s.isLoading);
  const turnChatId = useChatStore((s) => s.turnChatId);
  const loadingChat = useChatStore((s) => s.loadingChat);
  const streamingId = useChatStore((s) => s.streamingMessageId);
  const currentChatId = useChatStore((s) => s.currentChatId);

  const isLoading = anyReplying && turnChatId === currentChatId;

  const otherReplying = anyReplying && !isLoading;

  const currentChatTitle = useChatStore((s) => s.currentChatTitle);

  const attachments = useChatStore((s) => s.attachments);
  const addAttachment = useChatStore((s) => s.addAttachment);
  const removeAttachment = useChatStore((s) => s.removeAttachment);

  const queued = useChatStore((s) => s.queued);
  const pushQueued = useChatStore((s) => s.pushQueued);
  const removeQueued = useChatStore((s) => s.removeQueued);

  const cfg = session.config;

  const draftKey = currentChatId ?? NEW_CHAT_DRAFT;
  const draft = useChatStore((s) => s.drafts[draftKey] ?? "");
  const writeDraft = useChatStore((s) => s.setDraft);
  const setDraft = useCallback(
    (next: string | ((prev: string) => string)) =>
      writeDraft(
        draftKey,
        typeof next === "function"
          ? next(useChatStore.getState().drafts[draftKey] ?? "")
          : next
      ),
    [draftKey, writeDraft]
  );

  const [sheet, setSheet] = useState<"model" | "effort" | "plus" | null>(
    null
  );

  const [pickProvider, setPickProvider] = useState(cfg.provider);

  const [modelQuery, setModelQuery] = useState("");

  const [modelTab, setModelTab] = useState("");
  const [modelView, setModelView] = useState<"root" | "list" | "effort">(
    "root"
  );

  const [liveText, setLiveText] = useState("");

  const [mention, setMention] = useState<{ start: number; query: string } | null>(
    null
  );

  const [plusView, setPlusView] = useState<
    "root" | "notes" | "skills" | "artifacts"
  >("root");
  const [noteQuery, setNoteQuery] = useState("");

  const imageRef = useRef<HTMLInputElement>(null);
  const pdfRef = useRef<HTMLInputElement>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const composerRef = useRef<HTMLElement>(null);

  const focusBeforeSheet = useRef(false);

  const frameRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  const setDraftRef = useRef(setDraft);
  setDraftRef.current = setDraft;

  useLayoutEffect(() => {
    if (!inject) return;
    if (inject.text) {
      setDraftRef.current((d) => (d.trim() ? `${d}\n\n${inject.text}` : inject.text));
    }
    textareaRef.current?.focus({ preventScroll: true });
  }, [inject]);

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const fit = () => {
      const max = composerMaxHeight(
        window.innerHeight,
        readKeyboardHeight(document),
        window.visualViewport?.height
      );

      el.style.setProperty("--corvus-composer-max", `${max}px`);

      el.setCssStyles({ height: "0px" });
      el.style.height = `${Math.min(el.scrollHeight, max)}px`;
    };

    if (!el.style.height) fit();
    else if (!frameRef.current) {
      frameRef.current = window.requestAnimationFrame(() => {
        frameRef.current = 0;
        fit();
      });
    }
    const vv = window.visualViewport;
    window.addEventListener("resize", fit);
    vv?.addEventListener("resize", fit);
    return () => {
      window.removeEventListener("resize", fit);
      vv?.removeEventListener("resize", fit);
    };
  }, [draft]);

  useEffect(
    () => () => {
      if (frameRef.current) window.cancelAnimationFrame(frameRef.current);
    },
    []
  );

  const tracesRef = useRef<TurnTraces | undefined>(undefined);
  const traces = useMemo(() => {
    const next = buildTurnTraces(messages, tracesRef.current);
    tracesRef.current = next;
    return next;
  }, [messages]);
  const { hidden: hiddenIds, byResponse: tracesByResponse, live: liveGroup } = traces;

  const last = messages[messages.length - 1];
  const alreadyWriting =
    last?.type === "ai-response" &&
    last.id === streamingId &&
    last.content.length > 0;
  const thinkingNow = (isLoading || liveGroup !== null) && !alreadyWriting;

  const { jumpId, showJump, scrollToBottom, onComposerFocus } = useChatScroll({
    scrollRef,
    composerRef,
    messages,
    isLoading,
    streamingId,
    currentChatId,
  });

  const checkMention = (el: HTMLTextAreaElement) => {
    const found = wikilinkQuery(el.value, el.selectionStart ?? el.value.length);
    setMention(found);
  };

  const pickMention = (n: NoteLike) => {
    const el = textareaRef.current;
    if (!el || !mention) return;
    const cursor = el.selectionStart ?? draft.length;
    const link = `[[${n.path.replace(/\.md$/, "")}]]`;
    const before = draft.slice(0, mention.start);
    const updated = before + link + draft.slice(cursor);
    setDraft(updated);
    setMention(null);
    void attachNote(n.path);

    const end = before.length + link.length;
    window.setTimeout(() => {
      el.focus({ preventScroll: true });
      el.setSelectionRange(end, end);
    }, 0);
  };

  const onBlockedTap = async (
    id: string,
    reason: string,
    insisted: boolean
  ) => {
    const name = PROVIDERS.find((p) => p.id === id)?.name ?? id;
    if (!insisted) {
      new Notice(`${name} — ${tr(reason)}`);
      return;
    }
    const proceed = await new ConfirmModal(plugin.app, {
      title: tr("{name} is not set up", { name }),
      body: `${tr(reason)}

${tr("Open Settings › Providers to add it, then run the connection test.")}`,
      confirmLabel: tr("Open settings"),
    }).openAndWait();
    if (proceed) {
      closeSheet();
      openPluginSettings(plugin);
    }
  };

  const attachPdf = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = asText(reader.result);
      if (!dataUrl.startsWith("data:")) return;
      addAttachment({ type: "pdf", name: file.name, dataUrl });
    };
    reader.onerror = () => new Notice(tr("Could not read that file."));
    reader.readAsDataURL(file);
  };

  const attachLink = async () => {
    const typed = await new PromptModal(plugin.app, {
      title: tr("Attach link"),
      label: tr("Address"),
      placeholder: "https://…",
      submitLabel: tr("Fetch"),
    }).openAndWait();
    const url = normalizeUrl(typed ?? "");
    if (!url) {
      if (typed) new Notice(tr("That doesn't look like an address."));
      return;
    }
    const notice = new Notice(tr("Fetching {url}…", { url }), 0);
    try {

      const res = await requestUrl({ url });
      const text = htmlToText(res.text ?? "");
      if (!text) {
        new Notice(tr("Nothing readable at that address."));
        return;
      }
      addAttachment(linkNote(url, htmlTitle(res.text ?? ""), text));
    } catch {
      new Notice(tr("Could not reach that address."));
    } finally {
      notice.hide();
    }
  };

  const attachArtifact = async (a: ArtifactLike) => {
    try {
      if (isImageExt(a.extension) && modelSeesImages) {
        const bin = await plugin.app.vault.adapter.readBinary(a.path);
        const mime = a.extension.toLowerCase() === "png" ? "image/png" : "image/jpeg";
        addAttachment({
          type: "image",
          dataUrl: `data:${mime};base64,${arrayBufferToBase64(bin)}`,
          mimeType: mime,
          name: `${a.basename}.${a.extension}`,
        });
        return;
      }
      addAttachment({
        type: "note",
        path: a.path,
        content: `File generated by plugin: ${a.path}`,
      });
    } catch {
      new Notice(tr("Could not read that file."));
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const clipboard = e.clipboardData;
    if (!clipboard) return;

    const pastedText = clipboard.getData("text");

    const images = Array.from(clipboard.files ?? []).filter((f) =>
      f.type.startsWith("image/")
    );
    if (images.length > 0) {
      e.preventDefault();
      if (!modelSeesImages) {
        new Notice(tr("This model can't read images."));
        return;
      }
      void attachImages(images);
      return;
    }

    if (pasteIsBig(pastedText)) {
      e.preventDefault();
      addAttachment(pastedNote(pastedText));
    }
  };

  const attachNote = async (path: string) => {
    const note = await readNote(plugin.app, path);
    if (!note) {
      new Notice(tr("Note not found: {path}", { path }));
      return;
    }
    addAttachment({ type: "note", path: note.path, content: note.content });
  };

  const attachImages = (
    files: Iterable<File> | ArrayLike<File> | null | undefined
  ) =>
    attachImageFiles(files, addAttachment, () => {
      new Notice(tr("Could not read that image."));
    });

  const submit = async () => {
    const text = draft.trim();
    if (!text) return;

    scrollToBottom();

    if (otherReplying) {

      new Notice(tr("Another chat is still answering — try again in a moment."));
      return;
    }
    if (isLoading) {
      commit();
      pushQueued(text);
      writeDraft(draftKey, "");
      return;
    }
    commit();

    const sentKey = draftKey;

    writeDraft(sentKey, "");
    const sent = await session.send(text);

    if (!sent && !(useChatStore.getState().drafts[sentKey] ?? "").trim()) {
      writeDraft(sentKey, text);
    }
  };

  const openSheet = (which: "model" | "effort" | "plus") => {
    const field = textareaRef.current;
    focusBeforeSheet.current =
      field != null && field.ownerDocument.activeElement === field;
    textareaRef.current?.blur();

    if (which === "model") {
      setPickProvider(cfg.provider);
      setModelView("root");

      setModelQuery("");
      setModelTab("");
    }
    if (which === "plus") {
      setPlusView("root");
      setNoteQuery("");
    }
    setSheet(which);
  };
  const closeSheet = () => {
    setSheet(null);

    if (focusBeforeSheet.current) {
      focusBeforeSheet.current = false;
      window.setTimeout(
        () => textareaRef.current?.focus({ preventScroll: true }),
        0
      );
    }
  };

  const noteHits = useMemo(() => {
    if (sheet !== "plus" || plusView !== "notes") return [];
    return rankNotes(vaultNotes(plugin.app), noteQuery);
  }, [sheet, plusView, noteQuery, plugin.app]);

  const mentionHits = useMemo(
    () => (mention ? rankNotes(vaultNotes(plugin.app), mention.query, 6) : []),
    [mention, plugin.app]
  );

  const caps = getModelCapabilities(cfg.provider, cfg.model);
  const modelSeesImages =
    caps.vision ||
    getModelCard(cfg.provider, cfg.model).category === "chat-vision";
  const modelReadsPdf = caps.pdf === true;

  const artifacts = useMemo(() => {
    if (sheet !== "plus" || plusView !== "artifacts") return [];
    return rankArtifacts(vaultArtifacts(plugin.app));
  }, [sheet, plusView, plugin.app]);

  const favorites = (
    plugin.settings.favoriteModels?.[pickProvider] ?? []
  ).slice(0, 5);

  const providerActive = session.modelOptions(pickProvider);
  const providerCatalog = plugin.settings.discoveredModels?.[pickProvider] ?? [];
  const allModels = mergeModelOptions(providerActive, providerCatalog);
  const rest = allModels.filter((m) => !favorites.includes(m));

  const voice = useVoice({
    apiKey: () => {
      const cred = getTranscriptionCredential(plugin.settings);
      return cred?.apiKey ?? "";
    },
    provider: () => getTranscriptionCredential(plugin.settings)?.provider,
    model: () => plugin.settings.voiceModel,
    language: () => plugin.settings.voiceLanguage,
    onTranscript: setLiveText,

    onFinal: (text) => {
      setLiveText("");
      if (!text) return;
      setDraft((d) => (d.trim() ? `${d.trim()} ${text}` : text));
    },
    onNotice: (m) => {
      new Notice(m);
    },
    onCancel: () => setLiveText(""),
  });

  const [arming, setArming] = useState(false);
  const startVoice = async () => {
    if (arming || voice.state !== "idle") return;
    setLiveText("");
    setArming(true);
    useChatStore.getState().setVoiceActive(true);
    screen();
    const ok = await voice.start();
    if (!ok) {
      setArming(false);
      useChatStore.getState().setVoiceActive(false);
      warn();
    } else {
      screen();
    }
  };
  useEffect(() => {
    if (voice.state === "idle") {
      setArming(false);
      useChatStore.getState().setVoiceActive(false);
    }
  }, [voice.state]);
  useEffect(() => () => useChatStore.getState().setVoiceActive(false), []);

  useEffect(() => {
    setModelQuery("");
    setModelTab("");
  }, [modelView]);

  const triedCatalogs = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (sheet !== "model") return;
    if (plugin.settings.discoveredModels?.[pickProvider]) return;
    if (!providerCredential(plugin.settings, pickProvider)) return;
    if (triedCatalogs.current.has(pickProvider)) return;
    triedCatalogs.current.add(pickProvider);

    void plugin.models.scanModels(pickProvider).catch(() => {});
  }, [sheet, pickProvider, plugin]);

  const toggleFavorite = async (model: string) => {
    const existing = plugin.settings.favoriteModels?.[pickProvider] ?? [];
    const isFavorite = existing.includes(model);
    if (!isFavorite && existing.length >= FAVORITE_LIMIT) {
      new Notice(
        tr("{n} favorites per provider is the limit — unstar one first.", {
          n: FAVORITE_LIMIT,
        })
      );
      return;
    }
    plugin.settings.favoriteModels = {
      ...(plugin.settings.favoriteModels ?? {}),
      [pickProvider]: isFavorite
        ? existing.filter((x) => x !== model)
        : [...existing, model],
    };
    await plugin.saveSettings();
  };

  const chooseModel = (model: string) => {
    session.selectModel(pickProvider, model);
    closeSheet();
  };

  const empty = messages.length === 0 && !loadingChat;
  const effort = cfg.effort as EffortLevel;

  return (
    <div className="corvus-chat">
      <header className="corvus-topbar">
        <button
          type="button"
          className="corvus-icon-btn"
          aria-label={tr("Back to dashboard")}
          onClick={onBackHome}
        >
          <Icon name="arrow-left" />
        </button>
        <div className="corvus-topbar-title">
          <span className="corvus-topbar-name">
            {currentChatId
              ? currentChatTitle || tr("Untitled")
              : tr(moduleFabLabel(cfg.mode))}
          </span>
          <span className="corvus-topbar-meta">
            <button
              type="button"
              className={`corvus-mode-tag is-${cfg.mode} is-switcher`}
              aria-label={tr("Chat mode")}
              onClick={(e) =>
                openActions(
                  e,
                  CHAT_MODES.map((m) => ({
                    label: tr(MODULES[m].label),
                    icon: MODULES[m].icon,
                    checked: cfg.mode === m,
                    run: () => session.setMode(m),
                  }))
                )
              }
            >
              <Icon name={MODULES[cfg.mode].icon} size={11} />
              <span>{tr(MODULES[cfg.mode].short)}</span>
              <Icon name="chevron-down" size={11} />
            </button>
            {cfg.model && <span className="corvus-topbar-model"> · {cfg.model}</span>}
          </span>
        </div>
        <button
          type="button"
          className="corvus-icon-btn"
          aria-label={tr("New chat")}
          disabled={empty && !currentChatId}
          onClick={() => session.newChat()}
        >
          <Icon name="square-pen" />
        </button>
      </header>

      <div className="corvus-messages" ref={scrollRef}>
        {loadingChat && <p className="corvus-empty-line">{tr("Loading…")}</p>}
        {empty ? (
          <StarterScreen plugin={plugin} session={session} />
        ) : (
          messages
            .filter((m) => !hiddenIds.has(m.id))
            .map((m) => (
            <MessageRow
              key={m.id}
              msg={m}
              plugin={plugin}
              streaming={m.id === streamingId}
              glow={m.id === jumpId}
              trace={tracesByResponse.get(m.id)}
            />
          ))
        )}

        {}
        {thinkingNow && (
          <ThinkingTrace
            group={liveGroup}
            live={isLoading}
            stopped={!isLoading}
            app={plugin.app}
          />
        )}
      </div>

      {}
      <section className="corvus-composer" ref={composerRef}>
          {}
          {showJump && (
            <button
              type="button"
              className={jumpId ? "corvus-jump is-done" : "corvus-jump"}
              onClick={scrollToBottom}
            >
              <Icon name="arrow-down" size={15} />
              {jumpId ? tr("Answer ready") : tr("Jump to latest")}
            </button>
          )}
          {}
          {mention && mentionHits.length > 0 && (
            <div className="corvus-mention">
              {mentionHits.map((n) => (
                <button
                  key={n.path}
                  type="button"
                  className="corvus-mention-row"

                  onMouseDown={(e) => {
                    e.preventDefault();
                    pickMention(n);
                  }}
                >
                  <Icon name="file-text" size={15} />
                  <span className="corvus-mention-name">{n.basename}</span>
                  <span className="corvus-mention-path">{n.path}</span>
                </button>
              ))}
            </div>
          )}
          {}
          {}
          {(attachments.length > 0 || queued.length > 0) && (
            <div className="corvus-pills-row">
              {queued.map((q, i) => (
                <span className="corvus-pill-chip is-queued" key={`q${i}`}>
                  <Icon name="clock" size={14} />
                  <span className="corvus-pill-chip-label">{q}</span>
                  <button
                    type="button"
                    className="corvus-pill-chip-x"
                    aria-label={tr("Cancel queued message")}
                    onClick={() => {
                      removeQueued(i);
                      setDraft((d) => (d.trim() ? d : q));
                    }}
                  >
                    <Icon name="x" size={13} />
                  </button>
                </span>
              ))}
              {attachments.map((a, i) => {
                const thumb = attachmentThumb(a);
                return (
                  <span className="corvus-pill-chip" key={`a${i}`}>
                    {thumb.kind === "image" ? (
                      <img
                        className="corvus-pill-chip-thumb"
                        src={thumb.url}
                        alt=""
                      />
                    ) : (
                      <span className="corvus-pill-chip-emoji" aria-hidden="true">
                        <Icon name={thumb.name} size={14} />
                      </span>
                    )}
                    <span className="corvus-pill-chip-label">
                      {attachmentLabel(a)}
                    </span>
                    <button
                      type="button"
                      className="corvus-pill-chip-x"
                      aria-label={tr("Remove attachment")}
                      onClick={() => removeAttachment(i)}
                    >
                      <Icon name="x" size={13} />
                    </button>
                  </span>
                );
              })}
            </div>
          )}

          <AskUserCard />
          <div
            className="corvus-swap"
            data-mode={voice.state !== "idle" || arming ? "voice" : "text"}
          >
            <div className="corvus-swap-row">
            <div className="corvus-input">
              <textarea
                ref={textareaRef}
                rows={1}
                value={draft}
                placeholder={tr(modulePlaceholder(cfg.mode))}
                onFocus={onComposerFocus}
                onChange={(e) => {
                  setDraft(e.currentTarget.value);
                  checkMention(e.currentTarget);
                }}
                onSelect={(e) => checkMention(e.currentTarget)}
                onPaste={onPaste}
                onBlur={() => setMention(null)}
                onKeyDown={(e) => {

                  if (e.key === "Escape" && mention) {
                    e.preventDefault();
                    setMention(null);
                    return;
                  }
                  if (e.key !== "Enter") return;

                  if (mention && mentionHits.length > 0) {
                    e.preventDefault();
                    pickMention(mentionHits[0]);
                    return;
                  }
                  if (e.ctrlKey || e.metaKey) {
                    e.preventDefault();
                    void submit();
                    return;
                  }

                  if (e.nativeEvent.isComposing) return;

                  if (!Platform.isMobile && !e.shiftKey) {
                    e.preventDefault();
                    void submit();
                  }
                }}
              />

              {}
              <div className="corvus-input-bar">
                <button
                  type="button"
                  className="corvus-round-btn"
                  aria-label={tr("Add to chat")}
                  onClick={() => openSheet("plus")}
                >
                  <Icon name="plus" size={16} />
                </button>
                {}
                <input
                  ref={imageRef}
                  type="file"
                  accept="image/*"
                  multiple
                  hidden
                  onChange={(e) => {
                    void attachImages(e.currentTarget.files);
                    e.currentTarget.value = "";
                  }}
                />
                <input
                  ref={pdfRef}
                  type="file"
                  accept="application/pdf"
                  hidden
                  onChange={(e) => {
                    const f = e.currentTarget.files?.[0];
                    if (f) attachPdf(f);
                    e.currentTarget.value = "";
                  }}
                />

                <div className="corvus-pills">
                  <Pill
                    label={prettyModelName(cfg.model) || tr("no model")}
                    logo={
                      PROVIDERS.find((p) => p.id === cfg.provider)?.icon
                    }
                    onClick={() => openSheet("model")}
                  />
                </div>

                {plugin.settings.voiceEnabled && (
                  <button
                    type="button"
                    className="corvus-round-btn"
                    aria-label={tr("Voice mode")}
                    onClick={() => void startVoice()}
                  >
                    <Icon name="mic" size={16} />
                  </button>
                )}

                {isLoading ? (
                  <>
                    {}
                    {draft.trim() && (
                      <button
                        type="button"
                        className="corvus-round-btn"
                        aria-label={
                          cfg.mode === "agent"
                            ? tr("Queue message")
                            : tr("Send when this finishes")
                        }
                        onPointerDown={(e) => e.preventDefault()}
                        onClick={() => void submit()}
                      >
                        <Icon name="arrow-up" size={16} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="corvus-send is-stop"
                      aria-label={tr("Stop")}
                      onPointerDown={(e) => e.preventDefault()}
                      onClick={() => session.stop()}
                    >
                      <Icon name="square" size={14} />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="corvus-send"
                    aria-label={tr("Send")}
                    disabled={!draft.trim()}

                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => void submit()}
                  >
                    <Icon name="arrow-up" size={16} />
                  </button>
                )}
              </div>
            </div>
            </div>

            <div className="corvus-swap-row">
              <div className="corvus-voice-side">
                {(liveText || (arming && voice.state === "idle")) && (
                  <p className="corvus-voice-live">
                    {liveText || tr("Starting microphone…")}
                  </p>
                )}
                <VoiceDock voice={voice} />
              </div>
            </div>
          </div>
      </section>

      <ModelSheet
        plugin={plugin}
        session={session}
        open={sheet === "model"}
        onClose={closeSheet}
        modelView={modelView}
        onModelView={setModelView}
        pickProvider={pickProvider}
        onPickProvider={setPickProvider}
        modelQuery={modelQuery}
        onModelQuery={setModelQuery}
        modelTab={modelTab}
        onModelTab={setModelTab}
        providerActive={providerActive}
        providerCatalog={providerCatalog}
        allModels={allModels}
        favorites={favorites}
        rest={rest}
        effort={effort}
        onBlockedTap={onBlockedTap}
        onToggleFavorite={toggleFavorite}
        onChooseModel={chooseModel}
      />

      <PlusSheet
        plugin={plugin}
        open={sheet === "plus"}
        onClose={closeSheet}
        plusView={plusView}
        onPlusView={setPlusView}
        noteQuery={noteQuery}
        onNoteQuery={setNoteQuery}
        noteHits={noteHits}
        artifacts={artifacts}
        attachments={attachments}
        modelSeesImages={modelSeesImages}
        modelReadsPdf={modelReadsPdf}
        imageRef={imageRef}
        pdfRef={pdfRef}
        onAttachNote={attachNote}
        onAttachArtifact={attachArtifact}
        onAttachLink={attachLink}
        onUseSkill={onUseSkill}
      />

      <EffortSheet
        plugin={plugin}
        session={session}
        open={sheet === "effort"}
        onClose={closeSheet}
      />
    </div>
  );
}
