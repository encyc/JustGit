import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Terminal as XTerm, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { ChevronDown, Plus, Terminal, Trash2, X } from "lucide-react";
import {
  terminalKill,
  terminalResize,
  terminalSpawn,
  terminalWrite,
} from "../api/tauri";
import { useJustGitStore } from "../store/useJustGitStore";
import { useI18n } from "../i18n/useI18n";

interface TerminalTab {
  id: string;
  title: string;
  cwd: string;
  exited?: boolean;
}

interface TerminalDataEvent {
  sessionId: string;
  data: string;
}

interface TerminalExitEvent {
  sessionId: string;
}

const HEIGHT_KEY = "justgit:terminal-height";
const DEFAULT_HEIGHT = 260;
const MIN_HEIGHT = 140;
const MAX_HEIGHT = 600;

function loadHeight(): number {
  try {
    const raw = globalThis.localStorage?.getItem(HEIGHT_KEY);
    const n = raw ? Number(raw) : NaN;
    if (Number.isFinite(n) && n >= MIN_HEIGHT && n <= MAX_HEIGHT) return n;
  } catch {
    // ignore storage errors
  }
  return DEFAULT_HEIGHT;
}

function saveHeight(h: number) {
  try {
    globalThis.localStorage?.setItem(HEIGHT_KEY, String(Math.round(h)));
  } catch {
    // ignore storage errors
  }
}

function shortPath(p: string): string {
  const cleaned = p.replace(/[\\/]+$/, "");
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return cleaned || "/";
  return `…/${parts.slice(-2).join("/")}`;
}

function resolveTheme(mode: string): ITheme {
  const isLight =
    mode === "light" ||
    (mode === "system" &&
      typeof document !== "undefined" &&
      document.documentElement.dataset.theme === "light");

  if (isLight) {
    return {
      background: "#ffffff",
      foreground: "#171923",
      cursor: "#4f46e5",
      cursorAccent: "#ffffff",
      selectionBackground: "rgba(79, 70, 229, 0.18)",
      black: "#171923",
      red: "#dc2626",
      green: "#059669",
      yellow: "#d97706",
      blue: "#2563eb",
      magenta: "#7c3aed",
      cyan: "#0284c7",
      white: "#5a6275",
      brightBlack: "#8b93a5",
      brightRed: "#ef4444",
      brightGreen: "#10b981",
      brightYellow: "#f59e0b",
      brightBlue: "#3b82f6",
      brightMagenta: "#8b5cf6",
      brightCyan: "#06b6d4",
      brightWhite: "#171923",
    };
  }

  return {
    background: "#14171e",
    foreground: "#e6e8ee",
    cursor: "#5e6ad2",
    cursorAccent: "#14171e",
    selectionBackground: "rgba(94, 106, 210, 0.32)",
    black: "#1c202a",
    red: "#f87171",
    green: "#34d399",
    yellow: "#fbbf24",
    blue: "#60a5fa",
    magenta: "#a78bfa",
    cyan: "#38bdf8",
    white: "#cbd5e1",
    brightBlack: "#64748b",
    brightRed: "#fca5a5",
    brightGreen: "#6ee7b7",
    brightYellow: "#fde68a",
    brightBlue: "#93c5fd",
    brightMagenta: "#c4b5fd",
    brightCyan: "#7dd3fc",
    brightWhite: "#f8fafc",
  };
}

/** Single native xterm.js + PTY instance. Kept mounted while hidden so shell state persists. */
function TerminalPane({
  tab,
  visible,
  themeMode,
  clearSignal,
  onExited,
}: {
  tab: TerminalTab;
  visible: boolean;
  themeMode: string;
  clearSignal: number;
  onExited: (tabId: string) => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const sessionIdRef = useRef<string | null>(null);

  // Sync theme changes live
  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = resolveTheme(themeMode);
    }
  }, [themeMode]);

  // Clear scrollback when user clicks the clear button
  useEffect(() => {
    if (clearSignal > 0) {
      termRef.current?.clear();
    }
  }, [clearSignal]);

  // Refit and focus whenever this pane becomes visible
  useEffect(() => {
    if (!visible) return;
    const id = requestAnimationFrame(() => {
      const fit = fitRef.current;
      const term = termRef.current;
      if (fit && term) {
        try {
          fit.fit();
          if (sessionIdRef.current) {
            void terminalResize(sessionIdRef.current, term.cols, term.rows);
          }
        } catch {
          // ignore layout glitches during transition
        }
        term.focus();
      }
    });
    return () => cancelAnimationFrame(id);
  }, [visible]);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    let disposed = false;
    let unlistenData: (() => void) | undefined;
    let unlistenExit: (() => void) | undefined;

    const term = new XTerm({
      cursorBlink: true,
      cursorStyle: "bar",
      fontFamily:
        '"SF Mono", "JetBrains Mono", Menlo, Monaco, Consolas, "Liberation Mono", monospace',
      fontSize: 12.5,
      lineHeight: 1.35,
      scrollback: 5000,
      theme: resolveTheme(themeMode),
      allowProposedApi: true,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(container);

    termRef.current = term;
    fitRef.current = fit;

    try {
      fit.fit();
    } catch {
      // ignore initial fit if container is zero-sized
    }

    const dataDisp = term.onData((data) => {
      if (sessionIdRef.current) {
        void terminalWrite(sessionIdRef.current, data);
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      if (disposed || container.offsetWidth === 0 || container.offsetHeight === 0) {
        return;
      }
      try {
        fit.fit();
        if (sessionIdRef.current) {
          void terminalResize(sessionIdRef.current, term.cols, term.rows);
        }
      } catch {
        // ignore
      }
    });
    resizeObserver.observe(container);

    const init = async () => {
      try {
        unlistenData = await listen<TerminalDataEvent>(
          "terminal-data",
          (ev) => {
            if (ev.payload?.sessionId === sessionIdRef.current) {
              term.write(ev.payload.data);
            }
          }
        );
        unlistenExit = await listen<TerminalExitEvent>(
          "terminal-exit",
          (ev) => {
            if (ev.payload?.sessionId === sessionIdRef.current) {
              sessionIdRef.current = null;
              term.writeln("\r\n\x1b[90m[process exited]\x1b[0m");
              onExited(tab.id);
            }
          }
        );

        const sid = await terminalSpawn(
          tab.cwd || null,
          Math.max(term.cols || 80, 20),
          Math.max(term.rows || 14, 6)
        );
        if (disposed) {
          void terminalKill(sid);
          return;
        }
        sessionIdRef.current = sid;
        // Fit once more after spawn so initial prompt width matches exactly
        try {
          fit.fit();
          void terminalResize(sid, term.cols, term.rows);
        } catch {
          // ignore
        }
        term.focus();
      } catch (e) {
        if (!disposed) {
          term.writeln(
            `\x1b[31mFailed to start terminal: ${String(e)}\x1b[0m`
          );
        }
      }
    };

    void init();

    return () => {
      disposed = true;
      resizeObserver.disconnect();
      dataDisp.dispose();
      unlistenData?.();
      unlistenExit?.();
      const sid = sessionIdRef.current;
      sessionIdRef.current = null;
      if (sid) void terminalKill(sid);
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
    // Intentionally spawn once per tab lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.id]);

  return (
    <div
      ref={hostRef}
      data-testid="terminal-xterm-host"
      className={visible ? "w-full h-full px-2.5 py-2 overflow-hidden" : "hidden"}
      onClick={() => termRef.current?.focus()}
    />
  );
}

export function TerminalPanel({ hidden = false }: { hidden?: boolean }) {
  const { activeWorktreePath, repoPath, settings, setTerminalOpen } =
    useJustGitStore();
  const { t } = useI18n();
  const baseCwd = activeWorktreePath ?? repoPath ?? "";

  const nextIndexRef = useRef(1);
  const [tabs, setTabs] = useState<TerminalTab[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [clearSignals, setClearSignals] = useState<Record<string, number>>({});
  const [height, setHeight] = useState<number>(loadHeight);
  const [dragging, setDragging] = useState(false);

  // Lazily create the first tab the first time the user opens the terminal.
  useEffect(() => {
    if (!hidden && tabs.length === 0) {
      const idx = nextIndexRef.current++;
      const first: TerminalTab = {
        id: crypto.randomUUID(),
        title: `Terminal ${idx}`,
        cwd: baseCwd,
      };
      setTabs([first]);
      setActiveId(first.id);
    }
  }, [hidden, tabs.length, baseCwd]);

  const activeTab = tabs.find((item) => item.id === activeId) ?? tabs[0] ?? null;

  const handleAddTab = () => {
    const idx = nextIndexRef.current++;
    const created: TerminalTab = {
      id: crypto.randomUUID(),
      title: `Terminal ${idx}`,
      cwd: baseCwd,
    };
    setTabs((prev) => [...prev, created]);
    setActiveId(created.id);
  };

  const handleCloseTab = (id: string) => {
    setTabs((prev) => {
      const idx = prev.findIndex((item) => item.id === id);
      const next = prev.filter((item) => item.id !== id);
      if (next.length === 0) {
        nextIndexRef.current = 1;
        setActiveId(null);
        setTerminalOpen(false);
        return [];
      }
      if (id === activeId) {
        const fallback = next[Math.max(0, idx - 1)] ?? next[0];
        setActiveId(fallback.id);
      }
      return next;
    });
  };

  const handleExited = useCallback((tabId: string) => {
    setTabs((prev) =>
      prev.map((item) => (item.id === tabId ? { ...item, exited: true } : item))
    );
  }, []);

  const onStartDrag = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const startY = e.clientY;
      const startH = height;
      let latest = startH;
      setDragging(true);
      document.body.classList.add("is-resizing-row");

      const onMove = (ev: PointerEvent) => {
        const delta = startY - ev.clientY;
        latest = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, startH + delta));
        setHeight(latest);
      };

      const onUp = () => {
        setDragging(false);
        document.body.classList.remove("is-resizing-row");
        saveHeight(latest);
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    [height]
  );

  // Never render anything until the user opens the terminal at least once.
  if (tabs.length === 0) return null;

  return (
    <section
      data-testid="terminal-panel"
      style={hidden ? undefined : { height }}
      className={hidden ? "hidden" : "shrink-0 flex flex-col min-h-0"}
    >
      {/* Top resize handle */}
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize terminal"
        onPointerDown={onStartDrag}
        onDoubleClick={() => {
          setHeight(DEFAULT_HEIGHT);
          saveHeight(DEFAULT_HEIGHT);
        }}
        className="group h-[8px] shrink-0 flex items-center justify-center cursor-row-resize select-none"
      >
        <div
          className={`h-[2px] w-12 rounded-full transition-colors ${
            dragging
              ? "bg-accent w-20"
              : "bg-subtle group-hover:bg-accent/70 group-hover:w-16"
          }`}
        />
      </div>

      {/* Floating native terminal island */}
      <div className="linear-island flex-1 min-h-0 rounded-[10px] flex flex-col overflow-hidden">
        {/* Multi-tab header bar */}
        <div className="h-[38px] px-2.5 bg-surface/60 border-b border-subtle flex items-center justify-between gap-2 shrink-0 select-none">
          <div className="flex items-center gap-1 min-w-0 flex-1 overflow-x-auto">
            {tabs.map((tab) => {
              const isActive = tab.id === activeTab?.id;
              return (
                <div
                  key={tab.id}
                  role="tab"
                  aria-selected={isActive}
                  data-testid="terminal-tab"
                  onClick={() => setActiveId(tab.id)}
                  title={tab.cwd}
                  className={`group h-[26px] pl-2.5 pr-1 rounded-[6px] flex items-center gap-1.5 text-[12px] font-medium cursor-pointer border transition shrink-0 ${
                    isActive
                      ? "bg-elevated border-strong/80 text-ink shadow-xs"
                      : "bg-transparent border-transparent text-ink-muted hover:text-ink hover:bg-elevated/55"
                  }`}
                >
                  <Terminal
                    className={`w-3.5 h-3.5 shrink-0 ${
                      tab.exited ? "text-ink-dim" : "text-accent"
                    }`}
                  />
                  <span className="truncate max-w-[120px]">{tab.title}</span>
                  <button
                    type="button"
                    aria-label={`${t("terminal.close")} ${tab.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleCloseTab(tab.id);
                    }}
                    className={`p-0.5 rounded-[4px] text-ink-dim hover:text-ink hover:bg-canvas transition cursor-pointer ${
                      isActive ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                    }`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
            <button
              type="button"
              data-testid="terminal-add-tab"
              onClick={handleAddTab}
              title="New Terminal"
              aria-label="New Terminal"
              className="h-[26px] w-[26px] rounded-[6px] flex items-center justify-center text-ink-muted hover:text-ink hover:bg-elevated border border-transparent hover:border-subtle transition cursor-pointer shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {activeTab?.cwd && (
              <span
                title={activeTab.cwd}
                className="hidden sm:inline text-[11px] font-mono text-ink-dim truncate max-w-[180px]"
              >
                {shortPath(activeTab.cwd)}
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                if (!activeTab) return;
                setClearSignals((prev) => ({
                  ...prev,
                  [activeTab.id]: (prev[activeTab.id] ?? 0) + 1,
                }));
              }}
              title={t("terminal.clear")}
              aria-label={t("terminal.clear")}
              className="h-[26px] w-[26px] rounded-[6px] flex items-center justify-center text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setTerminalOpen(false)}
              title={t("terminal.close")}
              aria-label={t("terminal.close")}
              className="h-[26px] w-[26px] rounded-[6px] flex items-center justify-center text-ink-muted hover:text-ink hover:bg-elevated cursor-pointer transition"
            >
              <ChevronDown className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Native xterm.js canvas area — all tabs stay mounted so PTY sessions persist */}
        <div className="flex-1 min-h-0 bg-canvas relative overflow-hidden">
          {tabs.map((tab) => (
            <TerminalPane
              key={tab.id}
              tab={tab}
              visible={!hidden && tab.id === activeTab?.id}
              themeMode={settings.global.theme}
              clearSignal={clearSignals[tab.id] ?? 0}
              onExited={handleExited}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
