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
  const { status, open, close } = versions;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [page, setPage] = useState<"current" | "latest" | "timeline">("current");
  useEffect(() => {
    if (open) {
      setPage(status?.newer && !status.showReleaseNotes ? "latest" : "current");
      dialogRef.current?.showModal();
    } else dialogRef.current?.close();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const theme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
    syncTitlebarTheme(theme, "modal");
    return () => syncTitlebarTheme(theme);
  }, [open]);
  const latest = page === "latest";
  const releaseUrl = versions.error ? RELEASES_URL : latest ? status?.htmlUrl : null;
  const version = latest && status?.latestVersion ? status.latestVersion : status?.currentVersion || __ALT_THEORY_VERSION__;
  const local = localizedContent({ en, "zh-Hans": hans, "zh-Hant-HK": hant });
  const notes = page === "timeline" ? localizedContent({ en: timelineEn, "zh-Hans": timelineHans })
    : releaseNotes(latest ? status?.releaseNotes ?? "" : local, version);
  return <dialog ref={dialogRef} className="ui-dialog versions-dialog" aria-labelledby="versions-title"
    onCancel={(event) => { event.preventDefault(); close(); }}
    onClick={(event) => { if (event.target === dialogRef.current) {
      const rect = dialogRef.current.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
    } }}>
    <header><h2 id="versions-title">Alt Theory {version}</h2>
      <Button variant="ghost" onClick={close} aria-label={t("Close")}><i className="ph ph-x" /></Button></header>
    <nav>
      {status?.newer ? <button className={latest ? "on" : ""} onClick={() => setPage("latest")}>{t("New version")}</button> : null}
      <button className={page === "current" ? "on" : ""} onClick={() => setPage("current")}>{t("What's new")}</button>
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
      <Button variant="secondary" disabled={versions.checking} onClick={() => void versions.check()}>{t("Check for updates")}</Button>
      {releaseUrl ? <Button variant="primary" onClick={() => void openExternal(releaseUrl)}>{versions.error ? t("Open release page") : t("Open download page")}</Button> : null}
      <Button variant={releaseUrl ? "secondary" : "primary"} onClick={close}>{t("Close")}</Button>
    </footer>
  </dialog>;
}
