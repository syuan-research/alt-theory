import { useEffect, useState } from "react";
import { createPrompt } from "@/api/config";
import { useApp } from "@/context/AppProvider";
import { useMainView } from "@/context/MainView";
import { useShell } from "@/context/ShellContext";
import { currentLang, t } from "@/i18n";
import {
  buildRefinePromptText,
  prefillIndependentChat,
  subscribePromptQuickSave,
  type PromptQuickSaveRequest,
} from "@/lib/promptQuickSave";

function suggestName(raw: string): string {
  const cleaned = raw
    .replace(/^#+\s*/gm, "")
    .replace(/^[请帮我]+/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  return cleaned.slice(0, 14).replace(/[.,;:!?，。；：！？]+$/, "");
}

/**
 * Bookmark-style compact quick-edit popover for saving a reusable prompt.
 * Once saved, the prompt is a plain `.md` file edited in the standard right pane.
 */
export function PromptQuickSavePopover() {
  const app = useApp();
  const main = useMainView();
  const conv = main.conversation;
  const shell = useShell();

  const [req, setReq] = useState<PromptQuickSaveRequest | null>(null);
  const [name, setName] = useState("");
  const [body, setBody] = useState("");
  const [pin, setPin] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    return subscribePromptQuickSave((next) => {
      setReq(next);
      setName((next.name ?? suggestName(next.body)).replace(/\.(md|txt)$/i, ""));
      setBody(next.body);
      setPin(next.pinByDefault !== false);
      setError("");
    });
  }, []);

  if (!req) return null;

  const close = () => {
    if (!saving) setReq(null);
  };

  const handleSave = async (andRefine: boolean) => {
    setSaving(true);
    setError("");
    try {
      const res = await createPrompt({
        name: name.trim() || t("Untitled prompt"),
        content: body,
        pinToSteer: pin,
      });
      await app.refreshDiscovery();
      if (pin) await app.refreshSteerSettings();
      const prompt = res.prompt;
      setReq(null);

      if (andRefine) {
        const isZh = currentLang().startsWith("zh");
        const prefill = buildRefinePromptText(prompt.name, prompt.path, isZh);
        if (req.fromChat && conv.sessionId) {
          shell.openApp();
          // Scenario 1: BTW following the original conversation, prefilled & NOT auto-sent.
          conv.fork("side", { text: prefill, autoSend: false });
        } else {
          // Scenario 2: Fresh Independent draft (outside Projects), guarded against clobbering existing work.
          prefillIndependentChat(
            {
              openApp: shell.openApp,
              startNewSession: main.startNewSession,
              requestConfirm: app.requestConfirm,
            },
            prefill,
          );
        }
      } else {
        // Offer standard right-pane editor only when creating an empty prompt from chat.
        if (!body.trim() && shell.surface === "app") {
          shell.openTarget({ kind: "file", sessionId: null, root: "local", path: prompt.path }, "edit");
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="prompt-quick-backdrop"
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}
      onKeyDown={(e) => { if (e.key === "Escape") close(); }}
    >
      <div className="prompt-quick-card" role="dialog" aria-label={t("Save as prompt")}>
        <div className="prompt-quick-head">
          <span>{t("Save as prompt (quick edit)")}</span>
          <button type="button" className="flat" onClick={close} aria-label={t("Close")}>
            <i className="ph ph-x" aria-hidden="true" />
          </button>
        </div>
        <input
          type="text"
          className="prompt-quick-input"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t("Short name (also its /command name)")}
          autoFocus
        />
        <textarea
          className="prompt-quick-textarea"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder={t("Prompt text…")}
          rows={5}
        />
        <div className="prompt-quick-note">
          {t("Saved as a local .md file under ~/.alt-theory/data/prompts/. Edit anytime in the standard right-pane editor.")}
        </div>
        {error ? <div className="prompt-quick-error">{error}</div> : null}
        <div className="prompt-quick-foot">
          <label className="prompt-quick-pin">
            <input type="checkbox" checked={pin} onChange={(e) => setPin(e.target.checked)} />
            <span>{t("Pin to Steer")}</span>
          </label>
          <div className="prompt-quick-actions">
            <button type="button" className="flat" disabled={saving} onClick={() => void handleSave(true)}>
              {t("Ask Alt to refine…")}
            </button>
            <button type="button" className="prompt-quick-save" disabled={saving} onClick={() => void handleSave(false)}>
              {saving ? t("Saving…") : t("Save")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
