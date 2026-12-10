import { useEffect, useRef, useState } from "react";
import { cancelAsk, submitAskAnswers } from "../../core/askBridge";
import { useChatStore } from "../../store/chat";
import { Icon } from "../Icon";
import { tr } from "../../i18n/tr";

export function AskUserCard() {
  const pendingAsk = useChatStore((s) => s.pendingAsk);
  const currentChatId = useChatStore((s) => s.currentChatId);
  const background = useChatStore((s) => s.background);

  const visible =
    pendingAsk !== null &&
    ((pendingAsk.chatId !== null &&
      pendingAsk.chatId === currentChatId &&
      background?.chatId !== pendingAsk.chatId) ||
      (pendingAsk.chatId === null && background === null));

  const askId = pendingAsk?.id ?? null;
  const count = pendingAsk?.questions.length ?? 0;

  const [selected, setSelected] = useState<string[][]>([]);
  const [custom, setCustom] = useState<string[]>([]);
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!askId) return;
    setSelected(Array.from({ length: count }, () => []));
    setCustom(Array.from({ length: count }, () => ""));
    cardRef.current?.scrollIntoView({ block: "nearest" });
  }, [askId, count]);

  if (!visible || !pendingAsk) return null;

  const toggleOption = (qIdx: number, opt: string, multi: boolean) => {
    setSelected((prev) =>
      prev.map((list, idx) => {
        if (idx !== qIdx) return list;
        if (multi) {
          return list.includes(opt) ? list.filter((x) => x !== opt) : [...list, opt];
        }
        return list.includes(opt) ? [] : [opt];
      })
    );
  };

  const setCustomAt = (qIdx: number, value: string) => {
    setCustom((prev) => prev.map((v, idx) => (idx === qIdx ? value : v)));
  };

  const canSubmit = pendingAsk.questions.some(
    (_q, idx) => (selected[idx]?.length ?? 0) > 0 || (custom[idx] ?? "").trim().length > 0
  );

  const submit = () => {
    if (!canSubmit) return;
    submitAskAnswers(
      pendingAsk.id,
      pendingAsk.questions.map((q, idx) => ({
        question: q.question,
        selected: selected[idx] ?? [],
        customText: (custom[idx] ?? "").trim(),
      }))
    );
  };

  return (
    <div ref={cardRef} className="corvus-ask-card" role="region" aria-label={tr("Corvus has a question")}>
      <div className="corvus-ask-head">
        <Icon name="help-circle" size={16} />
        <span>{tr("Corvus has a question")}</span>
      </div>

      <div className="corvus-ask-list">
        {pendingAsk.questions.map((q, idx) => {
          const picked = selected[idx] ?? [];
          const multi = q.multiSelect === true;
          return (
            <div key={idx} className="corvus-ask-item">
              <div className="corvus-ask-q">{q.question}</div>
              {q.options && q.options.length > 0 && (
                <div className="corvus-ask-options">
                  {q.options.map((opt) => {
                    const active = picked.includes(opt);
                    return (
                      <button
                        key={opt}
                        type="button"
                        className={active ? "corvus-ask-option is-selected" : "corvus-ask-option"}
                        aria-pressed={active}
                        onClick={() => toggleOption(idx, opt, multi)}
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
              )}
              <input
                type="text"
                className="corvus-ask-input"
                value={custom[idx] ?? ""}
                placeholder={tr("Or type your own answer…")}
                onChange={(e) => setCustomAt(idx, e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && canSubmit) {
                    e.preventDefault();
                    submit();
                  }
                }}
              />
            </div>
          );
        })}
      </div>

      <div className="corvus-ask-actions">
        <button
          type="button"
          className="corvus-ask-skip"
          onClick={() => cancelAsk(pendingAsk.id, "user")}
        >
          {tr("Skip")}
        </button>
        <button
          type="button"
          className="corvus-ask-submit"
          disabled={!canSubmit}
          onClick={submit}
        >
          {tr("Send answer")}
        </button>
      </div>
    </div>
  );
}
