import { CtxPicker } from "@/components/conversation/CtxPicker";
import { t } from "@/i18n";
import { useGuidancePreferences } from "@/lib/guidancePreferences";

function SwitchRow({
  label,
  hint,
  checked,
  muted = false,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  muted?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={`mi guidance-row${muted ? " muted" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className="guidance-row-copy">
        <span className="guidance-row-label">{label}</span>
        {hint ? <span className="guidance-row-hint">{hint}</span> : null}
      </span>
      <span className={`guidance-switch${checked ? " on" : ""}`} aria-hidden="true">
        <span className="guidance-switch-knob" />
      </span>
    </button>
  );
}

/** Shared settings popover for composer suggestions and proactive questions & suggestions. */
export function GuidancePicker({
  sessionId,
  open,
  onToggle,
  canGenerateSuggestion = false,
  onGenerateSuggestion,
}: {
  sessionId: string | null;
  open: boolean;
  onToggle: () => void;
  canGenerateSuggestion?: boolean;
  onGenerateSuggestion?: () => void;
}) {
  const {
    suggestionsEnabled,
    suggestionPrefs,
    proactiveGuidance,
    proactiveGuidanceDefaultForNew,
    setSuggestionsEnabled,
    setSuggestionPreference,
    setProactiveGuidance,
    setProactiveGuidanceDefaultForNew,
  } = useGuidancePreferences(sessionId);

  const label = proactiveGuidance
    ? t("Guidance · Active")
    : suggestionsEnabled
      ? t("Guidance")
      : t("Guidance · Off");

  return (
    <CtxPicker
      className="guidance-picker"
      icon="ph-sparkle"
      label={label}
      open={open}
      onToggle={onToggle}
    >
      <div className="guidance-menu">
        <div className="guidance-section">
          <div className="guidance-section-head">{t("Composer suggestions")}</div>
          <SwitchRow
            label={t("Show next-step suggestion")}
            hint={t("Global · Tab or click to fill draft")}
            checked={suggestionsEnabled}
            onChange={setSuggestionsEnabled}
          />
          <div className={`guidance-sublist${suggestionsEnabled ? "" : " dimmed"}`}>
            <SwitchRow
              label={t("Spot gaps & issues")}
              checked={suggestionPrefs.critique}
              muted={!suggestionsEnabled}
              onChange={(next) => setSuggestionPreference("critique", next)}
            />
            <SwitchRow
              label={t("Explore further")}
              checked={suggestionPrefs.explore}
              muted={!suggestionsEnabled}
              onChange={(next) => setSuggestionPreference("explore", next)}
            />
            <SwitchRow
              label={t("Suggest features")}
              checked={suggestionPrefs.features}
              muted={!suggestionsEnabled}
              onChange={(next) => setSuggestionPreference("features", next)}
            />
          </div>
          {onGenerateSuggestion ? (
            <button
              type="button"
              className="mi guidance-action"
              disabled={!canGenerateSuggestion}
              onClick={onGenerateSuggestion}
            >
              <i className="ph ph-sparkle" aria-hidden="true" />
              <span>{t("Generate next-step suggestion")}</span>
            </button>
          ) : null}
        </div>

        <div className="sep" />

        <div className="guidance-section">
          <div className="guidance-section-head">{t("Proactive questions & suggestions")}</div>
          <SwitchRow
            label={t("Current conversation")}
            hint={t("Saved for this chat")}
            checked={proactiveGuidance}
            onChange={setProactiveGuidance}
          />
          <SwitchRow
            label={t("Default for new chats")}
            hint={t("Applies to newly created chats only")}
            checked={proactiveGuidanceDefaultForNew}
            onChange={setProactiveGuidanceDefaultForNew}
          />
        </div>
      </div>
    </CtxPicker>
  );
}
