import { useEffect, useRef, useState } from "react";
import type { ApprovalRequestPayload } from "@/api/types";
import { explainApprovalCommand } from "@/api/config";
import { currentLang, t } from "@/i18n";
import { modelReferenceLabel, useApprovalReviewer } from "@/lib/approvalReviewer";

interface ApprovalDockProps {
  request: ApprovalRequestPayload;
  sessionId?: string | null;
  onRespond: (
    approvalId: string,
    response: { accept?: boolean; choice?: string | null; text?: string | null }
  ) => void;
}

const DETAIL_PREF_KEY = "alt-theory:approval-details-expanded";

function readDetailPref(): boolean {
  try {
    return window.localStorage.getItem(DETAIL_PREF_KEY) === "1";
  } catch {
    return false;
  }
}

function writeDetailPref(expanded: boolean): void {
  try {
    window.localStorage.setItem(DETAIL_PREF_KEY, expanded ? "1" : "0");
  } catch {}
}

// Security-extension approval options (core/security-extension.ts), plus
// the options of a message to another conversation (session-service.ts).
const ALLOW_SESSION = "Allow for this conversation";
const DENY_LABELS = new Set(["Deny", "Block", "No", "Cancel"]);

function approvalOption(option: string): string {
  if (option === "Allow once") return t("Allow once");
  if (option === ALLOW_SESSION) return t("Allow in this conversation, also after restart");
  if (option === "Allow 5 messages each way") return t("Allow 5 messages each way");
  if (option === "Always allow between these conversations") return t("Always allow between these conversations");
  if (option === "Deny") return t("Deny");
  return option;
}

const TITLE_KINDS: Array<[prefix: string, label: () => string, isCommand?: boolean]> = [
  ["Run command: ", () => t("Run command"), true],
  ["Read outside your workspace: ", () => t("Read outside your project and global folders")],
  ["Edit file: ", () => t("Edit file")],
  ["Write file: ", () => t("Write file")],
  ["Move to Trash: ", () => t("Move to Trash")],
  ["Message another conversation: ", () => t("Message another conversation")],
];
const UNAVAILABLE = "Smart approval unavailable: ";
const NEEDS = "Needs approval: ";

/** Why an action is asked about (core/security-extension.ts), translated by its kind. */
const REASON_KINDS: Array<[prefix: string, label: () => string, destructive?: boolean]> = [
  ["Push to: ", () => t("Push to")],
  ["Upload to: ", () => t("Upload to")],
  ["Publish to: ", () => t("Publish to")],
  ["Install with: ", () => t("Install with")],
  ["Write outside your folders: ", () => t("Write outside your folders")],
  ["Read outside your folders: ", () => t("Read outside your folders")],
  ["Database file: ", () => t("Database file")],
  ["Credential location: ", () => t("Credential location")],
  ["Discards git work: ", () => t("Discards git work"), true],
  ["Changes git's own files: ", () => t("Changes git's own files"), true],
];

function reasonInfo(reason: string): { text: string; destructive: boolean } {
  for (const [prefix, label, destructive] of REASON_KINDS) {
    if (reason.startsWith(prefix)) {
      return { text: `${label()}: ${reason.slice(prefix.length)}`, destructive: Boolean(destructive) };
    }
  }
  return {
    text: reason === "Too complex to check" ? t("Too complex to check") : reason,
    destructive: reason === "Too complex to check",
  };
}

function commandLooksDestructive(command: string | null): boolean {
  if (!command) return false;
  return /\b(?:rm|rmdir|unlink|del|erase|rd|remove-item|ri)\b/i.test(command) ||
    /\bgit\s+(?:reset\s+--hard|clean\b|checkout\s+--|restore\b)/i.test(command);
}

/**
 * The security extension's title read as its parts: a note (smart approval
 * could not answer), what kind of action, and the command or path itself —
 * which gets the room, since it is what the user has to judge.
 */
export function approvalParts(title: string): {
  note: string | null;
  reasons: string[];
  label: string;
  value: string | null;
  isCommand: boolean;
  destructive: boolean;
} {
  let note: string | null = null;
  let rest = title;
  const firstLine = () => {
    const newline = rest.indexOf("\n");
    const line = rest.slice(0, newline < 0 ? undefined : newline);
    rest = newline < 0 ? "" : rest.slice(newline + 1);
    return line;
  };
  if (rest.startsWith(UNAVAILABLE)) {
    const reason = firstLine().slice(UNAVAILABLE.length);
    note = t("Smart approval could not answer ({reason}), so this one is up to you.", { reason });
  }
  const reasons: string[] = [];
  let destructive = false;
  while (rest.startsWith(NEEDS)) {
    const info = reasonInfo(firstLine().slice(NEEDS.length));
    reasons.push(info.text);
    if (info.destructive) destructive = true;
  }
  for (const [prefix, label, isCommand] of TITLE_KINDS) {
    if (rest.startsWith(prefix)) {
      const value = rest.slice(prefix.length);
      if (isCommand && commandLooksDestructive(value)) destructive = true;
      return { note, reasons, label: label(), value, isCommand: Boolean(isCommand), destructive };
    }
  }
  return { note, reasons, label: rest, value: null, isCommand: false, destructive };
}

/**
 * Low-key approval dock above the composer (M7 §3, v2.4 two-layer Variant A).
 * Keeps <= 3 action slots, remembers detail fold preference for long commands,
 * auto-expands destructive commands silently, and offers on-demand plain-language
 * explanation via the helper model plus deny-with-note steering.
 */
export function ApprovalDock({ request, sessionId, onRespond }: ApprovalDockProps) {
  const [text, setText] = useState("");
  const [denyNoteOpen, setDenyNoteOpen] = useState(false);
  const [denyNote, setDenyNote] = useState("");
  const [prefExpanded, setPrefExpanded] = useState(readDetailPref);
  const [localExpanded, setLocalExpanded] = useState<boolean | null>(null);
  const [explainState, setExplainState] = useState<{ status: "idle" | "loading" | "done" | "error"; text: string; model?: string }>({
    status: "idle",
    text: "",
  });
  const helperInfo = useApprovalReviewer();
  const activeApprovalIdRef = useRef(request.approvalId);
  activeApprovalIdRef.current = request.approvalId;

  useEffect(() => {
    setText("");
    setDenyNoteOpen(false);
    setDenyNote("");
    setLocalExpanded(null);
    setExplainState({ status: "idle", text: "" });
  }, [request.approvalId]);

  const deny = (note?: string) => {
    const trimmed = note?.trim();
    if (request.kind === "select") {
      onRespond(request.approvalId, { choice: "Deny", ...(trimmed ? { text: trimmed } : {}) });
    } else {
      onRespond(request.approvalId, { accept: false, choice: null, text: trimmed || null });
    }
  };

  const choose = (option: string) => onRespond(request.approvalId, { choice: option });

  const parts = approvalParts(request.title);
  const lineCount = parts.value ? parts.value.split(/\r?\n/).length : 0;
  const collapsible = Boolean(parts.value && parts.isCommand && (lineCount > 2 || parts.value.length > 140));
  const detailExpanded = Boolean(
    parts.value && (
      !collapsible ||
      (parts.destructive ? (localExpanded ?? true) : (localExpanded ?? prefExpanded))
    ),
  );
  const canExplain = Boolean(parts.isCommand && parts.value && sessionId);

  const activeHelperRef = helperInfo?.helperModel?.model ?? helperInfo?.reviewer?.model ?? null;
  const explainingLabel = activeHelperRef
    ? t("Explaining with {model}…", { model: modelReferenceLabel(activeHelperRef) })
    : t("Explaining with helper model…");

  const handleToggleDetail = () => {
    const next = !detailExpanded;
    setLocalExpanded(next);
    if (!parts.destructive) {
      setPrefExpanded(next);
      writeDetailPref(next);
    }
  };

  const handleExplain = () => {
    if (!sessionId || !parts.value) return;
    if (explainState.status === "done") {
      setExplainState({ status: "idle", text: "" });
      return;
    }
    if (explainState.status === "loading") return;
    const requestedId = request.approvalId;
    setExplainState({ status: "loading", text: "" });
    void explainApprovalCommand(sessionId, parts.value, {
      reason: parts.reasons.join("; ") || undefined,
      lang: currentLang(),
    })
      .then((res) => {
        if (activeApprovalIdRef.current !== requestedId) return;
        setExplainState({ status: "done", text: res.explanation, model: res.model });
      })
      .catch((err) => {
        if (activeApprovalIdRef.current !== requestedId) return;
        setExplainState({ status: "error", text: err instanceof Error ? err.message : String(err) });
      });
  };

  const selectOptions = request.options ?? [];
  const allowOptions = selectOptions.filter((opt) => !DENY_LABELS.has(opt));
  const denyOption = selectOptions.find((opt) => DENY_LABELS.has(opt));

  const hasSummaryRow = parts.reasons.length > 0 || collapsible || canExplain || Boolean(parts.value && !detailExpanded);
  const hasInfoBox = hasSummaryRow || explainState.status !== "idle" || Boolean(detailExpanded && parts.value);

  return (
    <div className="approval-dock">
      <div className="dock-head">
        <i className="ph ph-shield-check" aria-hidden="true" />
        <span className="dock-kind">{parts.label}</span>
      </div>
      {parts.note ? <div className="dock-note">{parts.note}</div> : null}

      {hasInfoBox ? (
        <div className="dock-info-box">
          {hasSummaryRow ? (
          <div className="dock-summary-row">
            <div className="dock-summary-text">
              {parts.reasons.length > 0 ? (
                parts.reasons.map((reason) => (
                  <div className={`dock-reason${parts.destructive ? " is-danger" : ""}`} key={reason}>
                    {reason}
                  </div>
                ))
              ) : parts.isCommand ? (
                <div className="dock-reason">{t("Command requires approval")}</div>
              ) : null}
              {!detailExpanded && parts.value ? (
                <div className="dock-summary-preview">{parts.value.split(/\r?\n/)[0]}</div>
              ) : null}
            </div>
            {(canExplain || collapsible) ? (
              <div className="dock-info-tools">
                {canExplain ? (
                  <button
                    type="button"
                    className={`dock-ghost-btn${explainState.status === "done" || explainState.status === "loading" ? " on" : ""}`}
                    disabled={explainState.status === "loading"}
                    onClick={handleExplain}
                  >
                    {explainState.status === "loading"
                      ? t("Explaining…")
                      : explainState.status === "done"
                        ? t("Hide explanation")
                        : t("Explain")}
                  </button>
                ) : null}
                {collapsible ? (
                  <button
                    type="button"
                    className="dock-ghost-btn"
                    aria-expanded={detailExpanded}
                    onClick={handleToggleDetail}
                  >
                    {detailExpanded ? t("Hide details") : t("Details")}
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {explainState.status === "loading" ? (
          <div className="dock-explain loading">{explainingLabel}</div>
        ) : explainState.status === "done" ? (
          <div className="dock-explain">{explainState.text}</div>
        ) : explainState.status === "error" ? (
          <div className="dock-explain error">{explainState.text}</div>
        ) : null}

          {detailExpanded && parts.value ? (
            <pre className={`dock-value${parts.reasons.length > 0 || collapsible || canExplain ? " bordered" : ""}`}>
              {parts.value}
            </pre>
          ) : null}
        </div>
      ) : null}

      {request.message ? <div className="l2">{request.message}</div> : null}

      <div className="dock-actions">
        {denyNoteOpen ? (
          <form
            className="dock-deny-form"
            onSubmit={(event) => {
              event.preventDefault();
              deny(denyNote);
            }}
          >
            <input
              autoFocus
              className="dock-input"
              value={denyNote}
              placeholder={t("Tell Alt why or what to do instead…")}
              onChange={(event) => setDenyNote(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  setDenyNoteOpen(false);
                }
              }}
            />
            <button type="submit" className="deny">
              {t("Deny with note")}
            </button>
            <button type="button" onClick={() => setDenyNoteOpen(false)}>
              {t("Cancel")}
            </button>
          </form>
        ) : request.kind === "select" ? (
          <>
            {allowOptions.map((option) => (
              <button key={option} type="button" onClick={() => choose(option)}>
                {approvalOption(option)}
              </button>
            ))}
            {denyOption ? (
              <span className="dock-split-deny">
                <button type="button" className="deny" onClick={() => choose(denyOption)}>
                  {approvalOption(denyOption)}
                </button>
                <button
                  type="button"
                  className="dock-split-note"
                  data-tip={t("Deny and tell Alt what to do instead")}
                  onClick={() => setDenyNoteOpen(true)}
                >
                  {t("Note")}
                </button>
              </span>
            ) : null}
          </>
        ) : null}

        {!denyNoteOpen && request.kind === "confirm" ? (
          <>
            <button
              type="button"
              className="primary"
              onClick={() => onRespond(request.approvalId, { accept: true })}
            >
              {t("Allow")}
            </button>
            <button type="button" className="deny" onClick={() => deny()}>
              {t("Block")}
            </button>
          </>
        ) : null}

        {request.kind === "input" ? (
          <>
            <input
              autoFocus
              className="dock-input"
              value={text}
              placeholder={request.placeholder ?? ""}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") onRespond(request.approvalId, { text });
              }}
            />
            <button
              type="button"
              className="primary"
              onClick={() => onRespond(request.approvalId, { text })}
            >
              {t("Submit")}
            </button>
            <button type="button" className="deny" onClick={() => deny()}>
              {t("Cancel")}
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}
