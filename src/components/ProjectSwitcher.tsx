import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronsUpDown,
  FolderGit2,
  FolderOpen,
  LayoutGrid,
} from "lucide-react";
import { pickRepositoryFolder } from "../api/tauri";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";
import { baseName } from "../utils/paths";
import type { ProjectRecord } from "../types/git";

const ITEM_CLASS =
  "w-full px-2.5 py-1.5 flex items-start gap-2 text-left cursor-pointer text-ink hover:bg-[var(--sel-bg)] hover:text-[var(--sel-fg)]";

export function ProjectSwitcher() {
  const { repoPath, recentProjects, openRepo, goHomeProjects } =
    useJustGitStore();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const current: ProjectRecord | null = repoPath
    ? { path: repoPath, name: baseName(repoPath), lastOpenedAt: "" }
    : null;
  const projects =
    current && !recentProjects.some((p) => p.path === current.path)
      ? [current, ...recentProjects]
      : recentProjects;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        triggerRef.current?.focus();
        setOpen(false);
      } else if (e.key === "ArrowDown" && e.target === triggerRef.current) {
        e.preventDefault();
        menuRef.current
          ?.querySelector<HTMLButtonElement>('[role="menuitemradio"]')
          ?.focus();
      }
    };
    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const choose = (action: () => void) => {
    triggerRef.current?.focus();
    setOpen(false);
    action();
  };

  const openOther = () => {
    void (async () => {
      try {
        const picked = await pickRepositoryFolder();
        if (picked) await openRepo(picked);
      } catch (e) {
        useJustGitStore.setState({
          errorBanner: t("hub.pickerError", { detail: String(e) }),
        });
      }
    })();
  };

  return (
    <div
      ref={rootRef}
      data-testid="project-switcher"
      className="relative shrink min-w-0 max-w-[200px]"
    >
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        title={t("project.currentTitle", { name: current?.name ?? "" })}
        onClick={() => setOpen((v) => !v)}
        className="h-[30px] max-w-full px-2.5 rounded-[7px] bg-elevated/75 border border-subtle hover:bg-elevated hover:border-strong flex items-center gap-1.5 text-[12.5px] font-medium text-ink transition cursor-pointer"
      >
        <FolderGit2 className="w-3.5 h-3.5 shrink-0 text-lane-0" />
        <span className="truncate">{current?.name ?? t("project.none")}</span>
        <ChevronsUpDown className="w-3 h-3 shrink-0 text-ink-dim" />
      </button>

      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={t("project.switcher")}
          data-testid="project-switcher-menu"
          data-tauri-drag-region="false"
          className="linear-popover absolute left-0 top-[calc(100%+6px)] z-[100] w-[300px] max-h-[60vh] overflow-y-auto py-1.5 rounded-[10px] text-[12px] text-ink select-none"
        >
          <div className="px-2.5 pt-1 pb-1 text-[11px] text-ink-dim">
            {t("project.recent")}
          </div>
          {projects.length === 0 && (
            <div className="px-2.5 py-1.5 text-ink-dim">
              {t("project.noRecents")}
            </div>
          )}
          {projects.map((proj) => {
            const isCurrent = proj.path === current?.path;
            return (
              <button
                key={proj.path}
                type="button"
                role="menuitemradio"
                aria-checked={isCurrent}
                onClick={() =>
                  choose(() => {
                    if (!isCurrent) void openRepo(proj.path);
                  })
                }
                className={ITEM_CLASS}
              >
                <span className="w-3.5 shrink-0 pt-0.5 flex items-center justify-center">
                  {isCurrent && <Check className="w-3.5 h-3.5 text-lane-0" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    {proj.name}
                  </span>
                  <span className="block truncate font-mono text-[11px] text-ink-dim">
                    {proj.path}
                  </span>
                </span>
              </button>
            );
          })}

          <div className="my-1 h-px bg-subtle" role="separator" />
          <button
            type="button"
            role="menuitem"
            onClick={() => choose(openOther)}
            className={ITEM_CLASS}
          >
            <span className="w-3.5 shrink-0 pt-0.5 flex items-center justify-center">
              <FolderOpen className="w-3.5 h-3.5" />
            </span>
            <span className="flex-1 truncate">{t("project.openOther")}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => choose(goHomeProjects)}
            className={ITEM_CLASS}
          >
            <span className="w-3.5 shrink-0 pt-0.5 flex items-center justify-center">
              <LayoutGrid className="w-3.5 h-3.5" />
            </span>
            <span className="flex-1 truncate">{t("project.allProjects")}</span>
          </button>
        </div>
      )}
    </div>
  );
}
