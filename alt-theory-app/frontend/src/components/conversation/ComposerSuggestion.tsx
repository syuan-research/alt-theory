import { t } from "@/i18n";

/** Quiet single-suggestion strip beside the composer: Tab or click fills editable draft. */
export function ComposerSuggestion({
  suggestion,
  refreshing,
  onAccept,
  onRefresh,
  onDismiss,
}: {
  suggestion: string | null;
  refreshing: boolean;
  onAccept: (text: string) => void;
  onRefresh: () => void;
  onDismiss: () => void;
}) {
  if (!suggestion && !refreshing) return null;

  return (
    <div className="composer-suggestion" role="region" aria-label={t("Composer suggestion")}>
      {suggestion ? (
        <button
          type="button"
          className="composer-suggestion-fill"
          onClick={() => onAccept(suggestion)}
          data-tip={t("Click or press Tab to fill into the input")}
        >
          <i className="ph ph-sparkle" aria-hidden="true" />
          <span className="composer-suggestion-text">{suggestion}</span>
          <kbd className="composer-suggestion-kbd">Tab</kbd>
        </button>
      ) : (
        <span className="composer-suggestion-loading">
          <i className="ph ph-spinner-gap spin" aria-hidden="true" />
          <span>{t("Finding another suggestion…")}</span>
        </span>
      )}
      <div className="composer-suggestion-actions">
        <button
          type="button"
          className="composer-suggestion-btn"
          disabled={refreshing}
          onClick={onRefresh}
          aria-label={t("Another suggestion")}
          data-tip={t("Another suggestion")}
        >
          <i className={`ph ph-arrows-clockwise${refreshing ? " spin" : ""}`} aria-hidden="true" />
          <span>{t("Another")}</span>
        </button>
        <button
          type="button"
          className="composer-suggestion-btn icon-only"
          onClick={onDismiss}
          aria-label={t("Dismiss suggestion")}
          data-tip={t("Dismiss suggestion")}
        >
          <i className="ph ph-x" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
