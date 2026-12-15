import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  conversationFileUrl,
  deleteKeptFiles,
  fetchConversationFiles,
  type ConversationFile,
  type ConversationFilesGroup,
} from "@/api/conversation-files";
import {
  fetchProcessRecords,
  saveProcessRecordConfig,
  trashPromptApi,
} from "@/api/config";
import type { ProcessRecordEntry, RecordIndexScanResult } from "@/api/types";
import { t } from "@/i18n";
import { useApp } from "@/context/AppProvider";
import { useMainView } from "@/context/MainView";
import { useShell } from "@/context/ShellContext";
import { FolderHead, ListTools } from "@/components/inspector/FolderList";
import { FilePreview } from "@/components/inspector/FilePreview";
import { useContextMenu, type ContextMenuItem } from "@/components/shell/ContextMenu";
import { fmtTime, relativeTimeLabel } from "@/lib/format";
import { desktopFiles, openPath, pickDirectory, pickFiles, revealPath } from "@/lib/native";
import { draggableWorkspacePath, fileMenuItems } from "@/lib/fileMenu";
import { openPromptQuickSave } from "@/lib/promptQuickSave";
import { useFindTarget } from "@/lib/find";
import type { FileRef, PreviewMode } from "@/lib/fileContent";
import { fileQueryScore, parseFileQuery } from "../../../../shared/quick-find";

type AssetCategory = "prompts" | "skills" | "records" | "conversation-files" | "roles-kb";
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

const PROMPT_PREFIX = "prompt:";

/**
 * 3-pane Assets Center (`surface === "files"`):
 * - Left category strip: Prompts, Skills (multi-file expandable), Process & plan
 *   records, Conversation files, Roles & knowledge.
 * - Middle searchable list with category-specific actions.
 * - Right pane: reuses the standard `FilePreview` editor directly (zero bespoke
 *   prompt/asset editor).
 */
export function ConversationFilesPage() {
  const app = useApp();
  const main = useMainView();
  const shell = useShell();
  const menu = useContextMenu();

  const [category, setCategory] = useState<AssetCategory>("prompts");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<SelectedAssetFile | null>(null);
  const [previewMode, setPreviewMode] = useState<PreviewMode>("rendered");
  const [previewRevision, setPreviewRevision] = useState(0);
  const [notice, setNotice] = useState("");

  // Skills expanded folders
  const [expandedSkills, setExpandedSkills] = useState<Set<string>>(new Set());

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

  const selectFile = useCallback((next: SelectedAssetFile) => {
    setSelected(next);
    setPreviewRevision((r) => r + 1);
  }, []);

  // ---------- Steer pin toggle for prompts (via AppProvider) ----------
  const togglePinPrompt = (promptName: string) => {
    const id = `${PROMPT_PREFIX}${promptName}`;
    const has = app.presetButtons.includes(id);
    const nextButtons = has
      ? app.presetButtons.filter((b) => b !== id)
      : [...app.presetButtons, id];
    app.setPresetButtons(nextButtons);
  };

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

  // ---------- Counts for left nav ----------
  const prompts = app.discovery?.prompts ?? [];
  const skills = app.discovery?.skills ?? [];
  const rolePresets = app.discovery?.rolePresets ?? [];
  const kbDomains = app.discovery?.kbDomains ?? [];
  const promptsCount = prompts.length;
  const skillsCount = skills.length;
  const recordsCount = recordsData?.records.length ?? 0;
  const convFilesCount = useMemo(
    () => (groups ?? []).reduce((acc, g) => acc + g.files.length, 0),
    [groups],
  );
  const rolesKbCount = rolePresets.length + kbDomains.length;
  const ignoredCount =
    (recordsData?.config.excludedPaths.length ?? 0) +
    (recordsData?.config.excludedDirs.length ?? 0);

  const normalizedQuery = query.trim();
  const lowered = normalizedQuery.toLowerCase();

  // ---------- Prompts list ----------
  const filteredPrompts = useMemo(() => {
    if (!lowered) return prompts;
    return prompts.filter(
      (p) =>
        p.name.toLowerCase().includes(lowered) ||
        p.description.toLowerCase().includes(lowered) ||
        p.path.toLowerCase().includes(lowered),
    );
  }, [prompts, lowered]);

  // ---------- Skills list ----------
  const filteredSkills = useMemo(() => {
    if (!lowered) return skills;
    return skills.filter((s) => {
      if (
        s.name.toLowerCase().includes(lowered) ||
        (s.displayName ?? "").toLowerCase().includes(lowered) ||
        (s.description ?? "").toLowerCase().includes(lowered)
      ) {
        return true;
      }
      return (s.files ?? []).some((f) => f.relativePath.toLowerCase().includes(lowered));
    });
  }, [skills, lowered]);

  // ---------- Records list ----------
  const recordProjectOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const g of recordsData?.groups ?? []) {
      const id = g.projectId ?? "__pinned__";
      if (!seen.has(id)) seen.set(id, g.projectName);
    }
    return [...seen.entries()];
  }, [recordsData]);

  const filteredRecords = useMemo(() => {
    const all = recordsData?.records ?? [];
    return all.filter((r) => {
      const gKey = r.projectId ?? "__pinned__";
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
      const id = r.projectId ?? "__pinned__";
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
    if (file.kind === "video") {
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
          .then(loadConversationFiles)
          .catch((reason) => setConvError(reason instanceof Error ? reason.message : String(reason)));
      },
    });
  };

  const fileQuery = parseFileQuery(normalizedQuery);
  const shownConvGroups = (groups ?? [])
    .filter((group) => !onlyPurged || group.state === "purged")
    .map((group) => {
      if (!normalizedQuery) return group;
      if (titleOf(group).toLowerCase().includes(lowered) || group.folderPath.toLowerCase().includes(lowered)) {
        return group;
      }
      return {
        ...group,
        files: group.files.filter(
          (file) => fileQueryScore(fileQuery, file.path.split("/").at(-1) ?? "", fullPath(group, file)) > 0,
        ),
      };
    })
    .filter((group) => group.files.length > 0);

  const toggleConvGroup = (id: string) =>
    setClosedGroups((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleSkillExpand = (key: string) =>
    setExpandedSkills((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const toggleRecordGroup = (id: string) =>
    setClosedRecordGroups((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const renderRecordRow = (rec: ProcessRecordEntry, showProject = false) => {
    const isSelected = selected?.absolutePath === rec.path;
    return (
      <div
        key={rec.path}
        className={`asset-row${isSelected ? " active" : ""}`}
        onClick={() =>
          selectFile({
            key: `record:${rec.path}`,
            title: rec.name,
            displayPath: rec.name,
            absolutePath: rec.path,
          })
        }
      >
        <i className={`ph ${rec.pinned ? "ph-push-pin" : "ph-file-text"}`} aria-hidden="true" />
        <div className="asset-row-main">
          <div className="asset-row-title">{rec.name}</div>
          <div className="asset-row-sub">
            {showProject ? `${rec.projectName} · ` : ""}
            {rec.relativePath}
          </div>
        </div>
        <span className="asset-badge">{rec.matchedBy}</span>
        <span className="delta">{relativeTimeLabel(rec.updatedAt)}</span>
        <div className="asset-row-actions" onClick={(e) => e.stopPropagation()}>
          {rec.pinned ? (
            <button
              className="icon-x on"
              title={t("Unpin")}
              aria-label={t("Unpin")}
              onClick={() => {
                const cur = recordsData?.config;
                if (!cur) return;
                void updateRecordsConfig({
                  pinnedPaths: cur.pinnedPaths.filter((p) => p.toLowerCase() !== rec.path.toLowerCase()),
                });
              }}
            >
              <i className="ph ph-push-pin-slash" />
            </button>
          ) : null}
          <button
            className="icon-x"
            title={t("Reveal")}
            aria-label={t("Reveal")}
            onClick={() => void revealPath(rec.path)}
          >
            <i className="ph ph-folder-open" />
          </button>
          <button
            className="icon-x"
            title={t("Exclude this file")}
            aria-label={t("Exclude this file")}
            onClick={() => {
              const cur = recordsData?.config;
              if (!cur) return;
              void updateRecordsConfig({ excludedPaths: [...cur.excludedPaths, rec.path] });
            }}
          >
            <i className="ph ph-eye-slash" />
          </button>
          <button
            className="icon-x"
            title={t("Ignore this folder")}
            aria-label={t("Ignore this folder")}
            onClick={() => {
              const cur = recordsData?.config;
              if (!cur) return;
              void updateRecordsConfig({ excludedDirs: [...cur.excludedDirs, rec.folderPath] });
            }}
          >
            <i className="ph ph-folder-minus" />
          </button>
        </div>
      </div>
    );
  };

  // ---------- Middle pane body ----------
  const renderMiddleBody = () => {
    if (category === "prompts") {
      if (filteredPrompts.length === 0) {
        return (
          <div className="rp-empty">
            {normalizedQuery
              ? t("No matching prompts.")
              : t("No saved prompts yet. Click New prompt or save from any message.")}
          </div>
        );
      }
      return (
        <div className="asset-list">
          {filteredPrompts.map((prompt) => {
            const pinned = app.presetButtons.includes(`${PROMPT_PREFIX}${prompt.name}`);
            const isSelected = selected?.absolutePath === prompt.path;
            return (
              <div
                key={prompt.path}
                className={`asset-row${isSelected ? " active" : ""}`}
                onClick={() =>
                  selectFile({
                    key: `prompt:${prompt.path}`,
                    title: prompt.name,
                    displayPath: `${prompt.name}.md`,
                    absolutePath: prompt.path,
                  })
                }
              >
                <i className="ph ph-chat-teardrop-text" aria-hidden="true" />
                <div className="asset-row-main">
                  <div className="asset-row-title">{prompt.name}</div>
                  <div className="asset-row-sub">
                    {prompt.description || prompt.sourceLabel}
                  </div>
                </div>
                <span className="delta">{relativeTimeLabel(prompt.updatedAt)}</span>
                <div className="asset-row-actions" onClick={(e) => e.stopPropagation()}>
                  <button
                    className={`icon-x${pinned ? " on" : ""}`}
                    title={pinned ? t("Unpin from Steer") : t("Pin to Steer")}
                    aria-label={pinned ? t("Unpin from Steer") : t("Pin to Steer")}
                    onClick={() => togglePinPrompt(prompt.name)}
                  >
                    <i className={`ph ${pinned ? "ph-push-pin-slash" : "ph-push-pin"}`} />
                  </button>
                  <button
                    className="icon-x"
                    title={t("Reveal")}
                    aria-label={t("Reveal")}
                    onClick={() => void revealPath(prompt.path)}
                  >
                    <i className="ph ph-folder-open" />
                  </button>
                  {prompt.source === "user-prompts" ? (
                    <button
                      className="icon-x"
                      title={t("Move to Trash")}
                      aria-label={t("Move to Trash")}
                      onClick={() => {
                        app.requestConfirm({
                          message: t("Move this prompt to Trash?"),
                          details: [prompt.name, prompt.path],
                          confirmLabel: t("Move to Trash"),
                          cancelLabel: t("Cancel"),
                          onConfirm: () => {
                            void trashPromptApi(prompt.path)
                              .then(() => {
                                if (selected?.absolutePath === prompt.path) setSelected(null);
                                return app.refreshDiscovery();
                              })
                              .then(() => app.refreshSteerSettings())
                              .catch((reason) => setNotice(reason instanceof Error ? reason.message : String(reason)));
                          },
                        });
                      }}
                    >
                      <i className="ph ph-trash" />
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      );
    }

    if (category === "skills") {
      if (filteredSkills.length === 0) {
        return (
          <div className="rp-empty">
            {normalizedQuery ? t("No matching skills.") : t("No skills scanned yet.")}
          </div>
        );
      }
      return (
        <div className="asset-list">
          {filteredSkills.map((skill) => {
            const skillKey = `${skill.source ?? "s"}:${skill.path ?? skill.name}`;
            const bundled = skill.source === "alt-theory";
            const files = skill.files ?? (skill.path ? [{ relativePath: "SKILL.md", path: skill.path }] : []);
            const hasMultiFiles = files.length > 1;
            const expanded = Boolean(normalizedQuery) || expandedSkills.has(skillKey);
            const mainPath = skill.path ?? "";
            const isSelected = Boolean(mainPath && selected?.absolutePath === mainPath);
            return (
              <div key={skillKey} className="asset-skill-group">
                <div
                  className={`asset-row${isSelected ? " active" : ""}`}
                  onClick={() => {
                    if (mainPath) {
                      selectFile({
                        key: `skill:${mainPath}`,
                        title: `${skill.displayName || skill.name} · SKILL.md`,
                        displayPath: "SKILL.md",
                        absolutePath: mainPath,
                      });
                    }
                  }}
                >
                  {hasMultiFiles ? (
                    <button
                      className="asset-expand-btn"
                      aria-label={expanded ? t("Collapse") : t("Expand")}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSkillExpand(skillKey);
                      }}
                    >
                      <i className={`ph ${expanded ? "ph-caret-down" : "ph-caret-right"}`} />
                    </button>
                  ) : (
                    <i className="ph ph-sparkle" aria-hidden="true" />
                  )}
                  <div className="asset-row-main">
                    <div className="asset-row-title">
                      {skill.displayName || skill.name}
                      <span className="asset-badge">
                        {bundled ? t("Built-in") : skill.sourceLabel || t("Personal")}
                      </span>
                      {hasMultiFiles ? (
                        <span className="asset-badge">{t("{count} files", { count: files.length })}</span>
                      ) : null}
                    </div>
                    {skill.description ? <div className="asset-row-sub">{skill.description}</div> : null}
                  </div>
                  <div className="asset-row-actions" onClick={(e) => e.stopPropagation()}>
                    {(skill.folderPath || mainPath) ? (
                      <button
                        className="icon-x"
                        title={t("Reveal")}
                        aria-label={t("Reveal")}
                        onClick={() => void revealPath(skill.folderPath || mainPath)}
                      >
                        <i className="ph ph-folder-open" />
                      </button>
                    ) : null}
                    {!bundled && mainPath && desktopFiles()?.trashSkill ? (
                      <button
                        className="icon-x"
                        title={t("Move to Trash")}
                        aria-label={t("Move to Trash")}
                        onClick={() => {
                          const folderPath = skill.folderPath || mainPath;
                          app.requestConfirm({
                            message: t("Move this skill folder to Trash?"),
                            details: [skill.displayName || skill.name, folderPath],
                            confirmLabel: t("Move to Trash"),
                            cancelLabel: t("Cancel"),
                            onConfirm: () => {
                              void desktopFiles()
                                ?.trashSkill?.(mainPath)
                                .then(() => {
                                  if (selected?.absolutePath.toLowerCase().startsWith(folderPath.toLowerCase())) {
                                    setSelected(null);
                                  }
                                  if (app.presetButtons.includes(skill.name)) {
                                    app.setPresetButtons(app.presetButtons.filter((id) => id !== skill.name));
                                  }
                                  return app.refreshDiscovery();
                                })
                                .catch((reason) => setNotice(reason instanceof Error ? reason.message : String(reason)));
                            },
                          });
                        }}
                      >
                        <i className="ph ph-trash" />
                      </button>
                    ) : null}
                  </div>
                </div>
                {hasMultiFiles && expanded ? (
                  <div className="asset-skill-children">
                    {files.map((f) => {
                      const childSelected = selected?.absolutePath === f.path;
                      return (
                        <button
                          key={f.path}
                          className={`asset-child-row${childSelected ? " active" : ""}`}
                          onClick={() =>
                            selectFile({
                              key: `skillfile:${f.path}`,
                              title: `${skill.displayName || skill.name} · ${f.relativePath}`,
                              displayPath: f.relativePath,
                              absolutePath: f.path,
                            })
                          }
                        >
                          <i className="ph ph-file-text" aria-hidden="true" />
                          <span className="asset-child-name">{f.relativePath}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      );
    }

    if (category === "records") {
      if (recordsError) return <div className="rp-empty">{recordsError}</div>;
      if (!recordsData && recordsLoading) return <div className="rp-empty">{t("Scanning…")}</div>;

      if (recordTab === "ignored") {
        const exFiles = recordsData?.config.excludedPaths ?? [];
        const exDirs = recordsData?.config.excludedDirs ?? [];
        if (exFiles.length === 0 && exDirs.length === 0) {
          return <div className="rp-empty">{t("No excluded files or ignored folders.")}</div>;
        }
        return (
          <div className="asset-list">
            {exDirs.length > 0 ? (
              <>
                <div className="files-section-title">{t("Ignored folders")}</div>
                {exDirs.map((dir) => (
                  <div className="asset-row" key={`dir:${dir}`}>
                    <i className="ph ph-folder-minus" aria-hidden="true" />
                    <div className="asset-row-main">
                      <div className="asset-row-title">{dir}</div>
                    </div>
                    <button
                      className="flat"
                      onClick={() =>
                        void updateRecordsConfig({
                          excludedDirs: exDirs.filter((d) => d !== dir),
                        })
                      }
                    >
                      {t("Restore")}
                    </button>
                  </div>
                ))}
              </>
            ) : null}
            {exFiles.length > 0 ? (
              <>
                <div className="files-section-title">{t("Excluded files")}</div>
                {exFiles.map((filePath) => (
                  <div className="asset-row" key={`file:${filePath}`}>
                    <i className="ph ph-eye-slash" aria-hidden="true" />
                    <div className="asset-row-main">
                      <div className="asset-row-title">{filePath}</div>
                    </div>
                    <button
                      className="flat"
                      onClick={() =>
                        void updateRecordsConfig({
                          excludedPaths: exFiles.filter((p) => p !== filePath),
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
            {normalizedQuery || projectFilter !== "all"
              ? t("No matching process or plan records.")
              : t("No plan or process records found in your working folders yet.")}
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

    if (category === "roles-kb") {
      const roles = rolePresets.filter(
        (r) =>
          !lowered ||
          r.displayName.toLowerCase().includes(lowered) ||
          (r.description ?? "").toLowerCase().includes(lowered),
      );
      const kbs = kbDomains.filter(
        (k) =>
          !lowered ||
          k.displayName.toLowerCase().includes(lowered) ||
          (k.description ?? "").toLowerCase().includes(lowered),
      );
      return (
        <div className="asset-list">
          <div className="files-section-title">{t("Roles")} ({roles.length})</div>
          {roles.length === 0 ? (
            <div className="rp-empty">{t("No matching roles.")}</div>
          ) : (
            roles.map((r) => (
              <div
                key={`role:${r.slug}`}
                className="asset-row"
                onClick={() => shell.openSettings("rolekb")}
              >
                <i className="ph ph-user-circle" aria-hidden="true" />
                <div className="asset-row-main">
                  <div className="asset-row-title">
                    {r.displayName}
                    {r.source === "added" ? <span className="asset-badge">{t("Personal")}</span> : null}
                  </div>
                  {r.description ? <div className="asset-row-sub">{r.description}</div> : null}
                </div>
              </div>
            ))
          )}
          <div className="files-section-title">{t("Knowledge bases")} ({kbs.length})</div>
          {kbs.length === 0 ? (
            <div className="rp-empty">{t("No matching knowledge bases.")}</div>
          ) : (
            kbs.map((k) => (
              <div
                key={`kb:${k.slug}`}
                className="asset-row"
                onClick={() => shell.openSettings("rolekb")}
              >
                <i className="ph ph-books" aria-hidden="true" />
                <div className="asset-row-main">
                  <div className="asset-row-title">
                    {k.displayName}
                    {k.source === "added" ? <span className="asset-badge">{t("Personal")}</span> : null}
                  </div>
                  {k.description ? <div className="asset-row-sub">{k.description}</div> : null}
                </div>
              </div>
            ))
          )}
        </div>
      );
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
    <div className="set-body assets-center">
      {/* Pane 1: Category navigation */}
      <nav className="assets-nav" aria-label={t("Assets")}>
        <div className="assets-nav-title">{t("Assets")}</div>
        <button
          className={`assets-nav-item${category === "prompts" ? " on" : ""}`}
          onClick={() => setCategory("prompts")}
        >
          <i className="ph ph-chat-teardrop-text" aria-hidden="true" />
          <span className="grow">{t("Prompts")}</span>
          <span className="assets-nav-count">{promptsCount}</span>
        </button>
        <button
          className={`assets-nav-item${category === "skills" ? " on" : ""}`}
          onClick={() => setCategory("skills")}
        >
          <i className="ph ph-sparkle" aria-hidden="true" />
          <span className="grow">{t("Skills")}</span>
          <span className="assets-nav-count">{skillsCount}</span>
        </button>
        <button
          className={`assets-nav-item${category === "records" ? " on" : ""}`}
          onClick={() => setCategory("records")}
        >
          <i className="ph ph-notebook" aria-hidden="true" />
          <span className="grow">{t("Process & plan records")}</span>
          <span className="assets-nav-count">{recordsCount}</span>
        </button>
        <button
          className={`assets-nav-item${category === "conversation-files" ? " on" : ""}`}
          onClick={() => setCategory("conversation-files")}
        >
          <i className="ph ph-folder-open" aria-hidden="true" />
          <span className="grow">{t("Conversation files")}</span>
          <span className="assets-nav-count">{convFilesCount}</span>
        </button>
        <button
          className={`assets-nav-item${category === "roles-kb" ? " on" : ""}`}
          onClick={() => setCategory("roles-kb")}
        >
          <i className="ph ph-books" aria-hidden="true" />
          <span className="grow">{t("Roles & knowledge")}</span>
          <span className="assets-nav-count">{rolesKbCount}</span>
        </button>
      </nav>

      {/* Pane 2: Searchable list */}
      <div className="assets-list-pane">
        <div className="assets-list-head">
          <h2>
            {category === "prompts"
              ? t("Prompts")
              : category === "skills"
                ? t("Skills")
                : category === "records"
                  ? t("Process & plan records")
                  : category === "roles-kb"
                    ? t("Roles & knowledge")
                    : t("Conversation files")}
          </h2>
          <div className="assets-head-actions">
            {category === "prompts" ? (
              <>
                <button
                  className="flat"
                  onClick={() =>
                    openPromptQuickSave({ name: "", body: "", fromChat: false, pinByDefault: true })
                  }
                >
                  <i className="ph ph-plus" /> {t("New prompt")}
                </button>
                <button className="flat" onClick={() => shell.openSettings("skills")}>
                  {t("Folders…")}
                </button>
              </>
            ) : null}
            {category === "skills" ? (
              <button className="flat" onClick={() => shell.openSettings("skills")}>
                {t("Skill folders…")}
              </button>
            ) : null}
            {category === "records" ? (
              <>
                <button
                  className={`flat${showRules ? " on" : ""}`}
                  onClick={() => setShowRules((v) => !v)}
                >
                  <i className="ph ph-sliders-horizontal" /> {t("Matching rules")}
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
            {category === "roles-kb" ? (
              <button className="flat" onClick={() => shell.openSettings("rolekb")}>
                {t("Configure…")}
              </button>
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
                {t("Records")} ({recordsCount})
              </button>
              <button
                className={`flat${recordTab === "ignored" ? " on" : ""}`}
                onClick={() => setRecordTab("ignored")}
              >
                {t("Ignored")} ({ignoredCount})
              </button>
              {recordTab === "records" ? (
                <>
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
                </>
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
                  <button
                    className="flat"
                    onClick={() =>
                      void pickFiles(t("Pin file")).then((paths) => {
                        if (!paths.length || !recordsData) return;
                        void updateRecordsConfig({
                          pinnedPaths: [...recordsData.config.pinnedPaths, ...paths],
                        });
                      })
                    }
                  >
                    <i className="ph ph-push-pin" /> {t("Pin file")}
                  </button>
                  <button
                    className="flat"
                    onClick={() =>
                      void pickDirectory(t("Add scan folder")).then((dir) => {
                        if (!dir || !recordsData) return;
                        void updateRecordsConfig({
                          extraScanDirs: [...recordsData.config.extraScanDirs, dir],
                        });
                      })
                    }
                  >
                    <i className="ph ph-folder-plus" /> {t("Add scan folder")}
                  </button>
                  <button className="flat" onClick={() => shell.openSettings("folders")}>
                    {t("Manage working folders…")}
                  </button>
                </div>
                {recordsData.config.extraScanDirs.length > 0 ? (
                  <div className="assets-extra-dirs">
                    <div className="sub">
                      {t("Extra scan folders (indexed here only; does not change agent permissions):")}
                    </div>
                    {recordsData.config.extraScanDirs.map((dir) => (
                      <div className="assets-extra-dir-row" key={dir}>
                        <span className="grow">{dir}</span>
                        <button
                          className="icon-x"
                          aria-label={t("Remove")}
                          onClick={() =>
                            void updateRecordsConfig({
                              extraScanDirs: recordsData.config.extraScanDirs.filter((d) => d !== dir),
                            })
                          }
                        >
                          <i className="ph ph-x" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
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

        <div className="assets-list-scroll">{renderMiddleBody()}</div>
      </div>

      {/* Pane 3: Standard FilePreview editor */}
      <div className="assets-preview-pane">
        {selected ? (
          <>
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
              </div>
            </div>
            <div className="assets-preview-body">
              <FilePreview
                revision={previewRevision}
                sessionId={selected.sessionId ?? null}
                path={selected.displayPath}
                fileRef={selected.fileRef ?? null}
                absolutePath={selected.absolutePath}
                mode={previewMode}
                onModeChange={setPreviewMode}
                onSaved={() => {
                  if (selected.key.startsWith("prompt:") || selected.key.startsWith("skill")) {
                    void app.refreshDiscovery();
                  }
                }}
                visible
              />
            </div>
          </>
        ) : (
          <div className="assets-preview-empty">
            <i className="ph ph-file-text" aria-hidden="true" />
            <div>{t("Select a file to read or edit it here.")}</div>
          </div>
        )}
      </div>

      {menu.element}
    </div>
    </div>
  );
}
