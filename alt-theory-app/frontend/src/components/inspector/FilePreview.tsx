import { isImagePath, isHtmlPath } from "../../../../shared/artifact-types";
import { ArtifactView, PreviewOpenError } from "./ArtifactView";
import { TabularDataView } from "./TabularDataView";
import { useContextMenu } from "@/components/shell/ContextMenu";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { t } from "@/i18n";
import { MarkdownBody } from "@/components/conversation/MarkdownBody";
import type { FileOwner } from "@/api/session-files";
import { ApiError } from "@/api/http";
import {
  loadFileContent,
  saveFileContent,
  previewModes,
  isTabularDataPath,
  fileReadOnlyMessage,
  type FileContent,
  type FileRef,
  type PreviewMode,
} from "@/lib/fileContent";
import { useWordWrap } from "@/lib/readerPrefs";
import { useHotkey } from "@/lib/hotkeys";
import { textPatch, useFindBound, useFindTarget } from "@/lib/find";
import {
  acceptFileLoad,
  clearDraft,
  afterWrites,
  draftKey,
  flushDraft,
  getDraft,
  getFileBase,
  getFileView,
  hasFileConflict,
  hasOpenFileEditor,
  setFileConflict,
  refreshFile,
  shouldRefreshFile,
  useFileDraft,
  registerPagehideFlush,
  setDraft as cacheDraft,
  setFileBase,
} from "@/lib/fileDrafts";
import { useApp } from "@/context/AppProvider";
import { desktopFiles, openPath } from "@/lib/native";

/** Typing pause before an edit saves itself (owner ruling 2026-09-28). */
const AUTOSAVE_MS = 1000;

type SaveOptions = { force?: boolean; conflictCopy?: boolean };

/** Write the file's draft, in order after any earlier write for it. */
function persist(
  owner: FileOwner | null,
  ref: FileRef | null,
  key: string,
  options: SaveOptions = {},
  absolutePath?: string,
) {
  return flushDraft(key, async (text) => {
    const base = getFileBase(key);
    const saved = await saveFileContent(owner, ref, text, {
      expectedUpdatedAt: base?.updatedAt ?? undefined,
      expectedFolderPath: base?.folderPath ?? undefined,
      ...options,
    }, absolutePath);
    // A conflict copy went to a sibling; this file's disk version is unchanged.
    if (!options.conflictCopy) setFileBase(key, { ...saved, content: text });
    return saved;
  });
}

/**
 * The ONE file renderer for the right pane (card 7): Changes, Files and
 * Records all show a file through this. Modes follow the file type
 * (`previewModes`): rendered first for changed .md/.html, then diff and
 * source; the whole file for everything else, edit where the
 * write route allows (every root, owner ruling 2026-09-15). The current file
 * loads by reference through the content route; nothing is inlined by the
 * caller.
 *
 * Edit saves itself (owner ruling 2026-09-28; the user's whole model: "edits
 * save automatically; until you close the file, Ctrl+Z walks back to how it
 * opened"): a second after typing stops, and at once on blur, Ctrl+S, or
 * leaving the file. There is no save button and no leave guard. A save that
 * hits a file changed on disk since it loaded shows the conflict bar
 * (discard / save a copy / overwrite) — rare now: with no unsaved text, a
 * changed file (say Alt rewrote it) just reloads when any conversation
 * finishes a run.
 */
function TextFilePreview({
  sessionId,
  draftPrimaryDir,
  path,
  fileRef,
  absolutePath,
  diff,
  mode,
  onModeChange,
  onSaved,
  readOnly = false,
  onOpenLocalFile,
  footer,
  visible,
}: {
  sessionId: string | null;
  draftPrimaryDir?: string | null;
  /** Display path (toolbar rule and title). */
  path: string;
  /** Where the current file lives; null = no current file (outside every root). */
  fileRef: FileRef | null;
  absolutePath?: string;
  diff?: string;
  mode: PreviewMode;
  onModeChange: (mode: PreviewMode) => void;
  onSaved?: (content: FileContent) => void;
  /** Keep bundled/shipped assets inspectable without editing install resources. */
  readOnly?: boolean;
  /** Open relative local links inside the current surface's editor instead of the hidden conversation inspector. */
  onOpenLocalFile?: (absolutePath: string) => void;
  footer?: ReactNode;
  visible: boolean;
}) {
  const [controlsHost, setControlsHost] = useState<HTMLDivElement | null>(null);
  const [mediaReload, setMediaReload] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<{ text: string; failed?: boolean }>({ text: "" });

  const owner = sessionId ?? (draftPrimaryDir !== undefined ? { primaryDir: draftPrimaryDir } : null);
  const hasFile = Boolean(fileRef || (absolutePath && desktopFiles()));
  const key = owner !== null && fileRef
    ? draftKey(sessionId ?? `draft:${draftPrimaryDir}`, fileRef.root, fileRef.path) : absolutePath ?? "";

  const { file, draft, conflict } = useFileDraft(key);
  const effectiveEditable = !readOnly && (file?.editable ?? false);
  const modes = previewModes(path, {
    hasDiff: Boolean(diff),
    hasFile,
    editable: effectiveEditable,
  });
  const active: PreviewMode = modes.includes(mode) ? mode : (modes[0] ?? "source");
  const media = isImagePath(path) || isHtmlPath(path);
  const tabular = isTabularDataPath(path);
  const [wordWrap, setWordWrap] = useWordWrap(tabular);
  const readerMenu = useContextMenu();

  // Latest-value refs so stable callbacks (hotkey, timer) never go stale.
  const keyRef = useRef(key);
  keyRef.current = key;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const timer = useRef(0);
  const editOpened = useRef(false);

  const bodyRef = useRef<HTMLDivElement>(null);
  const footRef = useRef<HTMLDivElement>(null);
  // The content ends above the save row and the footer that sit over the
  // card's lower part, so nothing hides under them.
  useLayoutEffect(() => {
    const foot = footRef.current;
    const card = bodyRef.current;
    if (!foot || !card) return;
    const fit = () => card.style.setProperty("--card-foot", `${foot.offsetHeight}px`);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(foot);
    return () => observer.disconnect();
  }, []);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const scrollSeen = useRef({ textarea: 0, card: 0 });
  const editText = active === "edit" && file ? (draft ?? file.content) : null;
  const mirrored = useFindBound(bodyRef) && editText !== null;

  const canPersist = !readOnly && Boolean((owner !== null && fileRef) || (absolutePath && desktopFiles()));
  const save = useCallback(
    async (options: SaveOptions = {}): Promise<void> => {
      window.clearTimeout(timer.current);
      if (!canPersist || !getFileView(key)?.editable) return;
      const saveKey = key;
      try {
        const done = await persist(owner, fileRef, saveKey, options, absolutePath);
        if (!done || keyRef.current !== saveKey) return;
        if (options.conflictCopy) {
          // The text went to a sibling; this editor shows the original as it
          // now is on disk (callers that follow the copy navigate on onSaved).
          if (getDraft(saveKey) === null) discardRef.current();
          const name = done.result.path.split(/[\\/]/).at(-1) ?? done.result.path;
          setStatus({ text: t("Saved as {name}.", { name }) });
          onSavedRef.current?.(done.result);
          return;
        }
        const newer = getDraft(saveKey);
        setStatus({ text: newer === null ? t("Saved.") : "" });
        onSavedRef.current?.(done.result);
      } catch (e) {
        if (keyRef.current !== saveKey) return;
        if (e instanceof ApiError && e.status === 409) {
          // Changed on disk since it loaded: autosave pauses until the user
          // picks discard / copy / overwrite. The text stays in the draft.
          if (getDraft(saveKey) !== null) setFileConflict(saveKey);
          setStatus({ text: "" });
          return;
        }
        setStatus({ text: e instanceof Error ? e.message : t("Could not save file."), failed: true });
      }
    },
    [key, canPersist, absolutePath]
  );
  const saveRef = useRef(save);
  saveRef.current = save;

  useEffect(() => {
    editOpened.current = active === "edit";
    setError(null);
    setStatus({ text: "" });
    if (!hasFile || (media && active === "rendered") || isImagePath(path)) return;
    const loadKey = key;
    let cancelled = false;
    const resumeDraft = !hasOpenFileEditor(loadKey);
    const unregisterPagehide = loadKey
      ? registerPagehideFlush(loadKey, () => {
        if (getFileView(loadKey)?.editable && !hasFileConflict(loadKey) && canPersist && getDraft(loadKey) !== null) {
          void persist(owner, fileRef, loadKey, {}, absolutePath).catch(() => undefined);
        }
      })
      : undefined;
    // Wait out a write from an earlier visit, so the load never reads the
    // disk from before our own save.
    afterWrites(loadKey)
      .then(async () => {
        if (cancelled) return;
        const before = getFileBase(loadKey);
        const loaded = await loadFileContent(owner, fileRef, absolutePath);
        if (cancelled) return;
        // Text still parked here means its write failed: it comes back and
        // retries against the version it was written over (a changed file
        // then shows the conflict bar instead of being overwritten).
        const parked = getDraft(loadKey);
        acceptFileLoad(loadKey, loaded, before);
        if (resumeDraft && parked !== null && loaded.editable && !hasFileConflict(loadKey)) void saveRef.current();
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : t("The current file is not available.")));
    return () => {
      cancelled = true;
      unregisterPagehide?.();
      window.clearTimeout(timer.current);
      // Leaving the file (another file, conversation, closing the pane)
      // saves at once; a failure keeps the draft for the next visit.
      if (!readOnly && getFileView(loadKey)?.editable && !hasFileConflict(loadKey) && canPersist && getDraft(loadKey) !== null) {
        persist(owner, fileRef, loadKey, {}, absolutePath)
          .then((done) => { if (done) onSavedRef.current?.(done.result); })
          .catch((e) => {
            if (e instanceof ApiError && e.status === 409 && getDraft(loadKey) !== null) {
              setFileConflict(loadKey);
            }
          });
      }
    };
  }, [key, absolutePath, media && active === "rendered"]);

  // Any conversation may rewrite the open file (they share project
  // folders): whenever one finishes a run, with no unsaved text here, show
  // the file's new version if it changed (a changed text resets undo).
  const running = useApp()
    .sessions.filter((row) => row.runStatus === "running" || row.runStatus === "awaiting-approval")
    .map((row) => row.sessionId);
  const runningKey = running.join("|");
  const seenRunning = useRef(running);
  const wasVisible = useRef(visible);
  useEffect(() => {
    const finished = seenRunning.current.some((id) => !running.includes(id));
    seenRunning.current = running;
    const becameVisible = visible && !wasVisible.current;
    wasVisible.current = visible;
    if (!shouldRefreshFile(visible, finished, becameVisible) || !hasFile) return;
    if (media) {
      // Images and pages are not in the text draft store: reload their URL.
      setMediaReload((value) => value + 1);
      return;
    }
    let current = true;
    void refreshFile(key, () => loadFileContent(owner, fileRef, absolutePath),
      () => current && keyRef.current === key).catch(() => undefined);
    return () => { current = false; };
  }, [runningKey, visible, key, hasFile, media]);

  const doDiscard = useCallback(() => {
    window.clearTimeout(timer.current);
    setStatus({ text: "" });
    if (!canPersist) return;
    const clearKey = key;
    clearDraft(clearKey);
    void refreshFile(clearKey, () => loadFileContent(owner, fileRef, absolutePath),
      () => keyRef.current === clearKey).catch(() => undefined);
  }, [key, canPersist, absolutePath]);

  const discardRef = useRef(doDiscard);
  discardRef.current = doDiscard;

  const onChangeDraft = (value: string) => {
    if (!key) return;
    cacheDraft(key, value);
    setStatus({ text: "" });
    window.clearTimeout(timer.current);
    // During the conflict bar nothing saves until the user picks.
    if (!hasFileConflict(key)) timer.current = window.setTimeout(() => void saveRef.current(), AUTOSAVE_MS);
  };

  // Ctrl+S saves now. Registered in the conflict bar too, so it never falls
  // through to the browser's save-page default; it does nothing there.
  const hotkeySave = useCallback(() => {
    if (!hasFileConflict(keyRef.current)) void saveRef.current();
  }, []);
  useHotkey("save", visible && active === "edit" ? hotkeySave : null);

  // The raw text of a file is one view, with one name for every file
  // (owner 2026-11-25; it used to be called File for files without a
  // rendered form).
  const label = (m: PreviewMode) =>
    m === "diff" ? t("Diff") : m === "rendered" ? t("Rendered") : m === "edit" ? t("Edit") : t("Source");

  // Once opened, the editor stays mounted (hidden) while another mode shows,
  // so its undo history lasts until the file closes, as the user was told.
  if (active === "edit") editOpened.current = true;
  const showEditor = Boolean(file) && !error && editOpened.current;

  // The mirror sits before the textarea so React never remounts it (undo,
  // focus and selection live on that element).
  const editor = () =>
    file ? (
      <div className={`file-edit-wrap${mirrored ? " mirrored" : ""}`} hidden={active !== "edit"}>
        {mirrored ? <div ref={mirrorRef} className="file-edit-mirror" aria-hidden="true" /> : null}
        <textarea
          ref={textareaRef}
          className="file-edit"
          wrap={wordWrap ? "soft" : "off"}
          spellCheck={false}
          value={draft ?? file.content}
          onChange={(event) => onChangeDraft(event.target.value)}
          onBlur={() => {
            if (getDraft(key) !== null && !hasFileConflict(key)) void save();
          }}
          onScroll={(event) => {
            scrollSeen.current.textarea = event.currentTarget.scrollTop;
          }}
        />
      </div>
    ) : null;

  const body = () => {
    if (active === "diff") return <DiffLines diff={diff ?? ""} />;
    if (!hasFile) return <div className="rp-empty">{t("The current file is not available.")}</div>;
    if (active === "rendered" && media) return <ArtifactView owner={owner} file={fileRef} absolutePath={absolutePath} controlsHost={controlsHost} refresh={mediaReload} />;
    if (error) return <PreviewOpenError error={error} absolutePath={absolutePath} />;
    if (!file) return <div className="rp-empty">{t("Loading…")}</div>;
    if (active === "rendered") {
      if (tabular) return <TabularDataView text={file.content} path={path} />;
      return (
        <MarkdownBody text={file.content} sessionId={sessionId} baseFile={absolutePath ? undefined : fileRef ?? undefined}
          baseFolderPath={absolutePath ? absolutePath.replace(/\\/g, "/").replace(/\/[^/]*$/, "") || "/" : file.folderPath}
          draftPrimaryDir={draftPrimaryDir}
          onOpenLocalFile={onOpenLocalFile} />
      );
    }
    return <SourcePre content={file.content} />;
  };

  // If opening a deleted renderable file from Changes fails to load, fall back to Diff once
  // rather than snapping back on every later click of the Rendered button.
  const fellBackToDiff = useRef<string | null>(null);
  useEffect(() => {
    const marker = error ? `${key}:${error}` : null;
    if (!marker) {
      fellBackToDiff.current = null;
      return;
    }
    if (active === "rendered" && diff && fellBackToDiff.current !== marker) {
      fellBackToDiff.current = marker;
      onModeChange("diff");
    }
  }, [active, error, diff, key, onModeChange]);

  // Ctrl+F searches what is shown as text; rendered HTML (a sandboxed
  // iframe) is not searchable, so the bar closes there.
  const searchable = active === "diff" || (Boolean(file) && !(active === "rendered" && media));
  // The mirror's relayout makes typing noticeably slower from about this size.
  const slowMirror = editText !== null && editText.length > 200_000;
  const findNote = slowMirror
    ? t("Large file: typing is slower while searching")
    : active === "rendered" && tabular
      ? t("Table view searches visible rows; switch to Source to search all rows")
      : undefined;
  useFindTarget(
    bodyRef,
    searchable ? (findNote ? { note: findNote } : {}) : null
  );

  // Edit is searched through a mirror (issue 2026-09-28): a transparent copy
  // of the text under the textarea, in the same grid cell with the same
  // typography, so find's DOM ranges paint behind the textarea's own
  // glyphs. While the bar is bound here the mirror sizes the cell and the
  // card scrolls both layers; otherwise the textarea scrolls itself as
  // before, with no per-keystroke mirror cost.
  useLayoutEffect(() => {
    const mirror = mirrorRef.current;
    if (!mirror || editText === null) return;
    // The textarea's value normalizes line breaks; the mirror must match it
    // offset for offset.
    const next = editText.replace(/\r\n?/g, "\n");
    const node = mirror.firstChild;
    // One minimal replaceData: live match ranges shift instead of collapsing.
    if (node instanceof Text) node.replaceData(...textPatch(node.data, next));
    else mirror.append(next);
  }, [mirrored, editText]);

  // Hand the scroll position between the textarea and the card when the
  // mirror comes or goes (both show the same content offset).
  const handoff = useRef({ edit: false, mirrored: false });
  useLayoutEffect(() => {
    const prev = handoff.current;
    handoff.current = { edit: active === "edit", mirrored };
    if (!prev.edit || active !== "edit" || prev.mirrored === mirrored) return;
    const textarea = textareaRef.current;
    const card = bodyRef.current;
    if (!textarea || !card) return;
    if (mirrored) card.scrollTop = scrollSeen.current.textarea;
    else textarea.scrollTop = scrollSeen.current.card;
  }, [active, mirrored]);

  const readOnlyMessage = fileReadOnlyMessage(file, fileRef, Boolean(absolutePath && desktopFiles()));

  const actionsBar = () => {
    if (!file) return null;
    if (active === "edit" && conflict) {
      return (
        <div className="file-edit-actions">
          <span className="grow conflict-note">{t("This file was changed outside the editor.")}</span>
          <button className="flat" onClick={() => doDiscard()}>
            {t("Discard changes")}
          </button>
          <button className="flat" onClick={() => void save({ conflictCopy: true })}>
            {t("Save a copy")}
          </button>
          <button className="flat" onClick={() => void save({ force: true })}>
            {t("Overwrite")}
          </button>
        </div>
      );
    }
    const privateNote = file.agentHidden ? t("Private file — Alt cannot read or edit this file.") : "";
    if (active !== "edit" && !privateNote) return null;
    // Autosave's only trace: a quiet line that says it happened (or why not).
    return (
      <div className="file-edit-actions">
        {active === "edit" && status.text ? (
          <span className={status.failed ? "conflict-note danger" : "rp-note"}>{status.text}</span>
        ) : null}
        {privateNote ? <span className="rp-note">{privateNote}</span> : null}
      </div>
    );
  };

  return (
    <div className="preview">
      {/* One button per view, also when there is only one: the row keeps its
          height and its look for every file (owner 2026-11-25). */}
      <div className="change-preview-toolbar">
        {modes.map((m) => (
          <button key={m} type="button" className={`flat${active === m ? " on" : ""}`} onClick={() => onModeChange(m)}>
            {label(m)}
          </button>
        ))}
        {readOnlyMessage ? (
          <span className="change-preview-time">
            {t(readOnlyMessage)}
            {file?.readOnlyReason === "encoding" && absolutePath ? (
              <button type="button" className="flat" onClick={() => {
                void openPath(absolutePath).catch((error) => window.alert(String(error)));
              }}>{t("Open with default app")}</button>
            ) : null}
          </span>
        ) : file?.updatedAt ? (
          <span className="change-preview-time">
            {t("Updated {time}", { time: new Date(file.updatedAt).toLocaleTimeString() })}
          </span>
        ) : null}
        {active === "rendered" && media ? <div className="web-page-controls-host" ref={setControlsHost} /> : null}
        <button
          type="button"
          className="flat reader-menu-btn"
          aria-label={t("Reader options")}
          aria-haspopup="menu"
          aria-expanded={readerMenu.isOpen}
          data-tip={t("Reader options")}
          onClick={(event) =>
            readerMenu.openFor(
              event.currentTarget,
              [
                {
                  label: t("Word wrap"),
                  checked: wordWrap,
                  onSelect: () => setWordWrap(!wordWrap),
                },
              ],
              "right",
            )
          }
        >
          <i className="ph ph-dots-three" aria-hidden="true" />
        </button>
      </div>
      <div
        className={`change-preview-body expanded${!wordWrap ? " no-wrap" : ""}${active === "rendered" && tabular ? " tabular-body-host" : ""}`}
        ref={bodyRef}
        onScroll={(event) => {
          scrollSeen.current.card = event.currentTarget.scrollTop;
        }}
      >
        {active === "edit" && showEditor ? null : body()}
        {showEditor ? editor() : null}
      </div>
      {readerMenu.element}
      {/* The save row and the footer sit inside the card, over its lower part,
          so the card keeps its box when they come or go (owner 2026-11-25). */}
      <div className="preview-foot" ref={footRef}>
        {actionsBar()}
        {footer}
      </div>
    </div>
  );
}

const SOURCE_CHUNK_LINES = 100;
const SOURCE_CHUNK_THRESHOLD = 200;

const SourcePre = memo(function SourcePre({ content }: { content: string }) {
  const chunks = useMemo(() => {
    const lines = content.split("\n");
    if (lines.length <= SOURCE_CHUNK_THRESHOLD) return null;
    const out: string[] = [];
    for (let i = 0; i < lines.length; i += SOURCE_CHUNK_LINES) {
      out.push(lines.slice(i, i + SOURCE_CHUNK_LINES).join("\n"));
    }
    return out;
  }, [content]);

  if (!chunks) return <pre>{content}</pre>;
  return (
    <div className="source-chunks">
      {chunks.map((chunk, i) => (
        <pre key={i} className="source-chunk">{chunk}</pre>
      ))}
    </div>
  );
});

const DiffLines = memo(function DiffLines({ diff }: { diff: string }) {
  const lines = useMemo(() => (diff ? diff.split("\n") : []), [diff]);
  if (lines.length === 0) return <div className="rp-empty">{t("Nothing to compare against.")}</div>;
  return (
    <div>
      {lines.map((line, i) => (
        <div key={i} className={line.startsWith("+") ? "diffline add" : line.startsWith("-") ? "diffline del" : "diffline"}>
          {line}
        </div>
      ))}
    </div>
  );
});

export const FilePreview = memo(function FilePreview({
  revision,
  ...props
}: Parameters<typeof TextFilePreview>[0] & { revision: number }) {
  return <TextFilePreview key={revision} {...props} />;
});
