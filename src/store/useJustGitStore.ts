import { create } from "zustand";
import * as api from "../api/tauri";
import type {
  CommandLogEntry,
  ExecutionSnapshot,
  GitOperation,
  GitVersion,
  InspectorTarget,
  ProjectRecord,
  RepoSnapshot,
  SimulationResult,
} from "../types/git";

export type AppView = "projects" | "workspace";
export type InspectorTab = "details" | "plan";

const STORAGE_KEY = "justgit:recent-projects";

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

function repoDisplayName(path: string): string {
  const cleaned = path.replace(/[\\/]+$/, "");
  const parts = cleaned.split(/[\\/]/);
  return parts[parts.length - 1] || cleaned;
}

interface JustGitState {
  gitVersion: GitVersion | null;
  gitVersionError: string | null;
  activeView: AppView;
  recentProjects: ProjectRecord[];
  openTabs: ProjectRecord[];
  repoPath: string | null;
  activeWorktreePath: string | null;
  selectedTarget: InspectorTarget;
  inspectorTab: InspectorTab;
  snapshot: RepoSnapshot | null;
  planQueue: GitOperation[];
  simulation: SimulationResult | null;
  simulating: boolean;
  execution: ExecutionSnapshot | null;
  cliLogs: CommandLogEntry[];
  staleWarning: string | null;
  errorBanner: string | null;
  toastMessage: string | null;

  checkVersion: () => Promise<void>;
  goHomeProjects: () => void;
  openRepo: (repoPath: string) => Promise<void>;
  switchProjectTab: (repoPath: string) => Promise<void>;
  closeProjectTab: (repoPath: string) => Promise<void>;
  removeRecentProject: (repoPath: string) => void;
  refreshRepo: () => Promise<void>;
  setActiveWorktree: (path: string) => Promise<void>;
  selectTarget: (target: InspectorTarget) => void;
  setInspectorTab: (tab: InspectorTab) => void;
  addOperation: (op: GitOperation) => void;
  prependOperations: (ops: GitOperation[]) => void;
  removeOperation: (id: string) => void;
  reorderOperation: (index: number, direction: -1 | 1) => void;
  clearPlan: () => void;
  runSimulation: () => Promise<void>;
  applyPlan: () => Promise<void>;
  executeNow: (op: GitOperation) => Promise<void>;
  continueAfterConflict: () => Promise<void>;
  abortCurrentStep: () => Promise<void>;
  rollbackWholePlan: () => Promise<void>;
  loadCliLogs: (search?: string) => Promise<void>;
  clearError: () => void;
  clearToast: () => void;
}

let simTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleSimulation(run: () => Promise<void>) {
  if (simTimer) clearTimeout(simTimer);
  simTimer = setTimeout(() => {
    void run();
  }, 150);
}

export const useJustGitStore = create<JustGitState>((set, get) => ({
  gitVersion: null,
  gitVersionError: null,
  activeView: "projects",
  recentProjects: loadRecentProjects(),
  openTabs: [],
  repoPath: null,
  activeWorktreePath: null,
  selectedTarget: { type: "wip" },
  inspectorTab: "details",
  snapshot: null,
  planQueue: [],
  simulation: null,
  simulating: false,
  execution: null,
  cliLogs: [],
  staleWarning: null,
  errorBanner: null,
  toastMessage: null,

  checkVersion: async () => {
    try {
      const v = await api.checkGitVersion();
      set({ gitVersion: v, gitVersionError: null });
    } catch (e) {
      set({ gitVersionError: String(e) });
    }
  },

  goHomeProjects: () => set({ activeView: "projects" }),

  openRepo: async (repoPath: string) => {
    try {
      const snapshot = await api.openRepository(repoPath);
      const record: ProjectRecord = {
        path: repoPath,
        name: repoDisplayName(repoPath),
        lastOpenedAt: new Date().toISOString(),
      };
      const recent = [
        record,
        ...get().recentProjects.filter((p) => p.path !== repoPath),
      ].slice(0, 12);
      saveRecentProjects(recent);
      const tabs = get().openTabs.some((t) => t.path === repoPath)
        ? get().openTabs
        : [...get().openTabs, record];

      const mainWorktree =
        snapshot.worktrees.find((w) => w.isMain)?.path ??
        snapshot.worktrees[0]?.path ??
        repoPath;
      const hasChanges = snapshot.activeStatus.files.length > 0;
      const defaultTarget: InspectorTarget = hasChanges
        ? { type: "wip" }
        : snapshot.commits[0]
          ? { type: "commit", hash: snapshot.commits[0].hash }
          : { type: "wip" };

      set({
        activeView: "workspace",
        recentProjects: recent,
        openTabs: tabs,
        repoPath,
        activeWorktreePath: mainWorktree,
        selectedTarget: defaultTarget,
        inspectorTab: "details",
        snapshot,
        execution: snapshot.recovery,
        planQueue: [],
        simulation: null,
        staleWarning: null,
        errorBanner: null,
      });
      await get().loadCliLogs();
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  switchProjectTab: async (repoPath: string) => {
    if (get().repoPath === repoPath && get().activeView === "workspace") return;
    await get().openRepo(repoPath);
  },

  closeProjectTab: async (repoPath: string) => {
    const remaining = get().openTabs.filter((t) => t.path !== repoPath);
    if (get().repoPath !== repoPath) {
      set({ openTabs: remaining });
      return;
    }
    if (remaining.length === 0) {
      set({
        openTabs: [],
        activeView: "projects",
        repoPath: null,
        snapshot: null,
        planQueue: [],
        simulation: null,
      });
    } else {
      set({ openTabs: remaining });
      await get().openRepo(remaining[remaining.length - 1].path);
    }
  },

  removeRecentProject: (repoPath: string) => {
    const next = get().recentProjects.filter((p) => p.path !== repoPath);
    saveRecentProjects(next);
    set({ recentProjects: next });
  },

  refreshRepo: async () => {
    const { repoPath, activeWorktreePath, planQueue } = get();
    if (!repoPath) return;
    try {
      const snapshot = await api.getRepoSnapshot(repoPath, activeWorktreePath);
      set({ snapshot, execution: snapshot.recovery ?? get().execution });
      if (planQueue.length > 0) {
        scheduleSimulation(() => get().runSimulation());
      }
      await get().loadCliLogs();
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  setActiveWorktree: async (path: string) => {
    const { repoPath } = get();
    set({ activeWorktreePath: path });
    if (!repoPath) return;
    try {
      const snapshot = await api.getRepoSnapshot(repoPath, path);
      set({
        snapshot,
        selectedTarget:
          snapshot.activeStatus.files.length > 0
            ? { type: "wip" }
            : snapshot.commits[0]
              ? { type: "commit", hash: snapshot.commits[0].hash }
              : { type: "wip" },
      });
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  selectTarget: (target) => set({ selectedTarget: target, inspectorTab: "details" }),

  setInspectorTab: (tab) => set({ inspectorTab: tab }),

  addOperation: (op) => {
    set((s) => ({
      planQueue: [...s.planQueue, op],
      inspectorTab: "plan",
      staleWarning: null,
    }));
    scheduleSimulation(() => get().runSimulation());
  },

  prependOperations: (ops) => {
    set((s) => ({
      planQueue: [...ops, ...s.planQueue],
      inspectorTab: "plan",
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
      set({ simulating: false, errorBanner: String(e) });
    }
  },

  applyPlan: async () => {
    const { repoPath, planQueue, simulation } = get();
    if (!repoPath || !simulation || planQueue.length === 0) return;
    try {
      const execution = await api.applyPlan(repoPath, simulation.fingerprint, planQueue);
      set({ execution, staleWarning: null, errorBanner: null });
      if (execution.state === "completed") {
        set({
          planQueue: [],
          simulation: null,
          inspectorTab: "details",
          toastMessage: `已成功执行 ${execution.totalSteps} 个操作`,
        });
      } else if (execution.state === "aborted") {
        set({ planQueue: [], simulation: null });
      }
      await get().refreshRepo();
    } catch (e) {
      const msg = String(e);
      if (msg.includes("变化")) {
        set({ staleWarning: msg });
        await get().runSimulation();
      } else {
        set({ errorBanner: msg });
      }
    }
  },

  executeNow: async (op: GitOperation) => {
    const { repoPath } = get();
    if (!repoPath) return;
    try {
      const sim = await api.simulatePlan(repoPath, [op]);
      if (!sim.canApply) {
        const reason = sim.steps[0]?.messageZh ?? "前置条件不满足，无法直接执行。";
        set({ errorBanner: reason });
        return;
      }
      const execution = await api.applyPlan(repoPath, sim.fingerprint, [op]);
      set({
        execution,
        errorBanner: null,
        staleWarning: null,
        toastMessage:
          execution.state === "completed"
            ? `已完成：${sim.steps[0]?.explanation.titleZh ?? "操作"}`
            : null,
      });
      await get().refreshRepo();
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  continueAfterConflict: async () => {
    const { repoPath } = get();
    if (!repoPath) return;
    try {
      const execution = await api.continuePlan(repoPath);
      set({ execution, errorBanner: null });
      if (execution.state === "completed") {
        set({
          planQueue: [],
          simulation: null,
          inspectorTab: "details",
          toastMessage: "冲突已解决，计划全部执行完成",
        });
      }
      await get().refreshRepo();
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  abortCurrentStep: async () => {
    const { repoPath } = get();
    if (!repoPath) return;
    try {
      const execution = await api.abortCurrentStep(repoPath);
      set({ execution, planQueue: [], simulation: null, errorBanner: null });
      await get().refreshRepo();
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  rollbackWholePlan: async () => {
    const { repoPath } = get();
    if (!repoPath) return;
    try {
      const execution = await api.rollbackWholePlan(repoPath);
      set({
        execution,
        planQueue: [],
        simulation: null,
        errorBanner: null,
        toastMessage: "已安全回滚本次计划",
      });
      await get().refreshRepo();
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  loadCliLogs: async (search) => {
    const { repoPath } = get();
    try {
      const cliLogs = await api.queryCliLogs(repoPath, search ?? null, 100);
      set({ cliLogs });
    } catch {
      // ignore initial load error
    }
  },

  clearError: () => set({ errorBanner: null, staleWarning: null }),
  clearToast: () => set({ toastMessage: null }),
}));
