import { create } from "zustand";
import * as api from "../api/tauri";
import * as updaterApi from "../api/updater";
import type { UpdateInfo } from "../api/updater";
import { formatApiError, pickMessage } from "../i18n";
import { baseName } from "../utils/paths";
import { defaultTargetFor } from "../workspace/intent";
import type {
  CherryPickCommitState,
  CommandLogEntry,
  ExecutionSnapshot,
  GitOperation,
  GitVersion,
  GlobalSettings,
  InspectorTarget,
  Message,
  PlanOutcome,
  ProjectRecord,
  ProjectSettings,
  RepoSnapshot,
  SelectedDiffFile,
  Settings,
  SimulationResult,
} from "../types/git";

export type AppView = "projects" | "workspace";

export interface PaneWidthPreset {
  /** Width limits, in the unit below. */
  min: number;
  max: number;
  default: number;
  /** "fraction" widths are a share of the pane's container, so they survive resizes. */
  unit: "px" | "fraction";
  /** What the other panes of the container keep, in the same unit. */
  room: number;
}

/** Sizing of every resizable pane; the chosen width is remembered per id. */
export const PANE_WIDTHS = {
  sidebar: { min: 300, max: 720, default: 380, unit: "px", room: 480 },
  plan: { min: 240, max: 560, default: 320, unit: "px", room: 480 },
  preview: { min: 220, max: 720, default: 360, unit: "px", room: 280 },
  prFiles: { min: 150, max: 480, default: 220, unit: "px", room: 320 },
  conflictFiles: { min: 160, max: 480, default: 224, unit: "px", room: 360 },
  conflictBase: {
    min: 0.15,
    max: 0.6,
    default: 1 / 3,
    unit: "fraction",
    room: 0.15,
  },
  conflictCurrent: {
    min: 0.15,
    max: 0.6,
    default: 1 / 3,
    unit: "fraction",
    room: 0.15,
  },
} satisfies Record<string, PaneWidthPreset>;

export type PaneId = keyof typeof PANE_WIDTHS;
export type PaneWidths = Record<PaneId, number>;

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  global: {
    theme: "system",
    locale: "zh-CN",
    diffViewMode: "inline",
    diffScope: "diff",
    fetchPrune: false,
    pullMode: "merge" as const,
    pushSetUpstream: true,
    stashIncludeUntracked: true,
    cliLogLimit: 100,
    openLogOnApply: false,
  },
  projects: {},
};

export function projectSettingsFor(
  settings: Settings,
  commonDir?: string | null
): ProjectSettings {
  if (!commonDir) return { worktreeRoot: ".worktrees" };
  return settings.projects[commonDir] ?? { worktreeRoot: ".worktrees" };
}

const STORAGE_KEY = "justgit:recent-projects";
const SIDEBAR_KEY = "justgit:sidebar-open";
const PANE_WIDTHS_KEY = "justgit:pane-widths";

function loadRecentProjects(): ProjectRecord[] {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveRecentProjects(list: ProjectRecord[]) {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, 12)));
  } catch {
    // ignore storage errors in test environments
  }
}

function isApiError(value: unknown, code: string): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { code?: unknown }).code === code
  );
}

function loadSidebarOpen(): boolean {
  try {
    return globalThis.localStorage?.getItem(SIDEBAR_KEY) !== "0";
  } catch {
    return true;
  }
}

function saveSidebarOpen(open: boolean) {
  try {
    globalThis.localStorage?.setItem(SIDEBAR_KEY, open ? "1" : "0");
  } catch {
    // ignore storage errors in test environments
  }
}

function clampPaneWidth(id: PaneId, width: number): number {
  const { min, max, unit } = PANE_WIDTHS[id];
  const clamped = Math.min(max, Math.max(min, width));
  return unit === "px" ? Math.round(clamped) : Number(clamped.toFixed(4));
}

const PANE_IDS = Object.keys(PANE_WIDTHS) as PaneId[];

export function defaultPaneWidths(): PaneWidths {
  const widths = {} as PaneWidths;
  for (const id of PANE_IDS) widths[id] = PANE_WIDTHS[id].default;
  return widths;
}

function loadPaneWidths(): PaneWidths {
  const widths = defaultPaneWidths();
  try {
    const saved: Partial<Record<PaneId, unknown>> =
      JSON.parse(globalThis.localStorage?.getItem(PANE_WIDTHS_KEY) ?? "{}") ?? {};
    for (const id of PANE_IDS) {
      const value = saved[id];
      if (typeof value === "number" && Number.isFinite(value)) {
        widths[id] = clampPaneWidth(id, value);
      }
    }
  } catch {
    // ignore storage errors in test environments
  }
  return widths;
}

function savePaneWidths(widths: PaneWidths) {
  try {
    globalThis.localStorage?.setItem(PANE_WIDTHS_KEY, JSON.stringify(widths));
  } catch {
    // ignore storage errors in test environments
  }
}

export type UpdatePhase =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "downloaded"
  | "upToDate"
  | "error";

interface JustGitState {
  gitVersion: GitVersion | null;
  gitVersionError: string | null;
  settings: Settings;
  activeView: AppView;
  recentProjects: ProjectRecord[];
  repoPath: string | null;
  activeWorktreePath: string | null;
  selectedTarget: InspectorTarget;
  selectedFile: SelectedDiffFile | null;
  diffTabs: SelectedDiffFile[];
  focusedBranch: string | null;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
  paneWidths: PaneWidths;
  setPaneWidth: (id: PaneId, width: number) => void;
  planSidebarOpen: boolean;
  terminalOpen: boolean;
  setTerminalOpen: (open: boolean) => void;
  snapshot: RepoSnapshot | null;
  /** Monotonic version of the snapshot; hashes of file content are not enough
   * to tell that an external edit happened without changing HEAD. */
  repoRevision: number;
  planQueue: GitOperation[];
  simulation: SimulationResult | null;
  simulating: boolean;
  execution: ExecutionSnapshot | null;
  cliLogs: CommandLogEntry[];
  cliLogExpanded: boolean;
  setCliLogExpanded: (expanded: boolean) => void;
  staleWarning: string | null;
  errorBanner: string | null;
  toast: Message | null;
  /** Outcome of the last completed cherry-pick step, shown in a result dialog. */
  cherryPickResult: {
    target: string | null;
    commits: CherryPickCommitState[];
  } | null;
  dismissCherryPickResult: () => void;

  checkVersion: () => Promise<void>;
  loadSettings: () => Promise<void>;
  updateGlobalSettings: (patch: Partial<GlobalSettings>) => Promise<boolean>;
  updateProjectSettings: (
    projectKey: string,
    patch: Partial<ProjectSettings>
  ) => Promise<boolean>;
  resetGlobalSettings: () => Promise<boolean>;
  goHomeProjects: () => void;
  openRepo: (repoPath: string) => Promise<void>;
  removeRecentProject: (repoPath: string) => void;
  refreshRepo: (changedPaths?: string[]) => Promise<void>;
  setActiveWorktree: (path: string) => Promise<void>;
  selectTarget: (target: InspectorTarget) => void;
  selectFile: (file: SelectedDiffFile | null) => void;
  closeDiffTab: (file: SelectedDiffFile) => void;
  setFocusedBranch: (branch: string | null) => void;
  setPlanSidebarOpen: (open: boolean) => void;
  addOperation: (op: GitOperation) => void;
  prependOperations: (ops: GitOperation[]) => void;
  removeOperation: (id: string) => void;
  reorderOperation: (index: number, direction: -1 | 1) => void;
  clearPlan: () => void;
  runSimulation: () => Promise<void>;
  applyPlan: () => Promise<void>;
  executeNow: (op: GitOperation | GitOperation[]) => Promise<void>;
  continueAfterConflict: () => Promise<void>;
  abortCurrentStep: () => Promise<void>;
  rollbackWholePlan: () => Promise<void>;
  loadCliLogs: (search?: string) => Promise<void>;
  settingsError: string | null;
  /** Set when the first getSettings failed; prevents writing partial defaults. */
  settingsLoadFailed: boolean;
  clearSettingsError: () => void;
  updatePhase: UpdatePhase;
  updateInfo: UpdateInfo | null;
  updateProgress: number | null;
  updateError: string | null;
  checkForUpdate: (silent?: boolean) => Promise<void>;
  installUpdate: () => Promise<void>;
  relaunchForUpdate: () => Promise<void>;
  clearError: () => void;
  clearToast: () => void;
}

let simTimer: ReturnType<typeof setTimeout> | null = null;
let repoContextGeneration = 0;
let refreshGeneration = 0;

function scheduleSimulation(run: () => Promise<void>) {
  if (simTimer) clearTimeout(simTimer);
  simTimer = setTimeout(() => {
    void run();
  }, 150);
}

export const useJustGitStore = create<JustGitState>((set, get) => {
  const errorText = (e: unknown) =>
    formatApiError(e, get().settings.global.locale);

  // A write outcome already carries the converged snapshot and CLI logs, so a
  // write never needs a follow-up get_repo_snapshot/query_cli_logs round trip.
  const applyOutcome = (
    outcome: PlanOutcome,
    extra: Partial<JustGitState> = {}
  ) => {
    // A refresh started before this write must not overwrite its converged
    // snapshot when its older response arrives.
    refreshGeneration += 1;
    const openLog =
      get().settings.global.openLogOnApply &&
      outcome.execution.state === "completed";
    const progress = outcome.execution.cherryPickProgress;
    const cherryPickResult =
      outcome.execution.state === "completed" && progress && progress.length > 0
        ? {
            target: outcome.execution.cherryPickTarget ?? null,
            commits: progress,
          }
        : null;
    set({
      execution: outcome.execution,
      snapshot: outcome.snapshot,
      repoRevision: get().repoRevision + 1,
      cliLogs: outcome.logs ?? [],
      errorBanner: null,
      cherryPickResult,
      ...(openLog ? { cliLogExpanded: true } : {}),
      ...extra,
    });
    if (get().planQueue.length > 0) {
      scheduleSimulation(() => get().runSimulation());
    }
  };

  return {
    gitVersion: null,
    gitVersionError: null,
    settings: DEFAULT_SETTINGS,
    activeView: "projects",
    recentProjects: loadRecentProjects(),
    repoPath: null,
    activeWorktreePath: null,
    selectedTarget: { type: "wip" },
    selectedFile: null,
    diffTabs: [],
    focusedBranch: null,
    sidebarOpen: loadSidebarOpen(),
    paneWidths: loadPaneWidths(),
    planSidebarOpen: true,
    terminalOpen: false,
    snapshot: null,
    repoRevision: 0,
    planQueue: [],
    simulation: null,
    simulating: false,
    execution: null,
    cliLogs: [],
    cliLogExpanded: false,
    staleWarning: null,
    errorBanner: null,
    settingsError: null,
    settingsLoadFailed: false,
    updatePhase: "idle" as UpdatePhase,
    updateInfo: null as UpdateInfo | null,
    updateProgress: null as number | null,
    updateError: null as string | null,
    toast: null,
    cherryPickResult: null,
    dismissCherryPickResult: () => set({ cherryPickResult: null }),

    checkVersion: async () => {
      try {
        const v = await api.checkGitVersion();
        set({ gitVersion: v, gitVersionError: null });
      } catch (e) {
        set({ gitVersionError: errorText(e) });
      }
    },

    loadSettings: async () => {
      try {
        const loaded = await api.getSettings();
        if (loaded && loaded.global && loaded.global.theme && loaded.global.locale) {
          set({
            settings: {
              version: loaded.version ?? 1,
              global: { ...DEFAULT_SETTINGS.global, ...loaded.global },
              projects: loaded.projects ?? {},
            },
            settingsLoadFailed: false,
            settingsError: null,
          });
        }
      } catch (e) {
        // Keep the in-memory defaults for rendering, but do not let a later
        // partial update overwrite the real settings file with those defaults.
        set({
          settingsLoadFailed: true,
          settingsError: errorText(e),
        });
      }
    },

    updateGlobalSettings: async (patch) => {
      if (get().settingsLoadFailed) return false;
      const prev = get().settings;
      const next: Settings = {
        ...prev,
        global: { ...prev.global, ...patch },
      };
      set({ settings: next });
      try {
        await api.saveSettings(next);
        set({ settingsError: null });
        if (patch.cliLogLimit !== undefined) {
          await get().loadCliLogs();
        }
        return true;
      } catch (e) {
        // the write did not land: bounce the control back to the saved value
        set({
          settings: prev,
          settingsError: formatApiError(e, prev.global.locale),
        });
        return false;
      }
    },

    updateProjectSettings: async (projectKey, patch) => {
      if (get().settingsLoadFailed) return false;
      const prev = get().settings;
      const current = projectSettingsFor(prev, projectKey);
      const next: Settings = {
        ...prev,
        projects: {
          ...prev.projects,
          [projectKey]: { ...current, ...patch },
        },
      };
      set({ settings: next });
      try {
        await api.saveSettings(next);
        set({ settingsError: null });
        return true;
      } catch (e) {
        // the write did not land: bounce the control back to the saved value
        set({
          settings: prev,
          settingsError: formatApiError(e, prev.global.locale),
        });
        return false;
      }
    },

    resetGlobalSettings: async () => {
      if (get().settingsLoadFailed) return false;
      const prev = get().settings;
      const next: Settings = {
        ...prev,
        global: { ...DEFAULT_SETTINGS.global },
      };
      set({ settings: next });
      try {
        await api.saveSettings(next);
        set({ settingsError: null });
        if (prev.global.cliLogLimit !== next.global.cliLogLimit) {
          await get().loadCliLogs();
        }
        return true;
      } catch (e) {
        // the write did not land: bounce the control back to the saved value
        set({
          settings: prev,
          settingsError: formatApiError(e, prev.global.locale),
        });
        return false;
      }
    },

    clearSettingsError: () => {
      if (get().settingsError !== null) set({ settingsError: null });
    },

    checkForUpdate: async (silent = false) => {
      if (get().updatePhase === "checking" || get().updatePhase === "downloading") {
        return;
      }
      set({ updatePhase: "checking", updateError: null });
      try {
        const info = await updaterApi.checkForUpdate();
        if (info) {
          set({
            updatePhase: "available",
            updateInfo: info,
            updateProgress: null,
          });
        } else {
          set({
            updatePhase: silent ? "idle" : "upToDate",
            updateInfo: null,
            updateProgress: null,
          });
        }
      } catch (e) {
        set(
          silent
            ? { updatePhase: "idle" as UpdatePhase }
            : {
                updatePhase: "error" as UpdatePhase,
                updateError: formatApiError(e, get().settings.global.locale),
              }
        );
      }
    },

    installUpdate: async () => {
      if (!get().updateInfo) return;
      set({ updatePhase: "downloading", updateProgress: null, updateError: null });
      try {
        await updaterApi.downloadAndInstallUpdate((ratio) =>
          set({ updateProgress: ratio })
        );
        set({ updatePhase: "downloaded", updateProgress: 1 });
      } catch (e) {
        set({
          updatePhase: "error",
          updateError: formatApiError(e, get().settings.global.locale),
        });
      }
    },

    relaunchForUpdate: async () => {
      try {
        await updaterApi.relaunchApp();
      } catch (e) {
        set({
          updatePhase: "error",
          updateError: formatApiError(e, get().settings.global.locale),
        });
      }
    },

    setCliLogExpanded: (expanded) => set({ cliLogExpanded: expanded }),

    goHomeProjects: () => {
      repoContextGeneration += 1;
      refreshGeneration += 1;
      set({ activeView: "projects" });
    },

    openRepo: async (repoPath: string) => {
      const request = ++repoContextGeneration;
      refreshGeneration += 1;
      try {
        const snapshot = await api.openRepository(repoPath);
        if (request !== repoContextGeneration) return;
        const record: ProjectRecord = {
          path: repoPath,
          name: baseName(repoPath),
          lastOpenedAt: new Date().toISOString(),
        };
        const recent = [
          record,
          ...get().recentProjects.filter((p) => p.path !== repoPath),
        ].slice(0, 12);
        saveRecentProjects(recent);

        const mainWorktree =
          snapshot.worktrees.find((w) => w.isMain)?.path ??
          snapshot.worktrees[0]?.path ??
          repoPath;

        set({
          activeView: "workspace",
          recentProjects: recent,
          repoPath,
          activeWorktreePath: mainWorktree,
          selectedTarget: defaultTargetFor(snapshot),
          selectedFile: null,
          diffTabs: [],
          focusedBranch: null,
          planSidebarOpen: true,
          terminalOpen: false,
          snapshot,
          repoRevision: get().repoRevision + 1,
          execution: snapshot.recovery,
          planQueue: [],
          simulation: null,
          staleWarning: null,
          errorBanner: null,
          cherryPickResult: null,
        });
        await get().loadCliLogs();
      } catch (e) {
        if (request === repoContextGeneration) {
          set({ errorBanner: errorText(e) });
        }
      }
    },

    removeRecentProject: (repoPath: string) => {
      const next = get().recentProjects.filter((p) => p.path !== repoPath);
      saveRecentProjects(next);
      set({ recentProjects: next });
    },

    refreshRepo: async (changedPaths) => {
      const { repoPath, activeWorktreePath, planQueue, snapshot } = get();
      if (!repoPath) return;
      const context = repoContextGeneration;
      const request = ++refreshGeneration;
      try {
        // A watcher event that touches only worktree files cannot have moved
        // any ref, so refreshing the active status is enough.
        const worktreeFilesOnly =
          !!changedPaths?.length &&
          !!activeWorktreePath &&
          changedPaths.every((p) => !/[\\/]\.git([\\/]|$)/.test(p));
        if (worktreeFilesOnly && snapshot && activeWorktreePath) {
          const activeStatus = await api.getWorktreeStatus(activeWorktreePath);
          if (context !== repoContextGeneration || request !== refreshGeneration) return;
          set({
            snapshot: { ...snapshot, activeStatus },
            repoRevision: get().repoRevision + 1,
          });
        } else {
          const fresh = await api.getRepoSnapshot(repoPath, activeWorktreePath);
          if (context !== repoContextGeneration || request !== refreshGeneration) return;
          set({
            snapshot: fresh,
            execution: fresh.recovery ?? get().execution,
            repoRevision: get().repoRevision + 1,
          });
        }
        if (planQueue.length > 0) {
          scheduleSimulation(() => get().runSimulation());
        }
        await get().loadCliLogs();
      } catch (e) {
        if (context === repoContextGeneration && request === refreshGeneration) {
          set({ errorBanner: errorText(e) });
        }
      }
    },

    setActiveWorktree: async (path: string) => {
      const { repoPath } = get();
      const context = ++repoContextGeneration;
      refreshGeneration += 1;
      set({ activeWorktreePath: path, selectedFile: null, diffTabs: [] });
      if (!repoPath) return;
      try {
        const snapshot = await api.getRepoSnapshot(repoPath, path);
        if (context !== repoContextGeneration) return;
        set({
          snapshot,
          selectedTarget: defaultTargetFor(snapshot),
          repoRevision: get().repoRevision + 1,
        });
      } catch (e) {
        if (context === repoContextGeneration) {
          set({ errorBanner: errorText(e) });
        }
      }
    },

    selectTarget: (target) => set({ selectedTarget: target }),

    selectFile: (file) => {
      if (!file) {
        set({ selectedFile: null });
        return;
      }
      const tabs = get().diffTabs;
      const exists = tabs.some(
        (t) =>
          t.source === file.source &&
          t.path === file.path &&
          (t.source === "wip" ||
            (file.source !== "wip" && t.hash === file.hash))
      );
      set({
        selectedFile: file,
        diffTabs: exists ? tabs : [...tabs, file],
      });
    },

    closeDiffTab: (file) => {
      const tabs = get().diffTabs;
      const index = tabs.findIndex(
        (t) =>
          t.source === file.source &&
          t.path === file.path &&
          (t.source === "wip" ||
            (file.source !== "wip" && t.hash === file.hash))
      );
      if (index === -1) return;
      const nextTabs = tabs.filter((_, i) => i !== index);
      const current = get().selectedFile;
      const closingCurrent =
        !!current &&
        current.source === file.source &&
        current.path === file.path &&
        (current.source === "wip" ||
          (file.source !== "wip" && current.hash === file.hash));
      set({
        diffTabs: nextTabs,
        selectedFile: closingCurrent
          ? (nextTabs[Math.min(index, nextTabs.length - 1)] ?? null)
          : current,
      });
    },

    setFocusedBranch: (branch) => set({ focusedBranch: branch }),

    setSidebarOpen: (open) => {
      saveSidebarOpen(open);
      set({ sidebarOpen: open });
    },

    setPaneWidth: (id, width) => {
      const paneWidths = { ...get().paneWidths, [id]: clampPaneWidth(id, width) };
      savePaneWidths(paneWidths);
      set({ paneWidths });
    },

    setPlanSidebarOpen: (open) => set({ planSidebarOpen: open }),
    setTerminalOpen: (open) => set({ terminalOpen: open }),

    addOperation: (op) => {
      set((s) => ({
        planQueue: [...s.planQueue, op],
        planSidebarOpen: true,
    terminalOpen: false,
        staleWarning: null,
      }));
      scheduleSimulation(() => get().runSimulation());
    },

    prependOperations: (ops) => {
      set((s) => ({
        planQueue: [...ops, ...s.planQueue],
        planSidebarOpen: true,
    terminalOpen: false,
        staleWarning: null,
      }));
      scheduleSimulation(() => get().runSimulation());
    },

    removeOperation: (id) => {
      set((s) => ({
        planQueue: s.planQueue.filter((o) => o.id !== id),
        staleWarning: null,
      }));
      scheduleSimulation(() => get().runSimulation());
    },

    reorderOperation: (index, direction) => {
      const next = [...get().planQueue];
      const target = index + direction;
      if (target < 0 || target >= next.length) return;
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      set({ planQueue: next, staleWarning: null });
      scheduleSimulation(() => get().runSimulation());
    },

    clearPlan: () => set({ planQueue: [], simulation: null, staleWarning: null }),

    runSimulation: async () => {
      const { repoPath, planQueue } = get();
      if (!repoPath) return;
      if (planQueue.length === 0) {
        set({ simulation: null, simulating: false });
        return;
      }
      set({ simulating: true });
      try {
        const simulation = await api.simulatePlan(repoPath, planQueue);
        set({ simulation, simulating: false, errorBanner: null });
      } catch (e) {
        set({ simulating: false, errorBanner: errorText(e) });
      }
    },

    applyPlan: async () => {
      const { repoPath, planQueue, simulation, activeWorktreePath } = get();
      if (!repoPath || !simulation || planQueue.length === 0) return;
      try {
        const outcome = await api.applyPlan(
          repoPath,
          simulation.fingerprint,
          planQueue,
          activeWorktreePath
        );
        const { execution } = outcome;
        if (execution.state === "completed") {
          applyOutcome(outcome, {
            staleWarning: null,
            planQueue: [],
            simulation: null,
            selectedFile: null,
            diffTabs: [],
            toast: {
              code: "app.toast.planCompleted",
              params: { count: String(execution.totalSteps) },
            },
          });
        } else if (execution.state === "aborted") {
          applyOutcome(outcome, {
            staleWarning: null,
            planQueue: [],
            simulation: null,
            selectedFile: null,
            diffTabs: [],
          });
        } else {
          applyOutcome(outcome, { staleWarning: null });
        }
      } catch (e) {
        if (isApiError(e, "fingerprint_mismatch")) {
          set({ staleWarning: errorText(e) });
          await get().runSimulation();
        } else {
          set({ errorBanner: errorText(e) });
        }
      }
    },

    executeNow: async (opOrOps: GitOperation | GitOperation[]) => {
      const { repoPath, activeWorktreePath } = get();
      if (!repoPath) return;
      const ops = Array.isArray(opOrOps) ? opOrOps : [opOrOps];
      if (ops.length === 0) return;
      try {
        const sim = await api.simulatePlan(repoPath, ops);
        if (!sim.canApply) {
          const blocking =
            sim.steps.find(
              (s) => s.status === "invalid" || s.status === "blockedByPrevious"
            ) ?? sim.steps[0];
          const reason = blocking?.message
            ? pickMessage(blocking.message, get().settings.global.locale)
            : formatApiError(
                { code: "git_parse_error" },
                get().settings.global.locale
              );
          set({ errorBanner: reason });
          return;
        }
        const outcome = await api.applyPlan(
          repoPath,
          sim.fingerprint,
          ops,
          activeWorktreePath
        );
        applyOutcome(outcome, {
          staleWarning: null,
          toast:
            outcome.execution.state === "completed"
              ? { code: "app.toast.completed" }
              : null,
        });
      } catch (e) {
        set({ errorBanner: errorText(e) });
      }
    },

    continueAfterConflict: async () => {
      const { repoPath, activeWorktreePath } = get();
      if (!repoPath) return;
      try {
        const outcome = await api.continuePlan(repoPath, activeWorktreePath);
        if (outcome.execution.state === "completed") {
          applyOutcome(outcome, {
            planQueue: [],
            simulation: null,
            selectedFile: null,
            diffTabs: [],
            toast: { code: "app.toast.conflictResolved" },
          });
        } else {
          applyOutcome(outcome);
        }
      } catch (e) {
        set({ errorBanner: errorText(e) });
      }
    },

    abortCurrentStep: async () => {
      const { repoPath, activeWorktreePath } = get();
      if (!repoPath) return;
      try {
        const outcome = await api.abortCurrentStep(repoPath, activeWorktreePath);
        applyOutcome(outcome, { planQueue: [], simulation: null });
      } catch (e) {
        set({ errorBanner: errorText(e) });
      }
    },

    rollbackWholePlan: async () => {
      const { repoPath, activeWorktreePath } = get();
      if (!repoPath) return;
      try {
        const outcome = await api.rollbackWholePlan(repoPath, activeWorktreePath);
        applyOutcome(outcome, {
          planQueue: [],
          simulation: null,
          selectedFile: null,
          diffTabs: [],
          toast: { code: "app.toast.rolledBack" },
        });
      } catch (e) {
        set({ errorBanner: errorText(e) });
      }
    },

    loadCliLogs: async (search) => {
      const { repoPath, settings } = get();
      const context = repoContextGeneration;
      try {
        const cliLogs = await api.queryCliLogs(
          repoPath,
          search ?? null,
          settings.global.cliLogLimit
        );
        if (context !== repoContextGeneration || get().repoPath !== repoPath) return;
        set({ cliLogs: cliLogs ?? [] });
      } catch {
        // ignore initial load error
      }
    },

    clearError: () => set({ errorBanner: null, staleWarning: null }),
    clearToast: () => set({ toast: null }),
  };
});
