import { useEffect, useRef, useState } from "react";
import { useShell } from "@/context/ShellContext";
import { localizedContent, t } from "@/i18n";
import { openExternal, syncTitlebarTheme } from "@/lib/native";
import { releaseNotes } from "@/lib/versions";
import { renderMarkdown } from "@/lib/markdown";
import { Button } from "@/components/ui/Button";
import en from "../../../../../CHANGELOG.md?raw";
import hans from "../../../../../CHANGELOG.zh-Hans.md?raw";
import hant from "../../../../../CHANGELOG.zh-Hant-HK.md?raw";
import timelineEn from "../../../../../docs/en/major-updates.md?raw";
import timelineHans from "../../../../../docs/zh-Hans/major-updates.md?raw";

const RELEASES_URL = "https://github.com/syuan-research/alt-theory/releases";

export function VersionsEntry() {
  const { versions } = useShell();
  return <button className="icon-btn versions-entry"
    data-tip={versions.status?.newer ? `${t("Versions")} · ${t("Update available")}` : t("Versions")} aria-label={t("Versions")}
    onClick={() => versions.setOpen(true)}>
    <i className="ph ph-info" aria-hidden="true" />
    {versions.status?.newer ? <span className="version-update" aria-label={t("Update available")}>
      <i className="ph ph-arrow-up" aria-hidden="true" />
    </span> : null}
  </button>;
}

export function VersionsDialog() {
  const { versions } = useShell();
  const { status, open, autoReason, close, snoozeUpdate, skipUpdateVersion, openDownloadPage } = versions;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const wasOpenRef = useRef(false);
  const [page, setPage] = useState<"current" | "latest" | "timeline">("current");
  useEffect(() => {
    const dialog = dialogRef.current;
    if (open) {
      if (!wasOpenRef.current) {
        setPage(
          autoReason === "updated"
            ? "current"
            : status?.newer && !status.showReleaseNotes
              ? "latest"
              : "current",
        );
      }
      if (dialog && !dialog.open) dialog.showModal();
    } else if (dialog?.open) {
      dialog.close();
    }
    wasOpenRef.current = open;
    // Initial tab is chosen only when opening; live status updates while open
    // must not hijack the user's tab or call showModal() twice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const theme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    syncTitlebarTheme(theme, "modal");
    return () => syncTitlebarTheme(theme);
  }, [open]);
  const currentVersion = status?.currentVersion || __ALT_THEORY_VERSION__;
  const latest = page === "latest" && Boolean(status?.newer && status.latestVersion);
  const justUpdated = autoReason === "updated" || Boolean(status?.showReleaseNotes);
  const releaseUrl = versions.error ? RELEASES_URL : latest ? status?.htmlUrl : null;
  const version = latest && status?.latestVersion ? status.latestVersion : currentVersion;
  const local = localizedContent({ en, "zh-Hans": hans, "zh-Hant-HK": hant });
  const notes = page === "timeline" ? localizedContent({ en: timelineEn, "zh-Hans": timelineHans })
    : releaseNotes(latest ? status?.releaseNotes ?? "" : local, version);
  const titleText = latest
    ? t("New version available: Alt Theory {version}", { version })
    : page === "current" && justUpdated
      ? t("Updated to Alt Theory {version}", { version: currentVersion })
      : `Alt Theory ${currentVersion}`;
  return <dialog ref={dialogRef} className="ui-dialog versions-dialog" aria-labelledby="versions-title"
    onCancel={(event) => { event.preventDefault(); close(); }}
    onClick={(event) => { if (event.target === dialogRef.current) {
      const rect = dialogRef.current.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
    } }}>
    <header>
      <div className="versions-head-copy">
        <div className="versions-title-row">
          <h2 id="versions-title">{titleText}</h2>
          {!latest ? (
            <span className={`versions-badge${page === "current" && justUpdated ? " installed" : ""}`}>
              {page === "current" && justUpdated ? t("Installed") : t("Current version")}
            </span>
          ) : null}
        </div>
        {latest ? (
          <p className="versions-sub">
            {t("Current {current} → New {latest}", { current: currentVersion, latest: version })}
          </p>
        ) : null}
      </div>
      <Button variant="ghost" onClick={close} aria-label={t("Close")}><i className="ph ph-x" /></Button>
    </header>
    <nav>
      {status?.newer && status.latestVersion ? (
        <button className={latest ? "on" : ""} onClick={() => setPage("latest")}>
          {t("New version {version}", { version: status.latestVersion })}
        </button>
      ) : null}
      <button className={page === "current" ? "on" : ""} onClick={() => setPage("current")}>{t("What's new in this version")}</button>
      <button className={page === "timeline" ? "on" : ""} onClick={() => setPage("timeline")}>{t("Major update history")}</button>
    </nav>
    {notes ? <div className="markdown-body version-notes" dangerouslySetInnerHTML={{ __html: renderMarkdown(notes) }}
      onClick={(event) => {
        const link = (event.target as HTMLElement).closest("a");
        if (link) { event.preventDefault(); if (/^https?:\/\//i.test(link.href)) void openExternal(link.href); }
      }} /> : <p>{t("Release notes are available on the release page.")}</p>}
    {versions.error ? <p>{versions.error === "github-response"
      ? t("GitHub responded, but version information was unavailable.")
      : t("GitHub did not respond. Please try again later.")}</p>
      : versions.checked && !status?.newer ? <p>{t("No newer version.")}</p> : null}
    <footer>
      {latest ? (
        <>
          <button type="button" className="versions-skip-btn" onClick={skipUpdateVersion}>
            {t("Skip this version")}
          </button>
          <Button variant="secondary" onClick={autoReason === "available" ? snoozeUpdate : close}>
            {autoReason === "available" ? t("Remind me later") : t("Close")}
          </Button>
          {releaseUrl ? (
            <Button variant="primary" onClick={() => openDownloadPage(releaseUrl)}>
              {t("Open download page")}
            </Button>
          ) : null}
        </>
      ) : (
        <>
          <Button variant="secondary" disabled={versions.checking} onClick={() => void versions.check()}>{t("Check for updates")}</Button>
          {versions.error ? (
            <Button variant="primary" onClick={() => void openExternal(RELEASES_URL)}>{t("Open release page")}</Button>
          ) : null}
          <Button variant={versions.error ? "secondary" : "primary"} onClick={close}>{t("Close")}</Button>
        </>
      )}
    </footer>
  </dialog>;
}
