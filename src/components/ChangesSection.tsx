import { useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  ListPlus,
} from "lucide-react";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";
import { buildFileTree, flattenTree } from "../utils/fileTree";
import { copyText } from "../utils/clipboard";
import {
  ContextMenuHost,
  useContextMenu,
  type ContextMenuItem,
} from "./ContextMenu";
import type { FileStatusEntry } from "../types/git";

function isExternallyStaged(entry: {
  indexStatus: string;
  worktreeStatus: string;
}): boolean {
  return entry.indexStatus !== "." && entry.indexStatus !== "?";
}

export function wipStatusLetter(entry: {
  indexStatus: string;
  worktreeStatus: string;
  untracked?: boolean;
  unmerged?: boolean;
}): string {
  if (entry.unmerged) return "!";
  if (entry.worktreeStatus === "?" || entry.indexStatus === "?") return "U";
  const status =
    entry.worktreeStatus !== "." ? entry.worktreeStatus : entry.indexStatus;
  return status === "." ? "M" : status;
}

export function statusColor(letter: string): string {
  if (letter === "D") return "#f14c4c";
  if (letter === "A" || letter === "U") return "#73c991";
  if (letter === "R" || letter === "C") return "#4fc1ff";
  if (letter === "!") return "#f14c4c";
  return "#e2c08d";
}

export function ChangesSection() {
  const {
    snapshot,
    activeWorktreePath,
    selectedFile,
    selectFile,
    addOperation,
    executeNow,
  } = useJustGitStore();
  const { t } = useI18n();
  const files: FileStatusEntry[] = snapshot?.activeStatus.files ?? [];
  const branch = snapshot?.activeStatus.branch ?? "HEAD";
  const filesKey = files
    .map((f) => `${f.path}:${f.indexStatus}:${f.worktreeStatus}`)
    .join("|");

  const [open, setOpen] = useState(true);
  const [selectedFiles, setSelectedFiles] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(new Set());
  const {
    menu: contextMenu,
    open: openContextMenu,
    close: closeContextMenu,
  } = useContextMenu();

  useEffect(() => {
    setSelectedFiles(files.filter(isExternallyStaged).map((f) => f.path));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWorktreePath, snapshot?.activeStatus.headOid, filesKey]);

  useEffect(() => {
    if (files.length === 0) setMessage("");
  }, [files.length]);

  const tree = useMemo(() => buildFileTree(files), [files]);
  const rows = useMemo(
    () => flattenTree(tree, collapsedDirs),
    [tree, collapsedDirs]
  );

  const canCommit =
    !!activeWorktreePath && selectedFiles.length > 0 && message.trim().length > 0;

  const toggleFile = (path: string) => {
    setSelectedFiles((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path]
    );
  };

  const toggleDir = (path: string) => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const buildOp = () => ({
    id: crypto.randomUUID(),
    worktreePath: activeWorktreePath ?? "",
    kind: {
      type: "commit" as const,
      files: [...selectedFiles],
      message: message.trim(),
    },
  });

  const handleQueue = () => {
    if (!canCommit) return;
    addOperation(buildOp());
    setMessage("");
  };

  const handleCommit = async () => {
    if (!canCommit) return;
    await executeNow(buildOp());
    if (useJustGitStore.getState().execution?.state === "completed") {
      setMessage("");
    }
  };

  return (
    <section
      data-testid="changes-section"
      className="border-b border-subtle"
    >
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={
          open
            ? t("sidebar.collapseSection", {
                name: t("changes.title", { count: files.length }),
              })
            : t("sidebar.expandSection", {
                name: t("changes.title", { count: files.length }),
              })
        }
        className="w-full h-[24px] px-2 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-[0.04em] text-ink-muted hover:text-ink cursor-pointer"
      >
        {open ? (
          <ChevronDown className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
        )}
        <span className="truncate normal-case">
          {t("changes.title", { count: files.length })}
        </span>
        {files.length > 0 && (
          <span className="ml-auto text-[10px] font-normal text-ink-dim normal-case">
            {t("changes.selected", {
              selected: selectedFiles.length,
              total: files.length,
            })}
          </span>
        )}
      </button>

      {open && (
        <div className="pb-1">
          {files.length === 0 ? (
            <div className="px-3 py-2 text-[11px] text-ink-dim">
              {t("changes.clean")}
            </div>
          ) : (
            <>
              <div className="px-2 pb-1.5 space-y-1.5">
                <input
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      void handleCommit();
                    }
                  }}
                  placeholder={t("changes.messagePlaceholder", { branch })}
                  className="w-full h-[24px] bg-canvas border border-subtle focus:border-accent rounded-[2px] px-2 text-xs text-ink placeholder:text-ink-dim outline-none"
                />
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => void handleCommit()}
                    disabled={!canCommit}
                    className="flex-1 h-[24px] rounded-[2px] bg-accent hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium flex items-center justify-center gap-1 transition cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span className="truncate">
                      {t("changes.commit", { branch })}
                    </span>
                  </button>
                  <button
                    onClick={handleQueue}
                    disabled={!canCommit}
                    title={t("common.addToPlan")}
                    aria-label={t("common.addToPlan")}
                    className="h-[24px] w-[26px] shrink-0 rounded-[2px] bg-elevated hover:bg-subtle border border-subtle disabled:opacity-40 disabled:cursor-not-allowed text-ink-muted hover:text-ink flex items-center justify-center cursor-pointer"
                  >
                    <ListPlus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="border-t border-subtle/60">
                {rows.map(({ node, depth }) => {
                  if (node.type === "dir") {
                    const collapsed = collapsedDirs.has(node.path);
                    return (
                      <div
                        key={`dir-${node.path}`}
                        onClick={() => toggleDir(node.path)}
                        style={{ paddingLeft: 8 + depth * 12 }}
                        className="h-[22px] pr-2 flex items-center gap-1 text-[12px] text-ink-muted hover:bg-elevated cursor-pointer select-none"
                      >
                        {collapsed ? (
                          <ChevronRight className="w-3.5 h-3.5 shrink-0 text-ink-dim" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 shrink-0 text-ink-dim" />
                        )}
                        {collapsed ? (
                          <Folder className="w-3.5 h-3.5 shrink-0 text-ink-dim" />
                        ) : (
                          <FolderOpen className="w-3.5 h-3.5 shrink-0 text-ink-dim" />
                        )}
                        <span className="truncate">{node.name}</span>
                      </div>
                    );
                  }
                  const file = node.file as FileStatusEntry;
                  const letter = wipStatusLetter(file);
                  const active =
                    selectedFile?.source === "wip" &&
                    selectedFile.path === file.path;
                  const checked = selectedFiles.includes(file.path);
                  return (
                    <div
                      key={`file-${node.path}`}
                      data-testid="changes-file-row"
                      onClick={() =>
                        selectFile({ source: "wip", path: file.path })
                      }
                      onContextMenu={(e) => {
                        const items: ContextMenuItem[] = [
                          {
                            id: "view-diff",
                            label: t("menu.file.viewDiff"),
                            onSelect: () =>
                              selectFile({ source: "wip", path: file.path }),
                          },
                          {
                            id: "toggle-select",
                            label: checked
                              ? t("menu.file.unselect")
                              : t("menu.file.select"),
                            onSelect: () => toggleFile(file.path),
                          },
                          {
                            id: "copy-path",
                            label: t("menu.copyFilePath"),
                            separatorBefore: true,
                            onSelect: () => copyText(file.path),
                          },
                        ];
                        openContextMenu(e, items);
                      }}
                      style={{ paddingLeft: 8 + depth * 12 }}
                      className={`h-[22px] pr-2 flex items-center gap-1.5 text-[12px] cursor-pointer select-none ${
                        active
                          ? "bg-[var(--sel-bg)] text-[var(--sel-fg)]"
                          : "text-ink hover:bg-elevated"
                      }`}
                    >
                      <input
                        type="checkbox"
                        aria-label={t("inline.selectFileAria", {
                          path: file.path,
                        })}
                        checked={checked}
                        onChange={() => toggleFile(file.path)}
                        onClick={(e) => e.stopPropagation()}
                        className="w-3 h-3 accent-lane-0 shrink-0 cursor-pointer"
                      />
                      <FileText
                        className="w-3.5 h-3.5 shrink-0"
                        style={{ color: statusColor(letter) }}
                      />
                      <span className="truncate flex-1">{node.name}</span>
                      <span
                        className="font-mono text-[11px] shrink-0"
                        style={{ color: statusColor(letter) }}
                        title={file.path}
                      >
                        {letter}
                      </span>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
      <ContextMenuHost menu={contextMenu} onClose={closeContextMenu} />
    </section>
  );
}
