import { useEffect, useRef, useState } from "react";
import type { AskAnswer } from "../../agent/types";
import { cancelAsk, submitAskAnswers } from "../../core/askBridge";
import { useChatStore } from "../../store/chat";
import { Icon } from "../Icon";
import { tr } from "../../i18n/tr";

export function AskUserCard() {
  const pendingAsks = useChatStore((s) => s.pendingAsks);
  const currentChatId = useChatStore((s) => s.currentChatId);
  const backgrounds = useChatStore((s) => s.backgrounds);

  const pendingAsk =
    Object.values(pendingAsks).find(
      (ask) =>
        (ask.chatId !== null &&
          ask.chatId === currentChatId &&
          !backgrounds[ask.chatId]) ||
        (ask.chatId === null && currentChatId === null)
    ) ?? null;

  const visible = pendingAsk !== null;

  const askId = pendingAsk?.id ?? null;
  const count = pendingAsk?.questions.length ?? 0;

  const [step, setStep] = useState(0);
  const [selected, setSelected] = useState<string[][]>([]);
  const [custom, setCustom] = useState<string[]>([]);
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!askId) return;
    setStep(0);
    setSelected(Array.from({ length: count }, () => []));
    setCustom(Array.from({ length: count }, () => ""));
    cardRef.current?.scrollIntoView({ block: "nearest" });
  }, [askId, count]);

  if (!visible || !pendingAsk) return null;

  const q = pendingAsk.questions[step] ?? pendingAsk.questions[0];
  const multi = q.multiSelect === true;
  const picked = selected[step] ?? [];
  const text = custom[step] ?? "";
  const isLast = step >= count - 1;

  const finishWith = (nextSelected: string[][], nextCustom: string[]) => {
    const answers: AskAnswer[] = pendingAsk.questions.map((item, idx) => ({
      question: item.question,
      selected: nextSelected[idx] ?? [],
      customText: (nextCustom[idx] ?? "").trim(),
    }));
    submitAskAnswers(pendingAsk.id, answers);
  };

  const pickOption = (opt: string) => {
    const next = selected.map((list, idx) => {
      if (idx !== step) return list;
      if (multi) {
        return list.includes(opt) ? list.filter((x) => x !== opt) : [...list, opt];
      }
      return [opt];
    });
    setSelected(next);
    if (!multi && !text.trim()) {
      if (isLast) finishWith(next, custom);
      else setStep((s) => s + 1);
    }
  };

  const setTextAt = (value: string) => {
    setCustom((prev) => prev.map((v, idx) => (idx === step ? value : v)));
  };

  const canAdvance = picked.length > 0 || text.trim().length > 0;

  const advance = () => {
    if (!canAdvance) return;
    if (isLast) finishWith(selected, custom);
    else setStep((s) => s + 1);
  };

  return (
    <div ref={cardRef} className="corvus-ask" role="region" aria-label={q.question}>
      <div className="corvus-ask-top">
        <div className="corvus-ask-q">{q.question}</div>
        <div className="corvus-ask-meta">
          {count > 1 && (
            <span className="corvus-ask-step">{`${step + 1}/${count}`}</span>
          )}
          <button
            type="button"
            className="corvus-ask-close"
            aria-label={tr("Skip")}
            onClick={() => cancelAsk(pendingAsk.id, "user")}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      </div>

      {q.options && q.options.length > 0 && (
        <div className="corvus-ask-options">
          {q.options.map((opt) => {
            const active = picked.includes(opt);
            return (
              <button
                key={opt}
                type="button"
                className={active ? "corvus-ask-opt is-selected" : "corvus-ask-opt"}
                aria-pressed={active}
                onClick={() => pickOption(opt)}
              >
                {opt}
              </button>
            );
          })}
        </div>
      )}

      <div className="corvus-ask-row">
        <input
          type="text"
          className="corvus-ask-input"
          value={text}
          placeholder={q.options?.length ? tr("Other…") : tr("Type your answer…")}
          onChange={(e) => setTextAt(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && canAdvance) {
              e.preventDefault();
              advance();
            }
          }}
        />
        <button
          type="button"
          className="corvus-ask-send"
          aria-label={isLast ? tr("Send answer") : tr("Next")}
          disabled={!canAdvance}
          onClick={advance}
        >
          <Icon name={isLast ? "arrow-up" : "arrow-right"} size={15} />
        </button>
      </div>
    </div>
  );
}
