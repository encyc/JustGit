import { CornerDownLeft, Search } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  type CommandEntry,
  entryShortcut,
  type PaletteCollections,
  parsePaletteQuery,
  searchEntries,
} from "../commands/model";
import { useI18n } from "../i18n/useI18n";

export interface CommandPaletteProps {
  collections: PaletteCollections;
  onClose: (restoreFocus?: boolean) => void;
  onRun: (entry: CommandEntry) => void | Promise<void>;
}

export function CommandPalette({ collections, onClose, onRun }: CommandPaletteProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef(true);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const current = document.activeElement;
    openerRef.current = current instanceof HTMLElement ? current : null;
    restoreFocusRef.current = true;
    inputRef.current?.focus();
    return () => {
      if (restoreFocusRef.current) openerRef.current?.focus();
    };
  }, []);

  const parsed = parsePaletteQuery(query);
  const source = collections[parsed.mode];
  const results = useMemo(() => searchEntries(source, parsed.text), [source, parsed.text]);
  useEffect(() => {
    setSelected(0);
  }, [parsed.mode, parsed.text]);

  const enabled = results.filter((entry) => !entry.disabledReason);
  const selectedIndex = Math.min(selected, Math.max(enabled.length - 1, 0));
  const activeEntry = enabled[selectedIndex] ?? null;

  const close = (restoreFocus: boolean) => {
    restoreFocusRef.current = restoreFocus;
    onClose(restoreFocus);
  };

  const execute = (entry: CommandEntry) => {
    if (entry.disabledReason) return;
    restoreFocusRef.current = false;
    onRun(entry);
    onClose(false);
  };

  const move = (delta: number) => {
    if (enabled.length === 0) return;
    setSelected((selectedIndex + delta + enabled.length) % enabled.length);
  };

  const onInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      move(1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      move(-1);
    } else if (event.key === "PageDown") {
      event.preventDefault();
      move(6);
    } else if (event.key === "PageUp") {
      event.preventDefault();
      move(-6);
    } else if (event.key === "Home") {
      event.preventDefault();
      setSelected(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setSelected(Math.max(enabled.length - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (activeEntry) execute(activeEntry);
    }
  };

  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>(
        "input:not(:disabled), button:not(:disabled)",
      ) ?? [],
    );
    if (focusable.length === 0) return;
    const currentIndex = focusable.indexOf(document.activeElement as HTMLElement);
    const nextIndex = event.shiftKey
      ? currentIndex <= 0
        ? focusable.length - 1
        : currentIndex - 1
      : currentIndex === focusable.length - 1
        ? 0
        : currentIndex + 1;
    event.preventDefault();
    focusable[nextIndex]?.focus();
  };

  if (typeof document === "undefined") return null;

  const showGroups = parsed.text.length === 0;
  const rows: ReactNode[] = [];
  let groupBefore: string | null = null;
  let enabledIndex = 0;
  for (const entry of results) {
    const rowIndex = entry.disabledReason ? -1 : enabledIndex++;
    if (showGroups && entry.group !== groupBefore) {
      groupBefore = entry.group;
      rows.push(
        <div
          key={`group-${entry.group}`}
          className="px-3 pt-2.5 pb-1 text-[10.5px] font-medium tracking-wide text-ink-dim"
        >
          {entry.group}
        </div>,
      );
    }
    const shortcut = entryShortcut(entry);
    const isSelected = rowIndex === selectedIndex;
    rows.push(
      <button
        key={entry.id}
        id={`palette-item-${entry.id}`}
        type="button"
        role="option"
        aria-selected={isSelected}
        aria-disabled={!!entry.disabledReason}
        disabled={!!entry.disabledReason}
        data-testid={`palette-item-${entry.id}`}
        onMouseEnter={() => {
          if (rowIndex >= 0) setSelected(rowIndex);
        }}
        onClick={() => execute(entry)}
        className={`w-full min-w-0 px-3 py-2 flex items-center gap-3 text-left transition ${
          entry.disabledReason
            ? "cursor-not-allowed opacity-65"
            : isSelected
              ? "bg-[var(--sel-bg)] text-[var(--sel-fg)] cursor-pointer"
              : "text-ink hover:bg-elevated cursor-pointer"
        }`}
      >
        <span
          className={`w-6 h-6 rounded-[6px] shrink-0 flex items-center justify-center border border-subtle text-[11px] font-mono ${
            isSelected ? "bg-accent/20 text-accent border-accent/40" : "bg-elevated text-ink-dim"
          }`}
          aria-hidden="true"
        >
          {isSelected ? <CornerDownLeft className="w-3 h-3" /> : "›"}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium">{entry.label}</span>
          {entry.detail && (
            <span className="block truncate text-[11px] text-ink-muted mt-0.5">{entry.detail}</span>
          )}
          {entry.disabledReason && (
            <span className="block truncate text-[11px] text-wip mt-0.5">
              {t("palette.unavailable")}：{entry.disabledReason}
            </span>
          )}
        </span>
        {shortcut && !entry.disabledReason && (
          <kbd className="shrink-0 h-5 px-1.5 rounded-[5px] border border-subtle bg-canvas text-[10.5px] font-mono text-ink-muted flex items-center">
            {shortcut}
          </kbd>
        )}
      </button>,
    );
  }

  return createPortal(
    <div
      data-testid="command-palette-backdrop"
      className="fixed inset-0 z-[200] bg-black/45 backdrop-blur-[2px] flex items-start justify-center p-4 pt-[14vh]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close(true);
      }}
    >
      <div
        ref={dialogRef}
        data-testid="command-palette"
        role="dialog"
        aria-modal="true"
        aria-label={t("palette.title")}
        className="linear-popover w-[720px] max-w-[94vw] max-h-[72vh] rounded-[12px] flex flex-col overflow-hidden"
        onKeyDown={onDialogKeyDown}
      >
        <div className="px-4 pt-3.5 pb-2.5 border-b border-subtle shrink-0">
          <div className="flex items-center gap-2">
            <Search className="w-4 h-4 text-accent shrink-0" />
            <h2 className="text-[13px] font-semibold text-ink">{t("palette.title")}</h2>
            <span className="text-[12px] text-ink-dim truncate">{t("palette.modesHint")}</span>
          </div>
          <input
            ref={inputRef}
            data-testid="command-palette-input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onInputKeyDown}
            aria-label={t("palette.searchLabel")}
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-results"
            aria-activedescendant={activeEntry ? `palette-item-${activeEntry.id}` : undefined}
            placeholder={t("palette.placeholder")}
            spellCheck={false}
            autoComplete="off"
            className="mt-3 w-full h-10 px-3 rounded-[8px] bg-canvas border border-subtle focus:border-accent/70 text-[13px] text-ink placeholder:text-ink-dim outline-none"
          />
        </div>

        <div
          id="command-palette-results"
          role="listbox"
          aria-label={t("palette.searchLabel")}
          className="flex-1 min-h-0 overflow-y-auto py-1"
        >
          {results.length === 0 ? (
            <div
              data-testid="command-palette-empty"
              className="h-full min-h-[180px] px-6 flex flex-col items-center justify-center text-center gap-1.5"
            >
              <Search className="w-6 h-6 text-ink-dim" aria-hidden="true" />
              <div className="text-[13px] font-medium text-ink">{t("palette.noResultsTitle")}</div>
              <div className="text-[11.5px] text-ink-muted">{t("palette.noResultsHint")}</div>
            </div>
          ) : (
            rows
          )}
        </div>

        <div className="h-8 px-3 border-t border-subtle bg-surface/60 flex items-center justify-between gap-3 shrink-0 text-[10.5px] text-ink-dim">
          <span className="truncate">{t("palette.footer")}</span>
          <span className="shrink-0 tabular-nums">
            {t("palette.results", { count: results.length })}
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
