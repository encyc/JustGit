import { beforeEach, describe, expect, it, vi } from "vitest";
import * as tauriApi from "../api/tauri";
import { DEFAULT_SETTINGS, defaultPaneWidths, useJustGitStore } from "../store/useJustGitStore";
import type { CommandLogEntry, RepoSnapshot } from "../types/git";
import { planOutcome } from "./helpers";

vi.mock("../api/tauri", () => ({
  pickRepositoryFolder: vi.fn(),
  checkGitVersion: vi.fn(),
  openRepository: vi.fn(),
  getRepoSnapshot: vi.fn(),
  getWorktreeStatus: vi.fn(),
  fetchDiff: vi.fn(),
  fetchFileContent: vi.fn(),
  fetchCommitFiles: vi.fn(),
  explainGitOperation: vi.fn(),
  simulatePlan: vi.fn(),
  applyPlan: vi.fn(),
  getConflicts: vi.fn(),
  getConflictStages: vi.fn(),
  resolveConflictFile: vi.fn(),
  continuePlan: vi.fn(),
  abortCurrentStep: vi.fn(),
  rollbackWholePlan: vi.fn(),
  fetchRemoteUrls: vi.fn(async () => []),
  fetchRecentCommitMessages: vi.fn(async () => []),
  queryCliLogs: vi.fn(),
  getSettings: vi.fn(),
  getSettingsPath: vi.fn(),
  saveSettings: vi.fn(),
}));

function makeSnapshot(repoPath = "/repo", dirty = true): RepoSnapshot {
  return {
    repoPath,
    commonDir: `${repoPath}/.git`,
    worktrees: [
      {
        path: repoPath,
        headOid: "aaa1111",
        branch: "main",
        isMain: true,
        isBare: false,
        isDirty: dirty,
        dirtyCount: dirty ? 1 : 0,
      },
    ],
    branches: [{ name: "main", headOid: "aaa1111", isCurrent: true, checkedOutIn: repoPath }],
    commits: [
      {
        hash: "aaa1111",
        shortHash: "aaa1111",
        parents: [],
        message: "init repo",
        author: "dev",
        date: "2026-12-15T10:00:00Z",
        refs: ["HEAD -> main"],
      },
    ],
    activeStatus: {
      branch: "main",
      headOid: "aaa1111",
      ahead: 0,
      behind: 0,
      files: dirty
        ? [
            {
              path: "a.ts",
              indexStatus: ".",
              worktreeStatus: "M",
              untracked: false,
              unmerged: false,
            },
          ]
        : [],
      hasConflicts: false,
      operationInProgress: "none",
    },
    recovery: null,
  };
}

const fingerprint = { branchHeads: { main: "aaa1111" }, worktreeStatuses: {} };

const readySimulation = {
  fingerprint,
  steps: [
    {
      opId: "op-1",
      status: "ready" as const,
      message: { code: "sim.commit.created", params: { count: "1" } },
      predictedConflicts: [],
      diffSummary: [],
      explanation: {
        title: { code: "cli.commit.title", params: { count: "1" } },
        consequence: { code: "cli.commit.consequence" },
        reversibility: "safe" as const,
        commands: [],
      },
    },
  ],
  virtualCommits: [],
  virtualRefs: {},
  canApply: true,
};

describe("useJustGitStore", () => {
  const storageMap = new Map<string, string>();
  beforeEach(() => {
    vi.clearAllMocks();
    storageMap.clear();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storageMap.set(k, v);
        },
        removeItem: (k: string) => {
          storageMap.delete(k);
        },
        clear: () => storageMap.clear(),
      },
    });
    vi.mocked(tauriApi.queryCliLogs).mockResolvedValue([]);
    useJustGitStore.setState({
      activeView: "projects",
      recentProjects: [],
      repoPath: "/repo",
      activeWorktreePath: "/repo",
      selectedTarget: { type: "wip" },
      execution: null,
      errorBanner: null,
      toast: null,
      repoRevision: 0,
      settingsLoadFailed: false,
      settingsError: null,
      sidebarOpen: true,
      paneWidths: defaultPaneWidths(),
    });
  });

  it("setSidebarOpen remembers the collapsed sidebar", () => {
    expect(useJustGitStore.getState().sidebarOpen).toBe(true);
    useJustGitStore.getState().setSidebarOpen(false);
    expect(useJustGitStore.getState().sidebarOpen).toBe(false);
    expect(localStorage.getItem("justgit:sidebar-open")).toBe("0");
    useJustGitStore.getState().setSidebarOpen(true);
    expect(localStorage.getItem("justgit:sidebar-open")).toBe("1");
  });

  it("setPaneWidth clamps to the pane's limits and remembers every width", () => {
    const setPaneWidth = useJustGitStore.getState().setPaneWidth;

    setPaneWidth("sidebar", 460.4);
    expect(useJustGitStore.getState().paneWidths.sidebar).toBe(460);
    setPaneWidth("sidebar", 5000);
    expect(useJustGitStore.getState().paneWidths.sidebar).toBe(720);

    setPaneWidth("plan", 100);
    expect(useJustGitStore.getState().paneWidths.plan).toBe(240);

    setPaneWidth("conflictBase", 0.45678);
    expect(useJustGitStore.getState().paneWidths.conflictBase).toBe(0.4568);

    expect(JSON.parse(storageMap.get("justgit:pane-widths")!)).toMatchObject({
      sidebar: 720,
      plan: 240,
      conflictBase: 0.4568,
    });
  });

  it("restores remembered pane widths on startup, dropping bad values", async () => {
    storageMap.set(
      "justgit:pane-widths",
      JSON.stringify({ sidebar: 500, plan: 9999, preview: "wide" }),
    );
    vi.resetModules();

    const fresh = await import("../store/useJustGitStore");
    expect(fresh.useJustGitStore.getState().paneWidths).toMatchObject({
      sidebar: 500,
      plan: 560,
      preview: 360,
    });
  });

  it("openRepo records the recent project and selects WIP when dirty", async () => {
    vi.mocked(tauriApi.openRepository).mockResolvedValue(makeSnapshot("/repo"));

    await useJustGitStore.getState().openRepo("/repo");

    const state = useJustGitStore.getState();
    expect(state.activeView).toBe("workspace");
    expect(state.repoPath).toBe("/repo");
    expect(state.activeWorktreePath).toBe("/repo");
    expect(state.recentProjects).toHaveLength(1);
    expect(state.selectedTarget).toEqual({ type: "wip" });
    const saved = JSON.parse(localStorage.getItem("justgit:recent-projects") ?? "[]");
    expect(saved[0].path).toBe("/repo");
  });

  it("keeps up to 12 recent projects without duplicates", async () => {
    vi.mocked(tauriApi.openRepository).mockImplementation(async (p: string) => makeSnapshot(p));
    for (let i = 0; i < 14; i++) {
      await useJustGitStore.getState().openRepo(`/repo-${i}`);
    }
    const { recentProjects } = useJustGitStore.getState();
    expect(recentProjects).toHaveLength(12);
    expect(recentProjects[0].path).toBe("/repo-13");
  });

  it("switches between recent projects and returns to the Project Hub", async () => {
    vi.mocked(tauriApi.openRepository).mockImplementation(async (p: string) => makeSnapshot(p));

    await useJustGitStore.getState().openRepo("/repoA");
    await useJustGitStore.getState().openRepo("/repoB");
    expect(useJustGitStore.getState().repoPath).toBe("/repoB");
    expect(useJustGitStore.getState().recentProjects.map((p) => p.path)).toEqual([
      "/repoB",
      "/repoA",
    ]);

    useJustGitStore.getState().goHomeProjects();
    expect(useJustGitStore.getState().activeView).toBe("projects");
  });

  it("refreshRepo narrows to the active status when only worktree files changed", async () => {
    const before = makeSnapshot("/repo", true);
    useJustGitStore.setState({ snapshot: before });
    vi.mocked(tauriApi.getWorktreeStatus).mockResolvedValue({
      ...before.activeStatus,
      files: [],
    });

    await useJustGitStore.getState().refreshRepo(["/repo/src/a.ts"]);

    expect(tauriApi.getWorktreeStatus).toHaveBeenCalledWith("/repo");
    expect(tauriApi.getRepoSnapshot).not.toHaveBeenCalled();
    const after = useJustGitStore.getState().snapshot;
    expect(after?.activeStatus.files).toEqual([]);
    // refs and commits were left untouched by the narrow refresh
    expect(after?.branches).toEqual(before.branches);
    expect(after?.commits).toEqual(before.commits);

    vi.clearAllMocks();
    vi.mocked(tauriApi.queryCliLogs).mockResolvedValue([]);
    vi.mocked(tauriApi.getRepoSnapshot).mockResolvedValue(makeSnapshot("/repo", false));
    await useJustGitStore.getState().refreshRepo(["/repo/.git/index"]);
    expect(tauriApi.getRepoSnapshot).toHaveBeenCalledWith("/repo", "/repo");
    expect(tauriApi.getWorktreeStatus).not.toHaveBeenCalled();
  });

  it("updateGlobalSettings returns false and keeps the settings error when saving fails", async () => {
    useJustGitStore.setState({ errorBanner: "unrelated git error" });
    vi.mocked(tauriApi.saveSettings).mockRejectedValue({
      code: "io_error",
      detail: "read-only",
    });
    const ok = await useJustGitStore.getState().updateGlobalSettings({ theme: "dark" });
    expect(ok).toBe(false);
    expect(useJustGitStore.getState().settingsError).toContain("read-only");
    // settings saves never touch the global error banner
    expect(useJustGitStore.getState().errorBanner).toBe("unrelated git error");
  });

  it("resetGlobalSettings restores global defaults and keeps project settings", async () => {
    const store = useJustGitStore.getState();
    useJustGitStore.setState({
      settings: {
        ...store.settings,
        global: {
          ...store.settings.global,
          theme: "dark",
          locale: "en-US",
          cliLogLimit: 500,
        },
        projects: { "/repo/.git": { worktreeRoot: ".wt" } },
      },
    });
    vi.mocked(tauriApi.saveSettings).mockResolvedValue(undefined);
    const ok = await useJustGitStore.getState().resetGlobalSettings();
    expect(ok).toBe(true);
    expect(useJustGitStore.getState().settings.global).toEqual(
      expect.objectContaining({
        theme: "system",
        locale: "zh-CN",
        cliLogLimit: 100,
      }),
    );
    expect(useJustGitStore.getState().settings.projects).toEqual({
      "/repo/.git": { worktreeRoot: ".wt" },
    });
  });

  it("loadCliLogs passes the configured history limit", async () => {
    const store = useJustGitStore.getState();
    useJustGitStore.setState({
      settings: {
        ...store.settings,
        global: { ...store.settings.global, cliLogLimit: 200 },
      },
    });
    vi.mocked(tauriApi.queryCliLogs).mockResolvedValue([]);
    await useJustGitStore.getState().loadCliLogs();
    expect(tauriApi.queryCliLogs).toHaveBeenCalledWith("/repo", null, 200);
  });

  it("updateGlobalSettings reverts the toggle when the save fails", async () => {
    const before = useJustGitStore.getState().settings;
    vi.mocked(tauriApi.saveSettings).mockRejectedValue({
      code: "io_error",
      detail: "read-only",
    });
    const ok = await useJustGitStore
      .getState()
      .updateGlobalSettings({ fetchPrune: !before.global.fetchPrune });
    expect(ok).toBe(false);
    expect(useJustGitStore.getState().settings.global.fetchPrune).toBe(before.global.fetchPrune);
    expect(useJustGitStore.getState().settingsError).toContain("read-only");
  });

  it("resetGlobalSettings reloads logs when the log limit changes", async () => {
    useJustGitStore.setState({
      settings: {
        ...useJustGitStore.getState().settings,
        global: { ...useJustGitStore.getState().settings.global, cliLogLimit: 500 },
      },
    });
    vi.mocked(tauriApi.saveSettings).mockResolvedValue(undefined);
    vi.mocked(tauriApi.queryCliLogs).mockClear();
    const ok = await useJustGitStore.getState().resetGlobalSettings();
    expect(ok).toBe(true);
    expect(tauriApi.queryCliLogs).toHaveBeenCalled();
  });

  it("updateProjectSettings reverts when the save fails", async () => {
    const before = useJustGitStore.getState().settings;
    vi.mocked(tauriApi.saveSettings).mockRejectedValue({
      code: "settings_root_parent",
      params: {},
    });
    const ok = await useJustGitStore
      .getState()
      .updateProjectSettings("/repo/.git", { worktreeRoot: ".reverted-root" });
    expect(ok).toBe(false);
    expect(useJustGitStore.getState().settings.projects).toEqual(before.projects);
    expect(useJustGitStore.getState().settings.projects["/repo/.git"]?.worktreeRoot).not.toBe(
      ".reverted-root",
    );
  });

  it("resetGlobalSettings keeps the previous globals when the save fails", async () => {
    const store = useJustGitStore.getState();
    useJustGitStore.setState({
      settings: {
        ...store.settings,
        global: { ...store.settings.global, theme: "dark" },
      },
    });
    vi.mocked(tauriApi.saveSettings).mockRejectedValue({
      code: "io_error",
      detail: "read-only",
    });
    const ok = await useJustGitStore.getState().resetGlobalSettings();
    expect(ok).toBe(false);
    expect(useJustGitStore.getState().settings.global.theme).toBe("dark");
  });

  it("changing cliLogLimit reloads the CLI log immediately", async () => {
    vi.mocked(tauriApi.saveSettings).mockResolvedValue(undefined);
    vi.mocked(tauriApi.queryCliLogs).mockResolvedValue([]);
    vi.clearAllMocks();
    await useJustGitStore.getState().updateGlobalSettings({ cliLogLimit: 500 });
    expect(tauriApi.queryCliLogs).toHaveBeenCalledWith("/repo", null, 500);
  });

  it("openLogOnApply expands the log drawer after a completed apply", async () => {
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue(readySimulation);
    vi.mocked(tauriApi.applyPlan).mockResolvedValue(
      planOutcome(makeSnapshot("/repo", false), { sessionId: "s1" }),
    );
    const store = useJustGitStore.getState();
    useJustGitStore.setState({
      cliLogExpanded: false,
      settings: {
        ...store.settings,
        global: { ...store.settings.global, openLogOnApply: true },
      },
    });
    await useJustGitStore.getState().executeNow({
      id: "op-1",
      worktreePath: "/repo",
      kind: { type: "commit", files: ["a.ts"], message: "feat: a" },
    });
    expect(useJustGitStore.getState().cliLogExpanded).toBe(true);
  });

  it("openLogOnApply expands the log drawer after executeNow and continueAfterConflict", async () => {
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue(readySimulation);
    vi.mocked(tauriApi.applyPlan).mockResolvedValue(
      planOutcome(makeSnapshot("/repo", false), { sessionId: "s1" }),
    );
    vi.mocked(tauriApi.continuePlan).mockResolvedValue(
      planOutcome(makeSnapshot("/repo", false), { sessionId: "s2" }),
    );
    const store = useJustGitStore.getState();
    useJustGitStore.setState({
      cliLogExpanded: false,
      settings: {
        ...store.settings,
        global: { ...store.settings.global, openLogOnApply: true },
      },
    });
    await useJustGitStore.getState().executeNow({
      id: "op-1",
      worktreePath: "/repo",
      kind: { type: "commit", files: ["a.ts"], message: "feat: a" },
    });
    expect(useJustGitStore.getState().cliLogExpanded).toBe(true);

    useJustGitStore.setState({ cliLogExpanded: false });
    await useJustGitStore.getState().continueAfterConflict();
    expect(useJustGitStore.getState().cliLogExpanded).toBe(true);
  });

  it("records a cherry-pick result only when a completed plan carries progress", async () => {
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue(readySimulation);
    vi.mocked(tauriApi.applyPlan).mockResolvedValue(
      planOutcome(makeSnapshot("/repo", false), {
        sessionId: "s1",
        cherryPickTarget: "main",
        cherryPickProgress: [
          { hash: "a1", subject: "pick a", status: "applied", newHash: "n1" },
          { hash: "a2", subject: "pick b", status: "skipped", newHash: null },
        ],
      }),
    );
    await useJustGitStore.getState().executeNow({
      id: "op-1",
      worktreePath: "/repo",
      kind: {
        type: "cherryPick",
        commits: ["a1", "a2"],
        targetBranch: "main",
      },
    });
    expect(useJustGitStore.getState().cherryPickResult).toEqual({
      target: "main",
      commits: [
        { hash: "a1", subject: "pick a", status: "applied", newHash: "n1" },
        { hash: "a2", subject: "pick b", status: "skipped", newHash: null },
      ],
    });

    // A paused conflict keeps progress on the execution snapshot, not a result dialog.
    vi.mocked(tauriApi.applyPlan).mockResolvedValue(
      planOutcome(makeSnapshot("/repo", false), {
        sessionId: "s2",
        state: "conflictPaused",
        conflictedFiles: ["a.txt"],
        cherryPickTarget: "main",
        cherryPickProgress: [{ hash: "a1", subject: "pick a", status: "conflicted" }],
      }),
    );
    await useJustGitStore.getState().executeNow({
      id: "op-2",
      worktreePath: "/repo",
      kind: { type: "cherryPick", commits: ["a1"], targetBranch: "main" },
    });
    expect(useJustGitStore.getState().cherryPickResult).toBeNull();
    expect(useJustGitStore.getState().execution?.cherryPickProgress).toHaveLength(1);
  });

  it("openLogOnApply off leaves the log drawer state alone", async () => {
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue(readySimulation);
    vi.mocked(tauriApi.applyPlan).mockResolvedValue(
      planOutcome(makeSnapshot("/repo", false), { sessionId: "s1" }),
    );
    const store = useJustGitStore.getState();
    useJustGitStore.setState({
      cliLogExpanded: false,
      settings: {
        ...store.settings,
        global: { ...store.settings.global, openLogOnApply: false },
      },
    });
    await useJustGitStore.getState().executeNow({
      id: "op-1",
      worktreePath: "/repo",
      kind: { type: "commit", files: ["a.ts"], message: "feat: a" },
    });
    expect(useJustGitStore.getState().cliLogExpanded).toBe(false);
  });

  it("executeNow simulates first, applies, toasts success, and refreshes repo", async () => {
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue(readySimulation);
    vi.mocked(tauriApi.applyPlan).mockResolvedValue(
      planOutcome(makeSnapshot("/repo", false), { sessionId: "s1" }),
    );

    const op = {
      id: "op-1",
      worktreePath: "/repo",
      kind: { type: "commit" as const, files: ["a.ts"], message: "feat: a" },
    };
    await useJustGitStore.getState().executeNow(op);

    expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [op]);
    expect(tauriApi.applyPlan).toHaveBeenCalledWith("/repo", fingerprint, [op], "/repo");
    // the outcome already carried the converged snapshot: no follow-up round trip
    expect(tauriApi.getRepoSnapshot).not.toHaveBeenCalled();
    expect(useJustGitStore.getState().toast).toEqual({ code: "app.toast.completed" });
    expect(useJustGitStore.getState().errorBanner).toBeNull();
  });

  it("executeNow blocks apply and surfaces the Chinese reason when cannot apply", async () => {
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue({
      ...readySimulation,
      canApply: false,
      steps: [
        {
          ...readySimulation.steps[0],
          status: "invalid",
          message: {
            code: "sim.branch.checkedOutElsewhere",
            params: { branch: "feat/a", path: "/repo-wt" },
          },
        },
      ],
    });

    await useJustGitStore.getState().executeNow({
      id: "op-1",
      worktreePath: "/repo",
      kind: { type: "branchSwitch", branch: "feat/a" },
    });

    expect(tauriApi.applyPlan).not.toHaveBeenCalled();
    expect(useJustGitStore.getState().errorBanner).toContain("已在另一个 Worktree");
  });

  it("setActiveWorktree refreshes snapshot and defaults selection to latest commit when clean", async () => {
    const clean = makeSnapshot("/repo", false);
    clean.activeStatus.headOid = "bbb2222";
    clean.commits = [
      {
        hash: "bbb2222",
        shortHash: "bbb2222",
        parents: ["aaa1111"],
        message: "latest",
        author: "dev",
        date: "2026-12-15T11:00:00Z",
        refs: ["HEAD -> main"],
      },
    ];
    vi.mocked(tauriApi.getRepoSnapshot).mockResolvedValue(clean);

    await useJustGitStore.getState().setActiveWorktree("/repo-wt");

    expect(tauriApi.getRepoSnapshot).toHaveBeenCalledWith("/repo", "/repo-wt");
    expect(useJustGitStore.getState().activeWorktreePath).toBe("/repo-wt");
    expect(useJustGitStore.getState().selectedTarget).toEqual({
      type: "commit",
      hash: "bbb2222",
    });
  });

  it("loads settings and persists project worktreeRoot", async () => {
    vi.mocked(tauriApi.getSettings).mockResolvedValue({
      version: 1,
      global: { ...DEFAULT_SETTINGS.global, theme: "dark", locale: "en-US" },
      projects: {},
    });
    await useJustGitStore.getState().loadSettings();
    expect(useJustGitStore.getState().settings.global).toEqual({
      ...DEFAULT_SETTINGS.global,
      theme: "dark",
      locale: "en-US",
    });

    vi.mocked(tauriApi.saveSettings).mockResolvedValue(undefined);
    await useJustGitStore
      .getState()
      .updateProjectSettings("/repo/.git", { worktreeRoot: ".agents/worktree" });
    expect(useJustGitStore.getState().settings.projects["/repo/.git"]).toEqual({
      worktreeRoot: ".agents/worktree",
    });
    expect(tauriApi.saveSettings).toHaveBeenCalledWith({
      version: 1,
      global: { ...DEFAULT_SETTINGS.global, theme: "dark", locale: "en-US" },
      projects: { "/repo/.git": { worktreeRoot: ".agents/worktree" } },
    });
  });

  it("removeRecentProject updates localStorage", () => {
    useJustGitStore.setState({
      recentProjects: [
        { path: "/a", name: "a", lastOpenedAt: "2026-12-15T00:00:00Z" },
        { path: "/b", name: "b", lastOpenedAt: "2026-12-15T00:00:00Z" },
      ],
    });
    useJustGitStore.getState().removeRecentProject("/a");
    expect(useJustGitStore.getState().recentProjects.map((p) => p.path)).toEqual(["/b"]);
    expect(localStorage.getItem("justgit:recent-projects")).toContain("/b");
  });

  it("ignores an older refresh response that arrives after a newer one", async () => {
    const before = makeSnapshot("/repo", true);
    useJustGitStore.setState({ snapshot: before, repoRevision: 0 });
    let resolveFirst!: (value: typeof before.activeStatus) => void;
    let resolveSecond!: (value: typeof before.activeStatus) => void;
    vi.mocked(tauriApi.getWorktreeStatus)
      .mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)))
      .mockImplementationOnce(() => new Promise((resolve) => (resolveSecond = resolve)));
    const first = useJustGitStore.getState().refreshRepo(["/repo/src/a.ts"]);
    const second = useJustGitStore.getState().refreshRepo(["/repo/src/b.ts"]);
    const newer = { ...before.activeStatus, files: [] };
    resolveSecond(newer);
    await second;
    resolveFirst({ ...before.activeStatus, files: [...before.activeStatus.files] });
    await first;

    expect(useJustGitStore.getState().snapshot?.activeStatus).toEqual(newer);
    expect(useJustGitStore.getState().repoRevision).toBeGreaterThan(0);
  });

  it("an older openRepo response cannot switch the active repository", async () => {
    let resolveFirst!: (value: RepoSnapshot) => void;
    vi.mocked(tauriApi.openRepository)
      .mockImplementationOnce(() => new Promise((resolve) => (resolveFirst = resolve)))
      .mockResolvedValueOnce(makeSnapshot("/repoB"));

    const first = useJustGitStore.getState().openRepo("/repoA");
    const second = useJustGitStore.getState().openRepo("/repoB");
    await second;
    resolveFirst(makeSnapshot("/repoA"));
    await first;

    expect(useJustGitStore.getState().repoPath).toBe("/repoB");
    expect(useJustGitStore.getState().snapshot?.repoPath).toBe("/repoB");
  });

  it("a failed settings load blocks updates instead of overwriting with defaults", async () => {
    vi.mocked(tauriApi.getSettings).mockRejectedValue({
      code: "io_error",
      detail: "unreadable",
    });
    await useJustGitStore.getState().loadSettings();
    expect(useJustGitStore.getState().settingsLoadFailed).toBe(true);
    expect(useJustGitStore.getState().settingsError).toContain("unreadable");
    const before = useJustGitStore.getState().settings.global.theme;

    const ok = await useJustGitStore
      .getState()
      .updateGlobalSettings({ theme: before === "dark" ? "light" : "dark" });

    expect(ok).toBe(false);
    expect(tauriApi.saveSettings).not.toHaveBeenCalled();
    expect(useJustGitStore.getState().settings.global.theme).toBe(before);
  });

  it("keeps the settings-load refusal visible after the modal clears its banner", async () => {
    vi.mocked(tauriApi.getSettings).mockRejectedValue({
      code: "io_error",
      detail: "unreadable",
    });
    await useJustGitStore.getState().loadSettings();
    useJustGitStore.getState().clearSettingsError();

    const ok = await useJustGitStore.getState().updateProjectSettings("/repo/.git", {
      worktreeRoot: ".wt",
    });

    expect(ok).toBe(false);
    expect(useJustGitStore.getState().settingsError).not.toBeNull();
    expect(tauriApi.saveSettings).not.toHaveBeenCalled();
    expect(await useJustGitStore.getState().resetGlobalSettings()).toBe(false);
    expect(tauriApi.saveSettings).not.toHaveBeenCalled();
  });

  it("ignores a write outcome that arrives after switching repository", async () => {
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue(readySimulation);
    let resolveApply!: (value: ReturnType<typeof planOutcome>) => void;
    let applyStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      applyStarted = resolve;
    });
    vi.mocked(tauriApi.applyPlan).mockImplementationOnce(() => {
      applyStarted();
      return new Promise((resolve) => {
        resolveApply = resolve;
      });
    });
    vi.mocked(tauriApi.openRepository).mockResolvedValue(makeSnapshot("/repoB"));

    const pending = useJustGitStore.getState().executeNow({
      id: "op-1",
      worktreePath: "/repo",
      kind: { type: "commit", files: ["a.ts"], message: "feat: a" },
    });
    await started;
    await useJustGitStore.getState().openRepo("/repoB");
    resolveApply(planOutcome(makeSnapshot("/repo"), { sessionId: "old-session" }));
    await pending;

    const state = useJustGitStore.getState();
    expect(state.repoPath).toBe("/repoB");
    expect(state.snapshot?.repoPath).toBe("/repoB");
    expect(state.execution).toBeNull();
  });

  it("an older CLI-log query cannot overwrite logs from a completed write", async () => {
    let resolveLogs!: (logs: CommandLogEntry[]) => void;
    vi.mocked(tauriApi.queryCliLogs).mockImplementationOnce(
      () =>
        new Promise<CommandLogEntry[]>((resolve) => {
          resolveLogs = resolve;
        }),
    );
    const load = useJustGitStore.getState().loadCliLogs();
    const fresh: CommandLogEntry = {
      id: "fresh",
      timestamp: "2026-12-18T00:00:00Z",
      repoPath: "/repo",
      opKind: "commit",
      summary: { code: "exec.log.commit" },
      command: "git commit -m fresh",
      args: ["commit", "-m", "fresh"],
      exitCode: 0,
      durationMs: 1,
    };
    const old: CommandLogEntry = { ...fresh, id: "old", command: "git commit -m old" };
    const outcome = planOutcome(makeSnapshot("/repo", false), { sessionId: "fresh-session" });
    outcome.logs = [fresh];
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue(readySimulation);
    vi.mocked(tauriApi.applyPlan).mockResolvedValue(outcome);
    await useJustGitStore.getState().executeNow({
      id: "op-1",
      worktreePath: "/repo",
      kind: { type: "commit", files: ["a.ts"], message: "feat: a" },
    });
    resolveLogs([old]);
    await load;

    expect(useJustGitStore.getState().cliLogs).toEqual([fresh]);
  });

  it("withdraws undo eligibility when rolling back a completed plan is refused", async () => {
    useJustGitStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        global: { ...DEFAULT_SETTINGS.global, locale: "zh-CN" },
      },
      execution: {
        sessionId: "s",
        state: "completed",
        currentIndex: 1,
        totalSteps: 1,
        conflictedFiles: [],
        warnings: [],
        canUndo: true,
      },
    });
    vi.mocked(tauriApi.rollbackWholePlan).mockRejectedValue({
      code: "fingerprint_mismatch",
    });

    await useJustGitStore.getState().rollbackWholePlan();

    const state = useJustGitStore.getState();
    expect(state.execution?.canUndo).toBe(false);
    expect(state.errorBanner).toContain("仓库状态");
  });

  it("withdraws the previous Undo as soon as another write starts", async () => {
    useJustGitStore.setState({
      execution: {
        sessionId: "previous",
        state: "completed",
        currentIndex: 1,
        totalSteps: 1,
        conflictedFiles: [],
        warnings: [],
        canUndo: true,
      },
      toast: { code: "app.toast.completed" },
    });
    vi.mocked(tauriApi.simulatePlan).mockReturnValue(new Promise(() => {}));

    void useJustGitStore.getState().executeNow({
      id: "next",
      worktreePath: "/repo",
      kind: { type: "stage", files: ["a.ts"] },
    });

    expect(useJustGitStore.getState().execution?.canUndo).toBe(false);
    expect(useJustGitStore.getState().toast).toBeNull();
  });
});
