import { useEffect, useRef, useState } from "react";
import type { QuestionAnswer, QuestionRequestPayload } from "@/api/types";
import { useConversationContext } from "@/context/ConversationContext";
import { t } from "@/i18n";
import "./QuestionCard.css";

function QuestionCard({ request }: { request: QuestionRequestPayload }) {
  const conv = useConversationContext();
  const [answers, setAnswers] = useState<Record<string, { selected: string[]; other: string }>>({});
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const unlockTimer = useRef<number | null>(null);

  useEffect(() => () => {
    if (unlockTimer.current !== null) window.clearTimeout(unlockTimer.current);
  }, []);

  const answerFor = (id: string) => answers[id] ?? { selected: [], other: "" };
  const toggleOption = (questionId: string, label: string, multiple: boolean) => {
    setAnswers((previous) => {
      const current = previous[questionId] ?? { selected: [], other: "" };
      const selected = current.selected.includes(label)
        ? current.selected.filter((entry) => entry !== label)
        : multiple
          ? [...current.selected, label]
          : [label];
      return { ...previous, [questionId]: { ...current, selected } };
    });
  };
  const setOther = (questionId: string, other: string) => {
    setAnswers((previous) => ({
      ...previous,
      [questionId]: { ...(previous[questionId] ?? { selected: [], other: "" }), other },
    }));
  };

  const hasContent = request.questions.some((question) => {
    const entry = answerFor(question.id);
    return entry.selected.length > 0 || entry.other.trim().length > 0;
  }) || note.trim().length > 0;

  const sendResponse = (response: Parameters<typeof conv.respondQuestion>[1]) => {
    if (sending) return;
    setSending(true);
    if (!conv.respondQuestion(request.questionId, response)) {
      setSending(false);
      return;
    }
    // The card is normally removed by question_resolved; if a refusal notice
    // arrives instead, let the user retry rather than staying locked.
    unlockTimer.current = window.setTimeout(() => setSending(false), 4000);
  };

  const submit = () => {
    if (!hasContent || sending) return;
    const list: QuestionAnswer[] = request.questions.flatMap((question) => {
      const entry = answerFor(question.id);
      const other = entry.other.trim();
      if (!entry.selected.length && !other) return [];
      return [{
        id: question.id,
        selected: entry.selected,
        ...(other ? { other } : {}),
      }];
    });
    const trimmedNote = note.trim();
    sendResponse({
      answers: list,
      ...(trimmedNote ? { note: trimmedNote } : {}),
    });
  };

  const skip = () => {
    if (sending) return;
    sendResponse({ skipped: true });
  };

  return (
    <section className="question-card" aria-label={t("Questions from the agent")} data-find-skip="">
      <header className="question-card-head">
        <span className="question-card-mark"><i className="ph ph-question" aria-hidden="true" /></span>
        <div>
          <div className="question-card-title">{request.title ?? t("A few questions from the agent")}</div>
          {request.context ? <p className="question-card-context">{request.context}</p> : null}
        </div>
      </header>
      <div className="question-card-body">
        {request.questions.map((question, index) => {
          const current = answerFor(question.id);
          const multiple = question.multiple === true;
          return (
            <div className="question-item" key={question.id}>
              <div className="question-item-head">
                <span className="question-index">{index + 1}</span>
                <div className="question-copy">
                  <div className="question-text">{question.question}</div>
                  {question.why ? <p className="question-why">{question.why}</p> : null}
                  {question.options.length > 0 ? (
                    <div className="question-mode">
                      {t(multiple ? "Select all that apply" : "Choose one")}
                    </div>
                  ) : null}
                </div>
              </div>
              {question.options.length > 0 ? (
                <div
                  className="question-options"
                  role={multiple ? "group" : "radiogroup"}
                  aria-label={question.question}
                >
                  {question.options.map((option) => {
                    const checked = current.selected.includes(option.label);
                    return (
                      <button
                        key={option.label}
                        type="button"
                        className={`question-option${checked ? " selected" : ""}`}
                        role={multiple ? "checkbox" : "radio"}
                        aria-checked={checked}
                        disabled={sending}
                        onClick={() => toggleOption(question.id, option.label, multiple)}
                      >
                        <span className="question-option-tick" aria-hidden="true">
                          <i className={checked
                            ? multiple ? "ph ph-check-square" : "ph ph-radio-button"
                            : multiple ? "ph ph-square" : "ph ph-circle"} />
                        </span>
                        <span className="question-option-copy">
                          <span className="question-option-label">{option.label}</span>
                          {option.description ? (
                            <span className="question-option-description">{option.description}</span>
                          ) : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : null}
              <textarea
                className="question-own"
                rows={2}
                disabled={sending}
                aria-label={t("Your own answer")}
                placeholder={t("Your own answer")}
                value={current.other}
                onChange={(event) => setOther(question.id, event.target.value)}
              />
            </div>
          );
        })}
        <textarea
          className="question-note"
          rows={2}
          disabled={sending}
          aria-label={t("Add anything else (optional)")}
          placeholder={t("Add anything else (optional)")}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
      <footer className="question-card-foot">
        <span className="question-hint">{t("You can also reply directly in the chat below.")}</span>
        <div className="question-actions">
          <button type="button" className="question-skip" disabled={sending} onClick={skip}>
            {t("Skip")}
          </button>
          <button
            type="button"
            className="question-submit"
            disabled={!hasContent || sending}
            onClick={submit}
          >
            {sending ? t("Sending…") : t("Submit answers")}
          </button>
        </div>
      </footer>
    </section>
  );
}

/** Pending ask_questions cards for the followed conversation. */
export function QuestionCards() {
  const conv = useConversationContext();
  if (!conv.sessionId || conv.questions.length === 0) return null;
  return (
    <>
      {conv.questions.map((request) => (
        <QuestionCard key={request.questionId} request={request} />
      ))}
    </>
  );
}
