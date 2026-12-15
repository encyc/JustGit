import { create } from "zustand";
import * as api from "../api/tauri";
import type {
  CommandLogEntry,
  ExecutionSnapshot,
  GitOperation,
  GitVersion,
  RepoSnapshot,
  SimulationResult,
} from "../types/git";

export type CenterTab = "graph" | "changes";

interface JustGitState {
  gitVersion: GitVersion | null;
  gitVersionError: string | null;
  repoPath: string | null;
  activeWorktreePath: string | null;
  centerTab: CenterTab;
  snapshot: RepoSnapshot | null;
  planQueue: GitOperation[];
  simulation: SimulationResult | null;
  simulating: boolean;
  execution: ExecutionSnapshot | null;
  cliLogs: CommandLogEntry[];
  staleWarning: string | null;
  errorBanner: string | null;

  checkVersion: () => Promise<void>;
  openRepo: (repoPath: string) => Promise<void>;
  refreshRepo: () => Promise<void>;
  setActiveWorktree: (path: string) => Promise<void>;
  setCenterTab: (tab: CenterTab) => void;
  addOperation: (op: GitOperation) => void;
  prependOperations: (ops: GitOperation[]) => void;
  removeOperation: (id: string) => void;
  reorderOperation: (index: number, direction: -1 | 1) => void;
  clearPlan: () => void;
  runSimulation: () => Promise<void>;
  applyPlan: () => Promise<void>;
  continueAfterConflict: () => Promise<void>;
  abortCurrentStep: () => Promise<void>;
  rollbackWholePlan: () => Promise<void>;
  loadCliLogs: (search?: string) => Promise<void>;
  clearError: () => void;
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
  repoPath: null,
  activeWorktreePath: null,
  centerTab: "graph",
  snapshot: null,
  planQueue: [],
  simulation: null,
  simulating: false,
  execution: null,
  cliLogs: [],
  staleWarning: null,
  errorBanner: null,

  checkVersion: async () => {
    try {
      const v = await api.checkGitVersion();
      set({ gitVersion: v, gitVersionError: null });
    } catch (e) {
      set({ gitVersionError: String(e) });
    }
  },

  openRepo: async (repoPath: string) => {
    try {
      const snapshot = await api.openRepository(repoPath);
      set({
        repoPath,
        activeWorktreePath: snapshot.worktrees[0]?.path ?? repoPath,
        snapshot,
        execution: snapshot.recovery,
        planQueue: [],
        simulation: null,
        errorBanner: null,
      });
      await get().loadCliLogs();
    } catch (e) {
      set({ errorBanner: String(e) });
    }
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
      set({ snapshot });
    } catch (e) {
      set({ errorBanner: String(e) });
    }
  },

  setCenterTab: (tab) => set({ centerTab: tab }),

  addOperation: (op) => {
    set((s) => ({ planQueue: [...s.planQueue, op], staleWarning: null }));
    scheduleSimulation(() => get().runSimulation());
  },

  prependOperations: (ops) => {
    set((s) => ({ planQueue: [...ops, ...s.planQueue], staleWarning: null }));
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
      if (execution.state === "completed" || execution.state === "aborted") {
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

  continueAfterConflict: async () => {
    const { repoPath } = get();
    if (!repoPath) return;
    try {
      const execution = await api.continuePlan(repoPath);
      set({ execution, errorBanner: null });
      if (execution.state === "completed") {
        set({ planQueue: [], simulation: null });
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
      set({ execution, planQueue: [], simulation: null, errorBanner: null });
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
}));
