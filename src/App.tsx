import { listen } from "@tauri-apps/api/event";
import { AlertOctagon, AlertTriangle, CheckCircle2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { type AppCommandActions, buildAppCommands } from "./commands/appCommands";
import {
  type CommandEntry,
  isEditableTarget,
  matchesBinding,
  type PaletteCollections,
} from "./commands/model";
import { ActionConfirmDialog } from "./components/ActionConfirmDialog";
import { BranchSwitchConfirm } from "./components/BranchSwitchConfirm";
import { CherryPickModal } from "./components/CherryPickModal";
import { CherryPickResultDialog } from "./components/CherryPickResultDialog";
import { CommandPalette } from "./components/CommandPalette";
import { ConflictResolver } from "./components/ConflictResolver";
import { DiffViewer } from "./components/DiffViewer";
import { EditorTabs } from "./components/EditorTabs";
import {
  BranchCreateModal,
  BranchRenameModal,
  MergeModal,
  RemoteManageModal,
  ResetModal,
  StashBranchModal,
  TagModal,
  UpstreamModal,
  WorktreeAddModal,
  WorktreeMoveModal,
} from "./components/GuidedModals";
import { CompareModal, FileHistoryModal } from "./components/InspectorModals";
import { InteractiveRebaseModal } from "./components/InteractiveRebaseModal";
import { ProjectHub } from "./components/ProjectHub";
import { ResizableRail, usePaneWidth } from "./components/ResizableRail";
import { ShortcutHelp } from "./components/ShortcutHelp";
import { Sidebar } from "./components/Sidebar";
import { SettingsModal, type SettingsTab } from "./components/settings/SettingsModal";
import { TerminalPanel } from "./components/TerminalPanel";
import { TopContextBar } from "./components/TopContextBar";
import { WorkspaceTabs } from "./components/WorkspaceTabs";
import { useI18n } from "./i18n/useI18n";
import { useJustGitStore } from "./store/useJustGitStore";
import { usePrStore } from "./store/usePrStore";
import type { RepoChangedEvent } from "./types/git";

export default function App() {
  const {
    activeView,
    snapshot,
    activeWorktreePath,
    gitVersionError,
    settings,
    execution,
    cherryPickResult,
    errorBanner,
    toast,
    sidebarOpen,
    terminalOpen,
    selectTarget,
    selectFile,
    setSidebarOpen,
    goHomeProjects,
    executeNow,
    clearError,
    clearToast,
    checkVersion,
    loadSettings,
    refreshRepo,
    rollbackWholePlan,
  } = useJustGitStore();
  const { t, pick } = useI18n();
  const sidebarPane = usePaneWidth("sidebar");

  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeSource, setMergeSource] = useState<string | null>(null);
  const [mergeTarget, setMergeTarget] = useState<string | null>(null);
  const [branchOpen, setBranchOpen] = useState(false);
  const [branchStartPoint, setBranchStartPoint] = useState<string | null>(null);
  const [worktreeOpen, setWorktreeOpen] = useState(false);
  const [worktreeBranch, setWorktreeBranch] = useState<string | null>(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetTarget, setResetTarget] = useState<string | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameFrom, setRenameFrom] = useState<string | null>(null);
  const [upstreamOpen, setUpstreamOpen] = useState(false);
  const [upstreamBranch, setUpstreamBranch] = useState<string | null>(null);
  const [stashBranchOpen, setStashBranchOpen] = useState(false);
  const [stashBranchIndex, setStashBranchIndex] = useState<number | null>(null);
  const [remoteManageOpen, setRemoteManageOpen] = useState(false);
  const [rebaseIOpen, setRebaseIOpen] = useState(false);
  const [worktreeMoveOpen, setWorktreeMoveOpen] = useState(false);
  const [worktreeMoveFrom, setWorktreeMoveFrom] = useState<string | null>(null);
  const [tagModalOpen, setTagModalOpen] = useState(false);
  const [fileHistoryPath, setFileHistoryPath] = useState<string | null>(null);
  const [compareRefs, setCompareRefs] = useState<{
    base: string;
    head: string;
  } | null>(null);
  const [cherryPickOpen, setCherryPickOpen] = useState(false);
  const [cherryPickCommits, setCherryPickCommits] = useState<string[] | null>(null);
  const [cherryPickSource, setCherryPickSource] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("appearance");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutHelpMode, setShortcutHelpMode] = useState<"context" | "all" | null>(null);
  const [pendingBranchSwitch, setPendingBranchSwitch] = useState<string | null>(null);
  const [undoConfirmOpen, setUndoConfirmOpen] = useState(false);
  const canUndoToast =
    execution?.state === "completed" &&
    execution.canUndo === true &&
    (toast?.code === "app.toast.completed" || toast?.code === "app.toast.conflictResolved");

  useEffect(() => {
    void checkVersion();
    void loadSettings();
    void useJustGitStore.getState().checkForUpdate(true);
    let unlisten: (() => void) | undefined;
    void listen<RepoChangedEvent>("repo-changed", (event) => {
      const paths = Array.isArray(event?.payload?.paths) ? event.payload.paths : undefined;
      void refreshRepo(paths);
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {
        // 非 Tauri 环境（如浏览器测试）下无事件通道
      });
    return () => {
      if (unlisten) unlisten();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const repoPathForPr = useJustGitStore((s) => s.repoPath);
  const worktreePathForPr = useJustGitStore((s) => s.activeWorktreePath);
  const branchForPr = useJustGitStore((s) => s.snapshot?.activeStatus.branch ?? null);
  const headForPr = useJustGitStore((s) => s.snapshot?.activeStatus.headOid ?? null);
  useEffect(() => {
    const worktreePath = worktreePathForPr ?? repoPathForPr;
    if (worktreePath) {
      usePrStore.getState().syncWorktree(worktreePath);
    }
    if (!worktreePath || activeView !== "workspace") {
      void usePrStore.getState().loadBranchPr("", null);
      return;
    }
    void usePrStore.getState().loadBranchPr(worktreePath, branchForPr);
  }, [worktreePathForPr, repoPathForPr, activeView, branchForPr, headForPr]);

  useEffect(() => {
    const root = document.documentElement;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const theme = settings.global.theme;
      const resolved = theme === "system" ? (mq.matches ? "dark" : "light") : theme;
      root.dataset.theme = resolved;
    };
    apply();
    if (settings.global.theme === "system") {
      mq.addEventListener?.("change", apply);
      return () => mq.removeEventListener?.("change", apply);
    }
  }, [settings.global.theme]);

  useEffect(() => {
    document.documentElement.lang = settings.global.locale;
  }, [settings.global.locale]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => clearToast(), canUndoToast ? 12000 : 3000);
    return () => clearTimeout(timer);
  }, [toast, clearToast, canUndoToast]);

  useEffect(() => {
    if (!errorBanner) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") clearError();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [errorBanner, clearError]);

  const isConflict = execution?.state === "conflictPaused";
  const needsRecovery =
    execution?.state === "failed" ||
    execution?.state === "recovery" ||
    execution?.state === "executing";

  const appModalOpen =
    mergeOpen ||
    branchOpen ||
    worktreeOpen ||
    resetOpen ||
    renameOpen ||
    upstreamOpen ||
    stashBranchOpen ||
    remoteManageOpen ||
    rebaseIOpen ||
    worktreeMoveOpen ||
    tagModalOpen ||
    fileHistoryPath !== null ||
    compareRefs !== null ||
    cherryPickOpen ||
    settingsOpen ||
    pendingBranchSwitch !== null ||
    undoConfirmOpen ||
    Boolean(errorBanner) ||
    Boolean(gitVersionError) ||
    (needsRecovery && execution !== null && activeView !== "projects") ||
    Boolean(cherryPickResult);

  const quickSync = async (type: "pull" | "push") => {
    const state = useJustGitStore.getState();
    const current = state.snapshot;
    const remote = current?.remotes?.[0];
    const worktreePath = state.activeWorktreePath ?? current?.repoPath;
    if (!current || !remote || !worktreePath || state.execution?.state === "conflictPaused") {
      return;
    }
    await state.executeNow({
      id: crypto.randomUUID(),
      worktreePath,
      kind:
        type === "pull"
          ? { type: "pull", remote, mode: state.settings.global.pullMode }
          : {
              type: "push",
              remote,
              branch: current.activeStatus.branch ?? "",
              setUpstream: state.settings.global.pushSetUpstream,
            },
    });
  };

  const commandActions: AppCommandActions = {
    openPalette: () => setPaletteOpen(true),
    openContextHelp: () => setShortcutHelpMode("context"),
    openAllHelp: () => setShortcutHelpMode("all"),
    focusCommitMessage: () => {
      const state = useJustGitStore.getState();
      if (!state.sidebarOpen) state.setSidebarOpen(true);
      window.setTimeout(() => {
        document.querySelector<HTMLTextAreaElement>('[data-testid="commit-message"]')?.focus();
      }, 0);
    },
    refreshRepo: () => {
      void refreshRepo();
    },
    openNewBranch: () => {
      setBranchStartPoint(null);
      setBranchOpen(true);
    },
    openMerge: () => {
      setMergeSource(null);
      setMergeTarget(null);
      setMergeOpen(true);
    },
    openCherryPick: () => {
      setCherryPickCommits(null);
      setCherryPickSource(null);
      setCherryPickOpen(true);
    },
    openInteractiveRebase: () => setRebaseIOpen(true),
    openSettings: () => {
      setSettingsTab("appearance");
      setSettingsOpen(true);
    },
    toggleSidebar: () => {
      const state = useJustGitStore.getState();
      state.setSidebarOpen(!state.sidebarOpen);
    },
    toggleTerminal: () => {
      const state = useJustGitStore.getState();
      state.setTerminalOpen(!state.terminalOpen);
    },
    goHome: goHomeProjects,
    pull: () => {
      void quickSync("pull");
    },
    push: () => {
      void quickSync("push");
    },
  };

  const commands: CommandEntry[] = buildAppCommands(
    {
      locale: settings.global.locale,
      activeView,
      snapshot,
      conflictPaused: isConflict,
    },
    commandActions,
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (paletteOpen || shortcutHelpMode !== null || appModalOpen) return;
      const editable = isEditableTarget(event.target);
      for (const entry of commands) {
        if (!entry.binding || entry.disabledReason) continue;
        if (
          editable &&
          !entry.binding.primary &&
          !entry.binding.ctrl &&
          entry.binding.key !== "F1"
        ) {
          continue;
        }
        if (!matchesBinding(event, entry.binding)) continue;
        event.preventDefault();
        event.stopPropagation();
        void entry.run();
        return;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [commands, paletteOpen, shortcutHelpMode, appModalOpen]);

  const branches: CommandEntry[] =
    activeView === "workspace"
      ? (snapshot?.branches ?? []).map((branch) => {
          const isCurrent = branch.isCurrent || branch.name === snapshot?.activeStatus.branch;
          const elsewhere = !isCurrent && branch.checkedOutIn ? branch.checkedOutIn : null;
          return {
            id: `branch.${branch.name}`,
            label: t("palette.branch.switch", { branch: branch.name }),
            detail: isCurrent
              ? t("palette.branch.current")
              : elsewhere
                ? t("palette.branch.checkedOutAt", { path: elsewhere })
                : (branch.upstream ?? undefined),
            keywords: [branch.name, "branch", "checkout", branch.upstream ?? ""],
            group: t("palette.group.branches"),
            scope: "workspace",
            disabledReason: isCurrent
              ? t("palette.branch.current")
              : elsewhere
                ? t("palette.branch.checkedOutAt", { path: elsewhere })
                : undefined,
            run: () => setPendingBranchSwitch(branch.name),
          };
        })
      : [];

  const commits: CommandEntry[] =
    activeView === "workspace"
      ? (snapshot?.commits ?? []).map((commit) => {
          const date = new Date(commit.date);
          const dateLabel = Number.isNaN(date.getTime())
            ? ""
            : date.toLocaleDateString(settings.global.locale === "zh-CN" ? "zh-CN" : "en-US", {
                month: "short",
                day: "numeric",
              });
          return {
            id: `commit.${commit.hash}`,
            label: commit.message.split(/\r?\n/)[0] || commit.shortHash,
            detail: [commit.shortHash, commit.author, dateLabel].filter(Boolean).join(" · "),
            keywords: [commit.hash, commit.shortHash, commit.author, commit.message],
            group: t("palette.group.commits"),
            scope: "workspace",
            run: () => {
              usePrStore.getState().setActivePrTab(null);
              selectTarget({ type: "commit", hash: commit.hash });
            },
          };
        })
      : [];

  const files: CommandEntry[] =
    activeView === "workspace"
      ? (snapshot?.activeStatus.files ?? []).map((file) => {
          const status = file.unmerged
            ? "U"
            : file.indexStatus !== "."
              ? file.indexStatus
              : file.worktreeStatus;
          return {
            id: `file.${file.path}`,
            label: file.path,
            detail: `${status} · ${t("palette.group.files")}`,
            keywords: [file.path, status],
            group: t("palette.group.files"),
            scope: "workspace",
            run: () => {
              setSidebarOpen(true);
              selectTarget({ type: "wip" });
              selectFile({ source: "wip", path: file.path });
            },
          };
        })
      : [];

  const paletteCollections: PaletteCollections = {
    commands: commands.filter((entry) => entry.id !== "command.openPalette"),
    branches,
    commits,
    files,
  };

  return (
    <div className="h-screen w-screen flex flex-col bg-app text-ink overflow-hidden">
      {activeView === "projects" ? (
        <ProjectHub onOpenSettings={() => setSettingsOpen(true)} />
      ) : (
        <>
          <TopContextBar
            onOpenCommandPalette={() => setPaletteOpen(true)}
            onOpenBranchCreate={(startPoint) => {
              setBranchStartPoint(startPoint ?? null);
              setBranchOpen(true);
            }}
            onOpenMerge={(sourceBranch, targetBranch) => {
              setMergeSource(sourceBranch ?? null);
              setMergeTarget(targetBranch ?? null);
              setMergeOpen(true);
            }}
            onOpenCherryPick={(commits, sourceBranch) => {
              setCherryPickCommits(commits ?? null);
              setCherryPickSource(sourceBranch ?? null);
              setCherryPickOpen(true);
            }}
            onOpenWorktreeAdd={(branch) => {
              setWorktreeBranch(branch ?? null);
              setWorktreeOpen(true);
            }}
            onOpenBranchRename={(branch) => {
              setRenameFrom(branch);
              setRenameOpen(true);
            }}
            onOpenSetUpstream={(branch) => {
              setUpstreamBranch(branch);
              setUpstreamOpen(true);
            }}
            onOpenRebaseInteractive={() => setRebaseIOpen(true)}
            onOpenStashBranch={(index) => {
              setStashBranchIndex(index);
              setStashBranchOpen(true);
            }}
            onOpenRemoteManage={() => setRemoteManageOpen(true)}
            onOpenWorktreeMove={(path) => {
              setWorktreeMoveFrom(path);
              setWorktreeMoveOpen(true);
            }}
            onOpenCompare={(base, head) => setCompareRefs({ base, head })}
            onOpenTagCreate={() => setTagModalOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenGithubSettings={() => {
              setSettingsTab("providers");
              setSettingsOpen(true);
            }}
          />

          <div className="flex-1 min-h-0 flex flex-col bg-app">
            <div className="flex-1 min-h-0 flex relative">
              {sidebarOpen && (
                <ResizableRail
                  id="sidebar"
                  side="left"
                  className="relative"
                  reserved={0}
                  label={t("sidebar.resize")}
                  {...sidebarPane}
                >
                  <Sidebar
                    onOpenBranchCreate={(startPoint) => {
                      setBranchStartPoint(startPoint ?? null);
                      setBranchOpen(true);
                    }}
                    onOpenCherryPick={(commits, sourceBranch) => {
                      setCherryPickCommits(commits ?? null);
                      setCherryPickSource(sourceBranch ?? null);
                      setCherryPickOpen(true);
                    }}
                    onOpenReset={(hash) => {
                      setResetTarget(hash);
                      setResetOpen(true);
                    }}
                    onOpenFileHistory={(path) => setFileHistoryPath(path)}
                    onOpenCompare={(base, head) => setCompareRefs({ base, head })}
                  />
                </ResizableRail>
              )}
              {/* Right area: Workspace above, optional Terminal raised underneath */}
              <div
                className={`flex-1 min-w-0 min-h-0 flex flex-col pb-1.5 ${
                  sidebarOpen ? "pl-0.5" : "pl-1.5"
                } pr-1.5`}
              >
                <div className="flex-1 min-w-0 min-h-0 flex relative">
                  <main className="flex-1 min-w-0 min-h-0 flex flex-col">
                    <div className="linear-island flex-1 min-w-0 min-h-0 flex flex-col rounded-[10px] overflow-hidden">
                      {isConflict ? (
                        <div className="flex-1 min-h-0 min-w-0">
                          <ConflictResolver />
                        </div>
                      ) : (
                        <WorkspaceTabs worktreePath={worktreePathForPr ?? repoPathForPr ?? ""}>
                          <EditorTabs />
                          <div className="flex-1 min-h-0 min-w-0 flex flex-col">
                            <DiffViewer />
                          </div>
                        </WorkspaceTabs>
                      )}
                    </div>
                  </main>
                </div>

                <TerminalPanel hidden={!terminalOpen} />
              </div>
            </div>
          </div>
        </>
      )}

      {toast && (
        <div
          data-testid="toast"
          role="status"
          aria-live="polite"
          className="linear-popover fixed bottom-4 right-4 z-40 px-3 py-2 rounded-[8px] text-xs text-ink flex items-center gap-2"
        >
          <CheckCircle2 className="w-3.5 h-3.5 text-lane-2 shrink-0" />
          <span>{pick(toast)}</span>
          {canUndoToast && (
            <button
              type="button"
              data-testid="toast-undo"
              onClick={() => setUndoConfirmOpen(true)}
              className="ml-1 h-6 px-2 rounded-[6px] bg-canvas hover:bg-elevated border border-subtle hover:border-strong text-[11px] font-medium text-ink transition cursor-pointer shrink-0"
            >
              {t("app.undoLast")}
            </button>
          )}
        </div>
      )}

      {gitVersionError && (
        <div
          role="alertdialog"
          aria-modal="true"
          data-testid="git-version-error-modal"
          className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div className="linear-popover rounded-[12px] max-w-md w-full p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-[8px] bg-danger/15 border border-danger/30 flex items-center justify-center shrink-0">
                <AlertOctagon className="w-5 h-5 text-danger" />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <h3 className="text-[14px] font-semibold text-ink">Git</h3>
                <p className="text-[12.5px] text-ink-muted leading-relaxed break-words">
                  {gitVersionError}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {errorBanner && (
        <div
          role="alertdialog"
          aria-modal="true"
          data-testid="error-modal"
          onClick={clearError}
          className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="linear-popover rounded-[12px] max-w-md w-full p-5 space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-[8px] bg-danger/15 border border-danger/30 flex items-center justify-center shrink-0">
                <AlertOctagon className="w-5 h-5 text-danger" />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[14px] font-semibold text-ink">Error</h3>
                  <button
                    type="button"
                    onClick={clearError}
                    aria-label={t("app.errorClose")}
                    className="p-1 rounded-[6px] text-ink-dim hover:text-ink hover:bg-canvas transition cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <p className="text-[12.5px] text-ink-muted leading-relaxed break-words whitespace-pre-wrap">
                  {errorBanner}
                </p>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={clearError}
                className="h-[32px] px-4 rounded-[7px] bg-canvas hover:bg-elevated border border-subtle hover:border-strong text-[12.5px] font-medium text-ink transition cursor-pointer"
              >
                {t("app.errorClose")}
              </button>
            </div>
          </div>
        </div>
      )}

      {activeView !== "projects" && needsRecovery && execution && (
        <div
          role="alertdialog"
          aria-modal="true"
          data-testid="recovery-modal"
          className="fixed inset-0 z-[115] bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div className="linear-popover rounded-[12px] max-w-lg w-full p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-[8px] bg-wip/15 border border-wip/30 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-wip" />
              </div>
              <div className="min-w-0 flex-1 space-y-1.5">
                <h3 className="text-[14px] font-semibold text-ink">
                  {t(`app.state.${execution.state}`)}
                </h3>
                <p className="text-[12.5px] text-ink-muted leading-relaxed break-words">
                  {t("app.recoveryBanner", {
                    state: t(`app.state.${execution.state}`),
                    error: execution.errorMessage
                      ? ` — ${pick(execution.errorMessage)}${
                          execution.errorDetail ? ` (${execution.errorDetail})` : ""
                        }`
                      : "",
                  })}
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => void rollbackWholePlan()}
                className="h-[34px] px-4 rounded-[7px] bg-danger hover:brightness-110 text-white text-[12.5px] font-medium transition cursor-pointer"
              >
                {t("app.rollbackSafe")}
              </button>
            </div>
          </div>
        </div>
      )}

      <MergeModal
        isOpen={mergeOpen}
        onClose={() => {
          setMergeOpen(false);
          setMergeSource(null);
          setMergeTarget(null);
        }}
        initialSourceBranch={mergeSource}
        initialTargetBranch={mergeTarget}
      />
      <BranchCreateModal
        isOpen={branchOpen}
        onClose={() => {
          setBranchOpen(false);
          setBranchStartPoint(null);
        }}
        initialStartPoint={branchStartPoint}
      />
      <WorktreeAddModal
        isOpen={worktreeOpen}
        onClose={() => {
          setWorktreeOpen(false);
          setWorktreeBranch(null);
        }}
        initialBranch={worktreeBranch}
      />
      <TagModal isOpen={tagModalOpen} onClose={() => setTagModalOpen(false)} />
      <FileHistoryModal
        isOpen={fileHistoryPath !== null}
        onClose={() => setFileHistoryPath(null)}
        path={fileHistoryPath}
      />
      <CompareModal
        isOpen={compareRefs !== null}
        onClose={() => setCompareRefs(null)}
        base={compareRefs?.base ?? null}
        head={compareRefs?.head ?? null}
      />
      <BranchRenameModal
        isOpen={renameOpen}
        onClose={() => {
          setRenameOpen(false);
          setRenameFrom(null);
        }}
        initialFrom={renameFrom}
      />
      <UpstreamModal
        isOpen={upstreamOpen}
        onClose={() => {
          setUpstreamOpen(false);
          setUpstreamBranch(null);
        }}
        branch={upstreamBranch}
      />
      <StashBranchModal
        isOpen={stashBranchOpen}
        onClose={() => {
          setStashBranchOpen(false);
          setStashBranchIndex(null);
        }}
        index={stashBranchIndex}
      />
      <RemoteManageModal isOpen={remoteManageOpen} onClose={() => setRemoteManageOpen(false)} />
      <InteractiveRebaseModal isOpen={rebaseIOpen} onClose={() => setRebaseIOpen(false)} />
      <WorktreeMoveModal
        isOpen={worktreeMoveOpen}
        onClose={() => {
          setWorktreeMoveOpen(false);
          setWorktreeMoveFrom(null);
        }}
        from={worktreeMoveFrom}
      />
      <ResetModal
        isOpen={resetOpen}
        onClose={() => {
          setResetOpen(false);
          setResetTarget(null);
        }}
        initialTarget={resetTarget}
      />
      <CherryPickModal
        isOpen={cherryPickOpen}
        onClose={() => {
          setCherryPickOpen(false);
          setCherryPickCommits(null);
          setCherryPickSource(null);
        }}
        initialCommits={cherryPickCommits}
        initialSourceBranch={cherryPickSource}
      />
      <CherryPickResultDialog />
      <SettingsModal
        isOpen={settingsOpen}
        tab={settingsTab}
        onTabChange={setSettingsTab}
        onClose={() => setSettingsOpen(false)}
      />
      {pendingBranchSwitch && activeWorktreePath && (
        <BranchSwitchConfirm
          branch={pendingBranchSwitch}
          currentBranch={snapshot?.activeStatus.branch ?? null}
          worktreePath={activeWorktreePath}
          onCancel={() => setPendingBranchSwitch(null)}
          onConfirm={() => {
            const branch = pendingBranchSwitch;
            setPendingBranchSwitch(null);
            if (!branch) return;
            void executeNow({
              id: crypto.randomUUID(),
              worktreePath: activeWorktreePath,
              kind: { type: "branchSwitch", branch },
            });
          }}
        />
      )}
      {undoConfirmOpen && execution?.state === "completed" && execution.canUndo === true && (
        <ActionConfirmDialog
          title={t("confirm.undo.title")}
          detail={t("confirm.undo.body")}
          confirmLabel={t("confirm.undo.action")}
          danger
          onCancel={() => setUndoConfirmOpen(false)}
          onConfirm={() => {
            setUndoConfirmOpen(false);
            void rollbackWholePlan();
          }}
        />
      )}
      {paletteOpen && !appModalOpen && (
        <CommandPalette
          collections={paletteCollections}
          onClose={() => setPaletteOpen(false)}
          onRun={(entry) => entry.run()}
        />
      )}
      {shortcutHelpMode !== null && (
        <ShortcutHelp
          open
          commands={commands}
          onClose={() => setShortcutHelpMode(null)}
          showAllScopes={shortcutHelpMode === "all"}
          workspaceOpen={activeView === "workspace"}
        />
      )}
    </div>
  );
}
