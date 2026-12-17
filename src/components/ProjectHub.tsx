import { useState } from "react";
import {
  ArrowRight,
  Clock,
  Download,
  FolderGit2,
  FolderOpen,
  FolderPlus,
  Settings,
  Trash2,
} from "lucide-react";
import {
  cloneRepository,
  initRepository,
  pickRepositoryFolder,
} from "../api/tauri";
import type { RepoSnapshot } from "../types/git";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";

export function ProjectHub({
  onOpenSettings,
}: {
  onOpenSettings?: () => void;
} = {}) {
  const { recentProjects, openRepo, removeRecentProject } = useJustGitStore();
  const { t } = useI18n();
  const [manualPath, setManualPath] = useState("");
  const [initializing, setInitializing] = useState(false);
  const [cloneOpen, setCloneOpen] = useState(false);
  const [cloneUrl, setCloneUrl] = useState("");
  const [cloneDir, setCloneDir] = useState("");
  const [cloning, setCloning] = useState(false);

  const handleBrowse = async () => {
    try {
      const picked = await pickRepositoryFolder();
      if (picked) {
        await openRepo(picked);
      }
    } catch (e) {
      useJustGitStore.setState({
        errorBanner: t("hub.pickerError", { detail: String(e) }),
      });
    }
  };

  const handlePickCloneDir = async () => {
    try {
      const picked = await pickRepositoryFolder(t("hub.cloneFolderPrompt"));
      if (picked) setCloneDir(picked);
    } catch {
      // the picker was cancelled or failed; the dialog stays as is
    }
  };

  const handleClone = async () => {
    if (!cloneUrl.trim() || !cloneDir.trim() || cloning) return;
    setCloning(true);
    try {
      const snapshot: RepoSnapshot = await cloneRepository(
        cloneUrl.trim(),
        cloneDir.trim()
      );
      setCloneOpen(false);
      setCloneUrl("");
      setCloneDir("");
      await openRepo(snapshot.repoPath);
    } catch (e) {
      useJustGitStore.setState({
        errorBanner: t("hub.pickerError", { detail: String(e) }),
      });
    } finally {
      setCloning(false);
    }
  };

  const handleInit = async () => {
    setInitializing(true);
    try {
      const picked = await pickRepositoryFolder(t("hub.initPrompt"));
      if (picked) {
        await initRepository(picked);
        await openRepo(picked);
      }
    } catch (e) {
      useJustGitStore.setState({
        errorBanner: t("hub.initError", { detail: String(e) }),
      });
    } finally {
      setInitializing(false);
    }
  };

  return (
    <div className="relative flex-1 overflow-y-auto bg-canvas">
      {/* The native title bar is hidden on macOS, so this strip is the
          window's drag handle while no project is open. */}
      <div
        data-tauri-drag-region
        className="absolute inset-x-0 top-0 h-[34px]"
      />
      <button
        onClick={onOpenSettings}
        title={t("top.settings")}
        aria-label={t("top.settings")}
        className="absolute top-[3px] right-2 h-7 w-7 rounded-md flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface transition cursor-pointer"
      >
        <Settings className="w-3.5 h-3.5" />
      </button>

      <div className="flex flex-col items-center px-8 py-14">
        <div className="w-full max-w-3xl space-y-10">
          <div className="space-y-2">
            <h1 className="text-2xl font-semibold tracking-tight text-ink">
              {t("hub.title")}
            </h1>
            <p className="text-sm text-ink-muted max-w-xl leading-relaxed">
              {t("hub.subtitle")}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => void handleBrowse()}
              className="h-10 px-4 rounded-lg bg-lane-0 hover:bg-sky-300 text-canvas font-semibold text-xs flex items-center gap-2 transition cursor-pointer"
            >
              <FolderOpen className="w-4 h-4" />
              <span>{t("hub.openFolder")}</span>
            </button>

            <button
              onClick={() => void handleInit()}
              disabled={initializing}
              title={t("hub.initTitle")}
              className="h-10 px-4 rounded-lg bg-surface border border-subtle hover:border-lane-0/60 hover:bg-elevated text-ink font-semibold text-xs flex items-center gap-2 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <FolderPlus className="w-4 h-4" />
              <span>{t("hub.init")}</span>
            </button>

            <button
              onClick={() => setCloneOpen(true)}
              title={t("hub.cloneTitle")}
              className="h-10 px-4 rounded-lg bg-surface border border-subtle hover:border-lane-0/60 hover:bg-elevated text-ink font-semibold text-xs flex items-center gap-2 transition cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>{t("hub.clone")}</span>
            </button>

            <div className="flex-1 min-w-[260px] flex items-center bg-surface border border-subtle rounded-lg overflow-hidden focus-within:border-lane-0">
              <input
                value={manualPath}
                onChange={(e) => setManualPath(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && manualPath.trim()) {
                    void openRepo(manualPath.trim());
                  }
                }}
                placeholder={t("hub.pathPlaceholder")}
                className="flex-1 bg-transparent px-3 h-10 text-xs text-ink placeholder:text-ink-dim outline-none font-mono"
              />
              <button
                onClick={() => manualPath.trim() && void openRepo(manualPath.trim())}
                disabled={!manualPath.trim()}
                className="h-10 px-3 text-xs text-ink hover:bg-elevated disabled:opacity-30 flex items-center gap-1 border-l border-subtle cursor-pointer"
              >
                <span>{t("hub.enter")}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between border-b border-subtle pb-2">
              <h2 className="text-xs font-medium text-ink-muted flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                <span>{t("hub.recentTitle", { count: recentProjects.length })}</span>
              </h2>
            </div>

            {recentProjects.length === 0 ? (
              <div className="py-12 border border-dashed border-subtle rounded-lg text-center space-y-2">
                <FolderGit2 className="w-7 h-7 text-ink-dim mx-auto" />
                <p className="text-xs text-ink-muted">{t("hub.empty")}</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {recentProjects.map((proj) => (
                  <div
                    key={proj.path}
                    onClick={() => void openRepo(proj.path)}
                    className="group p-4 rounded-lg bg-surface border border-subtle hover:border-lane-0/60 hover:bg-elevated/60 cursor-pointer transition flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <FolderGit2 className="w-4 h-4 text-lane-0 shrink-0" />
                        <span className="font-medium text-sm text-ink truncate">
                          {proj.name}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-ink-dim truncate">
                        {proj.path}
                      </div>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        removeRecentProject(proj.path);
                      }}
                      title={t("hub.removeRecent")}
                      aria-label={t("hub.removeAria", { name: proj.name })}
                      className="opacity-0 group-hover:opacity-100 p-1 rounded hover:bg-subtle text-ink-muted hover:text-danger cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
          {cloneOpen && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-surface border border-subtle rounded-md max-w-lg w-full p-5 space-y-3 shadow-2xl">
            <h3 className="text-sm font-semibold text-ink">
              {t("hub.cloneTitle")}
            </h3>
            <input
              value={cloneUrl}
              onChange={(e) => setCloneUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleClone();
              }}
              placeholder={t("hub.cloneUrlPlaceholder")}
              data-testid="clone-url"
              autoFocus
              className="w-full h-9 bg-canvas border border-subtle focus:border-lane-0 rounded-md px-2.5 text-xs text-ink font-mono placeholder:text-ink-dim outline-none"
            />
            <div className="flex items-center gap-2">
              <button
                onClick={() => void handlePickCloneDir()}
                className="h-8 px-3 rounded-md bg-elevated hover:bg-subtle border border-subtle text-xs text-ink flex items-center gap-1.5 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>{t("hub.clonePickFolder")}</span>
              </button>
              {cloneDir && (
                <span
                  data-testid="clone-target"
                  className="text-[11px] font-mono text-ink-dim truncate"
                  title={cloneDir}
                >
                  {t("hub.cloneTargetNote", {
                    path: `${cloneDir}/${cloneUrl
                      .trim()
                      .replace(/\/+$/, "")
                      .split(/[/:]/)
                      .pop()
                      ?.replace(/\.git$/, "") ?? ""}`,
                  })}
                </span>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setCloneOpen(false)}
                className="px-3 h-7 rounded-[2px] text-xs bg-elevated hover:bg-subtle text-ink-muted hover:text-ink border border-subtle cursor-pointer"
              >
                {t("common.cancel")}
              </button>
              <button
                onClick={() => void handleClone()}
                disabled={!cloneUrl.trim() || !cloneDir.trim() || cloning}
                data-testid="clone-submit"
                className="px-3 h-7 rounded-[2px] text-xs bg-accent hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium cursor-pointer"
              >
                {cloning ? t("hub.cloning") : t("hub.cloneSubmit")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}