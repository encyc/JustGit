import { Keyboard, Search, X } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type CommandEntry, entryShortcut, searchEntries } from "../commands/model";
import { useI18n } from "../i18n/useI18n";

export interface ShortcutHelpProps {
  open: boolean;
  onClose: () => void;
  commands: CommandEntry[];
  showAllScopes: boolean;
  /** Which non-global context is active; defaults to the workspace. */
  workspaceOpen?: boolean;
}

export function ShortcutHelp({
  open,
  onClose,
  commands,
  showAllScopes,
  workspaceOpen = true,
}: ShortcutHelpProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const current = document.activeElement;
    previousFocusRef.current = current instanceof HTMLElement ? current : null;
    inputRef.current?.focus();
    return () => {
      previousFocusRef.current?.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const activeScope = workspaceOpen ? "workspace" : "projects";
  const shortcuts = commands.filter((entry) => entry.binding);
  const scoped = shortcuts.filter(
    (entry) => showAllScopes || entry.scope === "global" || entry.scope === activeScope,
  );
  const filtered = useMemo(() => searchEntries(scoped, query), [scoped, query]);

  if (!open || typeof document === "undefined") return null;

  const rows: ReactNode[] = [];
  let lastGroup: string | null = null;
  let lastScope: string | null = null;
  for (const entry of filtered) {
    if (showAllScopes && entry.scope !== lastScope) {
      lastScope = entry.scope;
      lastGroup = null;
      rows.push(
        <div
          key={`scope-${entry.scope}`}
          className="px-4 pt-3 pb-1 text-[10.5px] uppercase tracking-wider text-ink-dim"
        >
          {entry.scope === "workspace"
            ? t("editor.workspaceTab")
            : entry.scope === "projects"
              ? t("project.allProjects")
              : t("help.titleAll")}
        </div>,
      );
    }
    if (entry.group !== lastGroup) {
      lastGroup = entry.group;
      rows.push(
        <div
          key={`group-${entry.group}`}
          className="px-4 pt-2.5 pb-1 text-[11px] font-medium text-ink-muted"
        >
          {entry.group}
        </div>,
      );
    }
    rows.push(
      <div
        key={entry.id}
        data-testid={`shortcut-row-${entry.id}`}
        className="px-4 py-2 flex items-center gap-4 border-t border-subtle/50"
      >
        <span className="min-w-0 flex-1">
          <span className="block text-[12.5px] text-ink truncate">{entry.label}</span>
          {entry.detail && (
            <span className="block text-[11px] text-ink-muted truncate mt-0.5">{entry.detail}</span>
          )}
        </span>
        <kbd className="shrink-0 min-w-[88px] h-6 px-2 rounded-[6px] border border-subtle bg-canvas text-[11px] font-mono text-ink flex items-center justify-center">
          {entryShortcut(entry)}
        </kbd>
      </div>,
    );
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[210] bg-black/45 backdrop-blur-[2px] flex items-start justify-center p-4 pt-[12vh]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        data-testid="shortcut-help"
        role="dialog"
        aria-modal="true"
        aria-label={t(showAllScopes ? "help.titleAll" : "help.title")}
        className="linear-popover w-[620px] max-w-[94vw] max-h-[72vh] rounded-[12px] flex flex-col overflow-hidden"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onClose();
          }
        }}
      >
        <div className="px-4 pt-3.5 pb-3 border-b border-subtle shrink-0">
          <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-accent" aria-hidden="true" />
            <h2 className="text-[13px] font-semibold text-ink flex-1">
              {t(showAllScopes ? "help.titleAll" : "help.title")}
            </h2>
            <button
              type="button"
              aria-label={t("common.close")}
              onClick={onClose}
              className="w-6 h-6 rounded-[6px] flex items-center justify-center text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="mt-1 text-[11.5px] text-ink-muted">
            {t(showAllScopes ? "help.subtitleAll" : "help.subtitle")}
          </p>
          <div className="relative mt-3">
            <Search
              className="w-3.5 h-3.5 text-ink-dim absolute left-2.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              data-testid="shortcut-help-input"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={t("help.searchLabel")}
              placeholder={t("help.placeholder")}
              spellCheck={false}
              autoComplete="off"
              className="w-full h-9 pl-8 pr-3 rounded-[8px] bg-canvas border border-subtle focus:border-accent/70 text-[12.5px] text-ink placeholder:text-ink-dim outline-none"
            />
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto pb-2">
          {filtered.length === 0 ? (
            <div
              data-testid="shortcut-help-empty"
              className="px-4 py-12 text-center text-[12px] text-ink-muted"
            >
              {t("help.noResults")}
            </div>
          ) : (
            rows
          )}
        </div>

        <div className="h-8 px-3 border-t border-subtle bg-surface/60 flex items-center justify-between text-[10.5px] text-ink-dim shrink-0">
          <span>{t("help.contextHint")}</span>
          <span className="tabular-nums">{t("palette.results", { count: filtered.length })}</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
