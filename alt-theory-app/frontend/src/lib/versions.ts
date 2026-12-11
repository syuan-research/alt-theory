import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  acknowledgeReleaseNotes,
  checkForUpdates,
  dismissUpdatePrompt,
  getUpdateStatus,
  hasNativeBridge,
  onUpdateStatus,
  openExternal,
  snoozeUpdatePrompt,
  type AppUpdateError,
  type AppUpdateStatus,
} from "./native";

export type VersionsAutoReason = "updated" | "available" | null;

/** Kept once by the shell; every entry opens the same version window. */
export function useVersions() {
  const [status, setStatus] = useState<AppUpdateStatus | null>(null);
  const [open, setOpenState] = useState(false);
  const [autoReason, setAutoReason] = useState<VersionsAutoReason>(null);
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState<AppUpdateError | null>(null);
  const statusRef = useRef<AppUpdateStatus | null>(null);
  statusRef.current = status;
  const openRef = useRef(false);
  openRef.current = open;
  const autoReasonRef = useRef<VersionsAutoReason>(null);
  autoReasonRef.current = autoReason;
  const suppressedPromptVersionRef = useRef<string | null>(null);

  const setOpen = useCallback((nextOpen: boolean) => {
    if (nextOpen) setAutoReason(null);
    setOpenState(nextOpen);
  }, []);

  useEffect(() => {
    if (!hasNativeBridge()) return;
    let alive = true;
    const receive = (next: AppUpdateStatus | null) => {
      if (!alive) return;
      setStatus(next);
      if (openRef.current) return;
      if (next?.showReleaseNotes) {
        setAutoReason("updated");
        setOpenState(true);
      } else if (
        next?.showUpdatePrompt &&
        next.latestVersion &&
        suppressedPromptVersionRef.current !== next.latestVersion
      ) {
        setAutoReason("available");
        setOpenState(true);
      }
    };
    void getUpdateStatus().then(receive).catch(() => {});
    const stop = onUpdateStatus(receive);
    return () => { alive = false; stop(); };
  }, []);

  const close = useCallback(() => {
    const reason = autoReasonRef.current;
    const current = statusRef.current;
    if (current?.latestVersion && (reason === "available" || current.showUpdatePrompt)) {
      suppressedPromptVersionRef.current = current.latestVersion;
    }
    setOpenState(false);
    setAutoReason(null);
    if (current?.showReleaseNotes) {
      void acknowledgeReleaseNotes().then(setStatus).catch(() => {});
    }
    if (reason === "available" && current?.showUpdatePrompt) {
      void snoozeUpdatePrompt().then(setStatus).catch(() => {});
    }
  }, []);

  const snoozeUpdate = useCallback(() => {
    if (statusRef.current?.latestVersion) {
      suppressedPromptVersionRef.current = statusRef.current.latestVersion;
    }
    setOpenState(false);
    setAutoReason(null);
    if (statusRef.current?.showReleaseNotes) {
      void acknowledgeReleaseNotes().then(setStatus).catch(() => {});
    }
    void snoozeUpdatePrompt().then(setStatus).catch(() => {});
  }, []);

  const skipUpdateVersion = useCallback(() => {
    const latestVersion = statusRef.current?.latestVersion;
    if (latestVersion) {
      suppressedPromptVersionRef.current = latestVersion;
    }
    setOpenState(false);
    setAutoReason(null);
    if (statusRef.current?.showReleaseNotes) {
      void acknowledgeReleaseNotes().then(setStatus).catch(() => {});
    }
    void dismissUpdatePrompt(latestVersion).then(setStatus).catch(() => {});
  }, []);

  const openDownloadPage = useCallback((url: string) => {
    void openExternal(url);
    const latestVersion = statusRef.current?.latestVersion;
    if (latestVersion) {
      suppressedPromptVersionRef.current = latestVersion;
      void dismissUpdatePrompt(latestVersion).then(setStatus).catch(() => {});
    }
  }, []);

  const check = useCallback(async () => {
    setChecking(true);
    setChecked(false);
    setError(null);
    try {
      const result = await checkForUpdates();
      if (!result) setError("no-response");
      else if ("error" in result) setError(result.error);
      else {
        setStatus(result);
        setChecked(true);
      }
    } catch {
      setError("no-response");
    } finally {
      setChecking(false);
    }
  }, []);
  return useMemo(
    () => ({
      status,
      open,
      autoReason,
      setOpen,
      close,
      snoozeUpdate,
      skipUpdateVersion,
      openDownloadPage,
      check,
      checking,
      checked,
      error,
    }),
    [
      status,
      open,
      autoReason,
      setOpen,
      close,
      snoozeUpdate,
      skipUpdateVersion,
      openDownloadPage,
      check,
      checking,
      checked,
      error,
    ],
  );
}

/** Release pages prepend installation notes; only the named release is shown. */
export function releaseNotes(markdown: string, version: string): string {
  const sections = markdown.split(/^## /m).slice(1);
  const section = sections.find((part) => part.startsWith(`v${version} —`) || part.startsWith(`${version} —`));
  return section ? section.slice(section.indexOf("\n") + 1).trim() : "";
}
