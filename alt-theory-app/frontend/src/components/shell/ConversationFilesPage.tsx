import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  conversationFileUrl,
  deleteKeptFiles,
  fetchConversationFiles,
  type ConversationFile,
  type ConversationFilesGroup,
} from "@/api/conversation-files";
import { fetchProcessRecords, saveProcessRecordConfig } from "@/api/config";
import type { ProcessRecordEntry, RecordIndexScanResult } from "@/api/types";
import { currentLang, t } from "@/i18n";
import { useApp } from "@/context/AppProvider";
import { useMainView } from "@/context/MainView";
import { useShell } from "@/context/ShellContext";
import { FolderHead, ListTools } from "@/components/inspector/FolderList";
import { FilePreview } from "@/components/inspector/FilePreview";
import { useContextMenu, type ContextMenuItem } from "@/components/shell/ContextMenu";
import { fmtTime, relativeTimeLabel } from "@/lib/format";
import { isExternalOnlyPath } from "../../../../shared/artifact-types";
import { desktopFiles, openPath, revealPath } from "@/lib/native";
import { draggableWorkspacePath, fileMenuItems } from "@/lib/fileMenu";
import { buildRecordRulesHelpPromptText, prefillIndependentChat } from "@/lib/promptQuickSave";
import { useFindTarget } from "@/lib/find";
import type { FileRef, PreviewMode } from "@/lib/fileContent";
import { fileQueryScore, parseFileQuery } from "../../../../shared/quick-find";

type RecordSort = "project" | "modified" | "name";
type RecordFilterTab = "records" | "ignored";

interface SelectedAssetFile {
  key: string;
  title: string;
  displayPath: string;
  absolutePath: string;
  sessionId?: string | null;
  fileRef?: FileRef | null;
}

/**
 * Assets Center (`surface === "files"`):
 * Left category rail is hoisted into `<LeftNav>` (`AssetsRail`).
 * Here we render pure work artifacts (`Process & plan records` + `Conversation files`)
 * at full width by default, opening the standard `FilePreview` on the right on demand.
 */
export function ConversationFilesPage() {
  const app = useApp();
  const main = useMainView();
  const shell = useShell();
  const menu = useContextMenu();

  const category = shell.assetsCategory;
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<SelectedAssetFile | null>(null);
  const [previewMode, setPreviewMode] = useState<PreviewMode>("rendered");
  const [previewRevision, setPreviewRevision] = useState(0);
  const [notice, setNotice] = useState("");

  // Conversation files state
  const [groups, setGroups] = useState<ConversationFilesGroup[] | null>(null);
  const [convError, setConvError] = useState("");
  const [byTime, setByTime] = useState(false);
  const [onlyPurged, setOnlyPurged] = useState(false);
  const [closedGroups, setClosedGroups] = useState<Set<string>>(new Set());

  // Process & plan records state
  const [recordsData, setRecordsData] = useState<RecordIndexScanResult | null>(null);
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [recordsError, setRecordsError] = useState("");
  const [recordTab, setRecordTab] = useState<RecordFilterTab>("records");
  const [recordSort, setRecordSort] = useState<RecordSort>("project");
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [showRules, setShowRules] = useState(false);
  const [keywordsDraft, setKeywordsDraft] = useState("");
  const [regexesDraft, setRegexesDraft] = useState("");
  const [rulesSaving, setRulesSaving] = useState(false);
  const [closedRecordGroups, setClosedRecordGroups] = useState<Set<string>>(new Set());

  const filterRef = useRef<HTMLDivElement>(null);
  useFindTarget(filterRef, {
    focus: () => {
      const input = filterRef.current?.querySelector("input");
      input?.focus();
      input?.select();
    },
  });

  // Clear preview when switching between Records and Conversation files.
  useEffect(() => {
    setSelected(null);
  }, [category]);

  const loadConversationFiles = useCallback(() => {
    fetchConversationFiles()
      .then((next) => {
        setGroups(next);
        setConvError("");
      })
      .catch((reason) => setConvError(reason instanceof Error ? reason.message : String(reason)));
  }, []);

  const loadRecords = useCallback((force = false) => {
    setRecordsLoading(true);
    fetchProcessRecords(force)
      .then((next) => {
        setRecordsData(next);
        setKeywordsDraft(next.config.keywords.join(", "));
        setRegexesDraft(next.config.regexes.join("\n"));
        setRecordsError("");
      })
      .catch((reason) => setRecordsError(reason instanceof Error ? reason.message : String(reason)))
      .finally(() => setRecordsLoading(false));
  }, []);

  useEffect(() => {
    loadConversationFiles();
    loadRecords(false);
  }, [loadConversationFiles, loadRecords]);

  // Publish live counts to AssetsRail in LeftNav.
  const recordsCount = recordsData?.records.length ?? null;
  const convFilesCount = useMemo(
    () => (groups ? groups.reduce((acc, g) => acc + g.files.length, 0) : null),
    [groups],
  );
  const { setAssetsCounts } = shell;
  useEffect(() => {
    setAssetsCounts({ records: recordsCount, conversationFiles: convFilesCount });
  }, [recordsCount, convFilesCount, setAssetsCounts]);

  const selectFile = useCallback((next: SelectedAssetFile) => {
    setSelected(next);
    setPreviewRevision((r) => r + 1);
  }, []);

  // ---------- Process & plan records config helpers ----------
  const updateRecordsConfig = async (patch: Partial<RecordIndexScanResult["config"]>) => {
    setRulesSaving(true);
    setNotice("");
    try {
      const updated = await saveProcessRecordConfig(patch);
      setRecordsData(updated);
      setKeywordsDraft(updated.config.keywords.join(", "));
      setRegexesDraft(updated.config.regexes.join("\n"));
    } catch (reason) {
      setNotice(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setRulesSaving(false);
    }
  };

  const saveRulesText = () => {
    const keywords = keywordsDraft
      .split(/[,，\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const regexes = regexesDraft
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    void updateRecordsConfig({ keywords, regexes });
  };

  const askAltToHelpWithRules = () => {
    const keywords = keywordsDraft
      .split(/[,，\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const regexes = regexesDraft
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    const prefill = buildRecordRulesHelpPromptText(
      keywords,
      regexes,
      currentLang().startsWith("zh"),
    );
    prefillIndependentChat(
      {
        openApp: shell.openApp,
        startNewSession: main.startNewSession,
        requestConfirm: app.requestConfirm,
      },
      prefill,
    );
  };

  const ignoredCount =
    (recordsData?.config.excludedPaths.length ?? 0) +
    (recordsData?.config.excludedDirs.length ?? 0);

  const normalizedQuery = query.trim();
  const lowered = normalizedQuery.toLowerCase();

  // ---------- Records list ----------
  const recordProjectOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const g of recordsData?.groups ?? []) {
      const id = g.projectId ?? "__other__";
      if (!seen.has(id)) seen.set(id, g.projectName);
    }
    return [...seen.entries()];
  }, [recordsData]);

  const filteredRecords = useMemo(() => {
    const all = recordsData?.records ?? [];
    return all.filter((r) => {
      const gKey = r.projectId ?? "__other__";
      if (projectFilter !== "all" && gKey !== projectFilter) return false;
      if (!lowered) return true;
      return (
        r.name.toLowerCase().includes(lowered) ||
        r.relativePath.toLowerCase().includes(lowered) ||
        r.projectName.toLowerCase().includes(lowered) ||
        r.matchedBy.toLowerCase().includes(lowered)
      );
    });
  }, [recordsData, projectFilter, lowered]);

  const groupedRecords = useMemo(() => {
    const map = new Map<string, { id: string; name: string; items: ProcessRecordEntry[] }>();
    for (const r of filteredRecords) {
      const id = r.projectId ?? "__other__";
      let g = map.get(id);
      if (!g) {
        g = { id, name: r.projectName, items: [] };
        map.set(id, g);
      }
      g.items.push(r);
    }
    return [...map.values()].sort((a, b) =>
      (b.items[0]?.updatedAt ?? "").localeCompare(a.items[0]?.updatedAt ?? ""),
    );
  }, [filteredRecords]);

  // ---------- Conversation files helpers ----------
  const titleOf = (group: ConversationFilesGroup) =>
    group.title || `${t("Untitled conversation")} · ${group.at ? fmtTime(group.at) : group.sessionId}`;
  const stateLabel = (group: ConversationFilesGroup) =>
    group.state === "purged" ? t("Permanently deleted") : group.state === "trash" ? t("In Trash") : "";
  const fullPath = (group: ConversationFilesGroup, file: ConversationFile) => `${group.folderPath}/${file.path}`;
  const shownName = (file: ConversationFile) =>
    file.section === "attachment" ? file.path.replace(/^uploads\//, "") : file.path;

  const openConvFile = (group: ConversationFilesGroup, file: ConversationFile) => {
    const abs = fullPath(group, file);
    if (file.kind === "video" || (desktopFiles() && isExternalOnlyPath(abs))) {
      void openPath(abs).then((ok) => {
        if (!ok) window.open(conversationFileUrl(group.sessionId, file.path), "_blank", "noopener");
      });
      return;
    }
    selectFile({
      key: `conv:${group.sessionId}:${file.path}`,
      title: shownName(file),
      displayPath: file.path,
      absolutePath: abs,
      sessionId: group.state === "live" ? group.sessionId : null,
      fileRef: group.state === "live" ? { root: "workspace", path: file.path } : null,
    });
  };

  const itemsForConvFile = (group: ConversationFilesGroup, file: ConversationFile): ContextMenuItem[] => {
    const path = fullPath(group, file);
    const showInTree =
      group.state === "live" && file.kind === "doc"
        ? () => {
            if (main.openCatalogSession(group.sessionId)) shell.revealWorkspacePath(path);
          }
        : undefined;
    return fileMenuItems(path, showInTree);
  };

  const deleteConvGroup = (group: ConversationFilesGroup) => {
    app.requestConfirm({
      message: t("Delete these files?"),
      details: [titleOf(group), t("This cannot be undone.")],
      confirmLabel: t("Delete"),
      cancelLabel: t("Cancel"),
      onConfirm: () => {
        void deleteKeptFiles(group.sessionId)
          .then(() => {
            setGroups((current) => current?.filter((item) => item.sessionId !== group.sessionId) ?? null);
            setSelected((cur) => (cur?.key.startsWith(`conv:${group.sessionId}:`) ? null : cur));
          })
          .catch((reason) => setConvError(reason instanceof Error ? reason.message : String(reason)));
      },
    });
  };

  const parsedConvQuery = useMemo(() => parseFileQuery(query), [query]);
  const shownConvGroups = useMemo(() => {
    if (!groups) return [];
    const byState = onlyPurged ? groups.filter((group) => group.state === "purged") : groups;
    if (!normalizedQuery) return byState;
    return byState.flatMap((group) => {
      const titleHit = fileQueryScore(parsedConvQuery, titleOf(group), group.folderPath) > 0;
      const files = titleHit
        ? group.files
        : group.files.filter((file) => fileQueryScore(parsedConvQuery, shownName(file), fullPath(group, file)) > 0);
      return files.length ? [{ ...group, files }] : [];
    });
  }, [groups, onlyPurged, normalizedQuery, parsedConvQuery]);

  const toggleConvGroup = (sessionId: string) =>
    setClosedGroups((current) => {
      const next = new Set(current);
      if (next.has(sessionId)) next.delete(sessionId);
      else next.add(sessionId);
      return next;
    });

  const toggleRecordGroup = (groupId: string) =>
    setClosedRecordGroups((current) => {
      const next = new Set(current);
      if (next.has(groupId)) next.delete(groupId);
      else next.add(groupId);
      return next;
    });

  const recordContextMenu = (record: ProcessRecordEntry): ContextMenuItem[] => [
    ...fileMenuItems(record.path),
    {
      label: t("Ignore this file"),
      separator: true,
      onSelect: () => {
        if (!recordsData) return;
        void updateRecordsConfig({
          excludedPaths: [...recordsData.config.excludedPaths, record.path],
        });
        if (selected?.absolutePath === record.path) setSelected(null);
      },
    },
    {
      label: t("Ignore its folder"),
      onSelect: () => {
        if (!recordsData) return;
        void updateRecordsConfig({
          excludedDirs: [...recordsData.config.excludedDirs, record.folderPath],
        });
        if (selected?.absolutePath === record.path) setSelected(null);
      },
    },
  ];

  const renderRecordRow = (record: ProcessRecordEntry, showProject: boolean) => {
    const isSelected = selected?.absolutePath === record.path;
    return (
      <button
        key={record.path}
        className={`asset-row${isSelected ? " active" : ""}`}
        onClick={() =>
          selectFile({
            key: `record:${record.path}`,
            title: record.name,
            displayPath: record.relativePath,
            absolutePath: record.path,
          })
        }
        {...draggableWorkspacePath(record.path)}
        {...menu.bind(() => recordContextMenu(record))}
      >
        <i className="ph ph-file-text" aria-hidden="true" />
        <div className="asset-row-main">
          <div className="asset-row-title">{record.name}</div>
          <div className="asset-row-sub">
            {showProject ? `${record.projectName} · ` : ""}
            {record.relativePath}
          </div>
        </div>
        <span className="asset-row-time">{relativeTimeLabel(record.updatedAt)}</span>
      </button>
    );
  };

  // ---------- Render list body ----------
  const renderListBody = () => {
    if (category === "records") {
      if (recordsError) return <div className="rp-empty">{recordsError}</div>;
      if (!recordsData && recordsLoading) return <div className="rp-empty">{t("Scanning working folders…")}</div>;

      if (recordTab === "ignored") {
        const excludedFiles = recordsData?.config.excludedPaths ?? [];
        const excludedDirs = recordsData?.config.excludedDirs ?? [];
        if (excludedFiles.length === 0 && excludedDirs.length === 0) {
          return <div className="rp-empty">{t("No ignored files or folders.")}</div>;
        }
        return (
          <div className="asset-list">
            {excludedFiles.length > 0 ? (
              <>
                <div className="files-section-title">{t("Ignored files")}</div>
                {excludedFiles.map((filePath) => (
                  <div className="asset-row" key={filePath}>
                    <i className="ph ph-file-dashed" aria-hidden="true" />
                    <div className="asset-row-main">
                      <div className="asset-row-title">{filePath.split(/[\\/]/).at(-1) || filePath}</div>
                      <div className="asset-row-sub">{filePath}</div>
                    </div>
                    <button
                      className="flat"
                      onClick={() =>
                        recordsData &&
                        void updateRecordsConfig({
                          excludedPaths: recordsData.config.excludedPaths.filter((p) => p !== filePath),
                        })
                      }
                    >
                      {t("Restore")}
                    </button>
                  </div>
                ))}
              </>
            ) : null}
            {excludedDirs.length > 0 ? (
              <>
                <div className="files-section-title">{t("Ignored folders")}</div>
                {excludedDirs.map((dirPath) => (
                  <div className="asset-row" key={dirPath}>
                    <i className="ph ph-folder-dashed" aria-hidden="true" />
                    <div className="asset-row-main">
                      <div className="asset-row-title">{dirPath.split(/[\\/]/).at(-1) || dirPath}</div>
                      <div className="asset-row-sub">{dirPath}</div>
                    </div>
                    <button
                      className="flat"
                      onClick={() =>
                        recordsData &&
                        void updateRecordsConfig({
                          excludedDirs: recordsData.config.excludedDirs.filter((d) => d !== dirPath),
                        })
                      }
                    >
                      {t("Restore")}
                    </button>
                  </div>
                ))}
              </>
            ) : null}
          </div>
        );
      }

      if (filteredRecords.length === 0) {
        return (
          <div className="rp-empty">
            <div>
              {normalizedQuery || projectFilter !== "all"
                ? t("No matching process or plan records.")
                : t("No plan or process records found in your working folders yet.")}
            </div>
            {!normalizedQuery && projectFilter === "all" ? (
              <button
                className="flat"
                style={{ marginTop: 8 }}
                onClick={() => shell.openSettings("folders")}
              >
                {t("Configure scan folders…")}
              </button>
            ) : null}
          </div>
        );
      }

      if (recordSort === "project") {
        return (
          <div className="asset-list">
            {groupedRecords.map((group) => {
              const isClosed = !normalizedQuery && closedRecordGroups.has(group.id);
              return (
                <div key={group.id} className="changes-group">
                  <button className="asset-group-head" onClick={() => toggleRecordGroup(group.id)}>
                    <i className={`ph ${isClosed ? "ph-caret-right" : "ph-caret-down"}`} aria-hidden="true" />
                    <span className="asset-group-name">{group.name}</span>
                    <span className="asset-badge">{group.items.length}</span>
                  </button>
                  {isClosed ? null : group.items.map((r) => renderRecordRow(r, false))}
                </div>
              );
            })}
          </div>
        );
      }

      const sorted = [...filteredRecords].sort((a, b) =>
        recordSort === "name"
          ? a.name.localeCompare(b.name)
          : b.updatedAt.localeCompare(a.updatedAt),
      );
      return <div className="asset-list">{sorted.map((r) => renderRecordRow(r, true))}</div>;
    }

    // Conversation files (all original functionality preserved)
    const convRow = (group: ConversationFilesGroup, file: ConversationFile, withConversation = false) => {
      const abs = fullPath(group, file);
      const isSelected = selected?.absolutePath === abs;
      return (
        <button
          key={`${group.sessionId}:${file.path}`}
          className={`file-item${isSelected ? " active" : ""}`}
          onClick={() => openConvFile(group, file)}
          {...draggableWorkspacePath(abs)}
          {...menu.bind(() => itemsForConvFile(group, file))}
        >
          <i
            className={`ph ${
              file.kind === "image" ? "ph-file-image" : file.kind === "video" ? "ph-file-video" : "ph-file-text"
            }`}
          />
          <span className="s-title">{shownName(file)}</span>
          {withConversation ? (
            <span className="folder-head-role">
              {titleOf(group)}
              {stateLabel(group) ? ` · ${stateLabel(group)}` : ""}
            </span>
          ) : null}
          <span className="delta">{relativeTimeLabel(file.updatedAt)}</span>
        </button>
      );
    };
    const convTile = (group: ConversationFilesGroup, file: ConversationFile) => {
      const src = conversationFileUrl(group.sessionId, file.path);
      return (
        <button
          key={`${group.sessionId}:${file.path}`}
          className="thumb"
          data-tip={shownName(file)}
          onClick={() => openConvFile(group, file)}
          {...draggableWorkspacePath(fullPath(group, file))}
          {...menu.bind(() => itemsForConvFile(group, file))}
        >
          {file.kind === "video" ? (
            <video src={src} preload="metadata" muted />
          ) : (
            <img src={src} alt="" loading="lazy" />
          )}
          <span className="s-title">{shownName(file)}</span>
        </button>
      );
    };
    const convSection = (group: ConversationFilesGroup, files: ConversationFile[]) => {
      const media = files.filter((file) => file.kind !== "doc");
      return (
        <>
          {media.length ? <div className="thumbs">{media.map((file) => convTile(group, file))}</div> : null}
          {files.filter((file) => file.kind === "doc").map((file) => convRow(group, file))}
        </>
      );
    };

    if (convError) return <div className="rp-empty">{convError}</div>;
    if (!groups) return <div className="rp-empty">{t("Loading…")}</div>;
    if (groups.length === 0) return <div className="rp-empty">{t("No conversation files yet.")}</div>;
    if (shownConvGroups.length === 0) {
      return (
        <div className="rp-empty">
          {!normalizedQuery && onlyPurged
            ? t("No files left by permanently deleted conversations.")
            : t("No matching files.")}
        </div>
      );
    }
    if (byTime) {
      return (
        <>
          {shownConvGroups
            .flatMap((group) => group.files.map((file) => ({ group, file })))
            .sort((a, b) => b.file.updatedAt.localeCompare(a.file.updatedAt))
            .map(({ group, file }) => convRow(group, file, true))}
        </>
      );
    }
    return (
      <>
        {shownConvGroups.map((group) => {
          const isClosed = !normalizedQuery && closedGroups.has(group.sessionId);
          const products = group.files.filter((file) => file.section === "product");
          const attachments = group.files.filter((file) => file.section === "attachment");
          return (
            <div key={group.sessionId} className="changes-group">
              <FolderHead
                name={titleOf(group)}
                path={group.folderPath}
                role={stateLabel(group)}
                closed={isClosed}
                onToggle={() => toggleConvGroup(group.sessionId)}
              />
              {isClosed ? null : (
                <>
                  {products.length ? (
                    <>
                      <div className="files-section-title">{t("Products")}</div>
                      {convSection(group, products)}
                    </>
                  ) : null}
                  {attachments.length ? (
                    <>
                      <div className="files-section-title">{t("Attachments")}</div>
                      {convSection(group, attachments)}
                    </>
                  ) : null}
                  {group.state === "purged" ? (
                    <div className="files-tree-toolbar">
                      <button className="flat" onClick={() => deleteConvGroup(group)}>
                        <i className="ph ph-trash" aria-hidden="true" />
                        {t("Delete these files")}
                      </button>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          );
        })}
      </>
    );
  };

  return (
    <div className="settings">
      <div className={`set-body assets-center${selected ? " has-preview" : ""}`}>
        {/* List pane (full width when no file is selected) */}
        <div className="assets-list-pane">
          <div className="assets-list-head">
            <h2>
              {category === "records" ? t("Process & plan records") : t("Conversation files")}
            </h2>
            <div className="assets-head-actions">
              {category === "records" ? (
                <>
                  <button
                    className={`flat${showRules ? " on" : ""}`}
                    onClick={() => setShowRules((v) => !v)}
                  >
                    <i className="ph ph-sliders-horizontal" /> {t("Matching rules")}
                  </button>
                  <button className="flat" onClick={() => shell.openSettings("folders")}>
                    <i className="ph ph-folders" /> {t("Scan folders…")}
                  </button>
                  <button
                    className="flat"
                    disabled={recordsLoading}
                    onClick={() => loadRecords(true)}
                  >
                    <i className="ph ph-arrows-clockwise" /> {t("Refresh")}
                  </button>
                </>
              ) : null}
            </div>
          </div>

          {/* Category-specific toolbars */}
          {category === "records" ? (
            <>
              <div className="assets-toolbar">
                <button
                  className={`flat${recordTab === "records" ? " on" : ""}`}
                  onClick={() => setRecordTab("records")}
                >
                  {t("Records")} ({recordsCount ?? 0})
                </button>
                <button
                  className={`flat${recordTab === "ignored" ? " on" : ""}`}
                  onClick={() => setRecordTab("ignored")}
                >
                  {t("Ignored")} ({ignoredCount})
                </button>
                {recordTab === "records" ? (
                  <div className="assets-toolbar-filters">
                    <select
                      className="assets-select"
                      value={projectFilter}
                      onChange={(e) => setProjectFilter(e.target.value)}
                      aria-label={t("Filter by project")}
                    >
                      <option value="all">{t("All projects")}</option>
                      {recordProjectOptions.map(([id, name]) => (
                        <option key={id} value={id}>
                          {name}
                        </option>
                      ))}
                    </select>
                    <select
                      className="assets-select"
                      value={recordSort}
                      onChange={(e) => setRecordSort(e.target.value as RecordSort)}
                      aria-label={t("Sort order")}
                    >
                      <option value="project">{t("By project")}</option>
                      <option value="modified">{t("Recently modified")}</option>
                      <option value="name">{t("Name")}</option>
                    </select>
                  </div>
                ) : null}
              </div>

              {showRules && recordsData ? (
                <div className="assets-rules-card">
                  <div className="assets-rules-row">
                    <label>{t("Filename keywords (comma-separated)")}</label>
                    <textarea
                      rows={2}
                      value={keywordsDraft}
                      onChange={(e) => setKeywordsDraft(e.target.value)}
                    />
                  </div>
                  <div className="assets-rules-row">
                    <label>{t("Regular expressions (one per line, optional)")}</label>
                    <textarea
                      rows={2}
                      value={regexesDraft}
                      onChange={(e) => setRegexesDraft(e.target.value)}
                      placeholder="^2026\\d{4}-.*-notes$"
                    />
                  </div>
                  <div className="assets-rules-actions">
                    <button className="flat on" disabled={rulesSaving} onClick={saveRulesText}>
                      {rulesSaving ? t("Saving…") : t("Save rules")}
                    </button>
                    <button className="flat" onClick={askAltToHelpWithRules}>
                      <i className="ph ph-sparkle" aria-hidden="true" /> {t("Ask Alt to help with rules")}
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          ) : null}

          {category === "conversation-files" && groups?.length ? (
            <div className="assets-toolbar">
              <button className={`flat${byTime ? "" : " on"}`} onClick={() => setByTime(false)}>
                {t("By conversation")}
              </button>
              <button className={`flat${byTime ? " on" : ""}`} onClick={() => setByTime(true)}>
                {t("By time")}
              </button>
              <button
                className={`flat${onlyPurged ? " on" : ""}`}
                onClick={() => setOnlyPurged((value) => !value)}
              >
                {t("Only permanently deleted")}
              </button>
            </div>
          ) : null}

          {/* Shared search filter */}
          <div
            className="assets-search-wrap"
            onKeyDown={(event) => {
              if (event.key !== "Escape" || event.nativeEvent.isComposing || !query.trim()) return;
              event.preventDefault();
              event.stopPropagation();
              setQuery("");
            }}
          >
            <ListTools
              filterRef={filterRef}
              query={query}
              onQuery={setQuery}
              onEscape={() => setQuery("")}
              placeholder={t("Filter files")}
              {...(category === "conversation-files" && !byTime
                ? {
                    onExpandAll: () => setClosedGroups(new Set()),
                    onCollapseAll: () =>
                      setClosedGroups(new Set(shownConvGroups.map((group) => group.sessionId))),
                  }
                : {})}
            />
          </div>

          {notice ? <div className="assets-notice">{notice}</div> : null}

          <div className="assets-list-scroll">{renderListBody()}</div>
        </div>

        {/* On-demand preview & editor pane (hidden until a file is selected) */}
        {selected ? (
          <div className="assets-preview-pane">
            <div className="assets-preview-head">
              <div className="assets-preview-titles">
                <div className="assets-preview-name">{selected.title}</div>
                <div className="assets-preview-path" title={selected.absolutePath}>
                  {selected.absolutePath}
                </div>
              </div>
              <div className="assets-preview-actions">
                <button className="flat" onClick={() => void revealPath(selected.absolutePath)}>
                  {t("Reveal")}
                </button>
                <button className="flat" onClick={() => void openPath(selected.absolutePath)}>
                  {t("Open externally")}
                </button>
                <button
                  className="icon-x"
                  aria-label={t("Close")}
                  data-tip={t("Close")}
                  onClick={() => setSelected(null)}
                >
                  <i className="ph ph-x" aria-hidden="true" />
                </button>
              </div>
            </div>
            <div className="assets-preview-body">
              <FilePreview
                revision={previewRevision}
                sessionId={selected.sessionId ?? null}
                path={selected.absolutePath}
                fileRef={selected.fileRef ?? null}
                absolutePath={selected.absolutePath}
                mode={previewMode}
                onModeChange={setPreviewMode}
                onOpenLocalFile={(linkedPath) =>
                  selectFile({
                    key: `linked:${linkedPath}`,
                    title: linkedPath.split(/[\\/]/).at(-1) || linkedPath,
                    displayPath: linkedPath,
                    absolutePath: linkedPath,
                  })
                }
                visible
              />
            </div>
          </div>
        ) : null}

        {menu.element}
      </div>
    </div>
  );
}
