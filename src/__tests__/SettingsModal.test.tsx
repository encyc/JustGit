import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { SettingsModal, type SettingsTab } from "../components/settings/SettingsModal";
import { useJustGitStore, DEFAULT_SETTINGS } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";
import * as ghApi from "../api/github";
import { usePrStore } from "../store/usePrStore";
import type { RepoSnapshot } from "../types/git";
import pkg from "../../package.json";

vi.mock("../api/tauri", () => ({
  pickRepositoryFolder: vi.fn(),
  checkGitVersion: vi.fn(),
  getSettings: vi.fn(),
  getSettingsPath: vi.fn(),
  saveSettings: vi.fn(),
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
  fetchLocalConfig: vi.fn(async () => []),
}));

vi.mock("../api/provider", () => ({
  repoInfo: vi.fn(),
  prList: vi.fn(),
  prForBranch: vi.fn(),
  prView: vi.fn(),
  prDiff: vi.fn(),
  prPrefill: vi.fn(),
  prCreate: vi.fn(),
  prComment: vi.fn(),
  prResolveThread: vi.fn(),
  prReview: vi.fn(),
  prMerge: vi.fn(),
  prClose: vi.fn(),
  prReopen: vi.fn(),
  prReady: vi.fn(),
  providerCredentials: vi.fn().mockResolvedValue([]),
  providerSaveToken: vi.fn(),
  providerClearToken: vi.fn(),
  providerTestToken: vi.fn(),
}));

vi.mock("../api/github", () => ({
  ghStatus: vi.fn(),
  ghAuthStatus: vi.fn(),
  ghAuthLogin: vi.fn(),
  ghAuthCancel: vi.fn(),
  ghAuthLogout: vi.fn(),
  ghAuthSwitch: vi.fn(),
  onGhAuthCode: vi.fn(),
  openExternal: vi.fn(),
  ghRepoInfo: vi.fn(),
  ghPrList: vi.fn(),
  ghPrForBranch: vi.fn(),
  ghPrView: vi.fn(),
  ghPrDiff: vi.fn(),
  ghPrPrefill: vi.fn(),
  ghPrCreate: vi.fn(),
  ghPrComment: vi.fn(),
  ghPrResolveThread: vi.fn(),
  ghPrReview: vi.fn(),
  ghPrMerge: vi.fn(),
  ghPrClose: vi.fn(),
  ghPrReopen: vi.fn(),
  ghPrReady: vi.fn(),
}));

function makeSnapshot(): RepoSnapshot {
  return {
    repoPath: "/repo",
    commonDir: "/repo/.git",
    worktrees: [
      {
        path: "/repo",
        headOid: "aaa1111",
        branch: "main",
        isMain: true,
        isBare: false,
        isDirty: false,
        dirtyCount: 0,
      },
    ],
    branches: [],
    commits: [],
    activeStatus: {
      branch: "main",
      headOid: "aaa1111",
      ahead: 0,
      behind: 0,
      files: [],
      hasConflicts: false,
      operationInProgress: "none",
    },
    recovery: null,
  };
}

function Harness({ tab = "appearance" }: { tab?: SettingsTab }) {
  const [open, setOpen] = useState(true);
  const [current, setCurrent] = useState<SettingsTab>(tab);
  if (!open) return null;
  return (
    <SettingsModal
      isOpen={open}
      tab={current}
      onTabChange={setCurrent}
      onClose={() => setOpen(false)}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(tauriApi.saveSettings).mockResolvedValue(undefined);
  usePrStore.getState().reset();
  vi.mocked(ghApi.onGhAuthCode).mockResolvedValue(() => {});
  vi.mocked(ghApi.ghStatus).mockResolvedValue({
    installed: true,
    version: "2.73.0",
    tooOld: false,
    auth: { hosts: [] },
  });
  vi.mocked(tauriApi.getSettingsPath).mockResolvedValue(
    "/home/me/.justgit/settings.json"
  );
  useJustGitStore.setState({
    activeView: "workspace",
    repoPath: "/repo",
    activeWorktreePath: "/repo",
    snapshot: makeSnapshot(),
    settings: DEFAULT_SETTINGS,
    errorBanner: null,
    cliLogExpanded: false,
  });
});

describe("SettingsModal", () => {
  it("shows the global tabs and the appearance params", () => {
    render(<Harness />);
    expect(screen.getByTestId("settings-modal")).toBeInTheDocument();
    expect(screen.getByTestId("settings-tab-appearance")).toBeInTheDocument();
    expect(screen.getByTestId("settings-tab-about")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "深色" })).toBeInTheDocument();
  });

  it("switches the pane when a rail tab is clicked", () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId("settings-tab-about"));
    expect(screen.getByTestId("settings-pane")).toHaveTextContent("关于");
  });

  it("changing the theme saves immediately", async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "深色" }));
    await waitFor(() => expect(tauriApi.saveSettings).toHaveBeenCalled());
    expect(useJustGitStore.getState().settings.global.theme).toBe("dark");
  });

  it("hides the current-project group when no repository is open", () => {
    useJustGitStore.setState({ activeView: "projects" });
    render(<Harness />);
    expect(
      screen.queryByTestId("settings-tab-project.worktree")
    ).not.toBeInTheDocument();
  });

  it("shows the current-project group with the repo name in the workspace", () => {
    render(<Harness />);
    expect(
      screen.getByTestId("settings-tab-project.worktree")
    ).toBeInTheDocument();
    expect(screen.getByText("当前项目 · repo")).toBeInTheDocument();
  });

  it("falls back to appearance when the retained tab is a project tab but no project is open", () => {
    useJustGitStore.setState({ activeView: "projects" });
    render(<Harness tab="project.worktree" />);
    expect(screen.getByTestId("settings-pane")).toHaveTextContent("外观");
  });

  it("changes the history limit and the auto-expand switch", async () => {
    vi.mocked(tauriApi.queryCliLogs).mockResolvedValue([]);
    render(<Harness tab="logs" />);
    fireEvent.click(screen.getByRole("button", { name: "200" }));
    await waitFor(() =>
      expect(useJustGitStore.getState().settings.global.cliLogLimit).toBe(200)
    );
    expect(tauriApi.queryCliLogs).toHaveBeenCalledWith("/repo", null, 200);
    fireEvent.click(
      screen.getByRole("switch", { name: "执行完成后自动展开日志抽屉" })
    );
    await waitFor(() =>
      expect(useJustGitStore.getState().settings.global.openLogOnApply).toBe(
        true
      )
    );
  });

  it("toggles git behavior defaults and saves", async () => {
    render(<Harness tab="git" />);
    fireEvent.click(screen.getByRole("switch", { name: "Fetch 默认 --prune" }));
    await waitFor(() =>
      expect(useJustGitStore.getState().settings.global.fetchPrune).toBe(true)
    );
    fireEvent.click(
      screen.getByRole("switch", { name: "Push 默认 --set-upstream" })
    );
    await waitFor(() =>
      expect(useJustGitStore.getState().settings.global.pushSetUpstream).toBe(
        false
      )
    );
  });

  it("persists the default diff view and scope", async () => {
    render(<Harness tab="diff" />);
    fireEvent.click(screen.getByRole("button", { name: "并排" }));
    await waitFor(() =>
      expect(useJustGitStore.getState().settings.global.diffViewMode).toBe("split")
    );
    fireEvent.click(screen.getByRole("button", { name: "整个文件" }));
    await waitFor(() =>
      expect(useJustGitStore.getState().settings.global.diffScope).toBe("full")
    );
  });

  it("rejects a '.' worktree root and saves a valid one", async () => {
    render(<Harness tab="project.worktree" />);
    const input = screen.getByLabelText("Worktree 默认目录");
    expect(input).toHaveAttribute("placeholder", ".worktrees");
    fireEvent.change(input, { target: { value: "." } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(
      screen.getByText("请输入仓库内的相对路径（不能是绝对路径或包含 ..）。")
    ).toBeInTheDocument();
    expect(tauriApi.saveSettings).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: ".wt" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(screen.getByTestId("worktree-saved")).toBeInTheDocument()
    );
    expect(useJustGitStore.getState().settings.projects["/repo/.git"]).toEqual({
      worktreeRoot: ".wt",
    });
  });

  it("shows the inline error and no saved marker when the backend rejects the save", async () => {
    vi.mocked(tauriApi.saveSettings).mockRejectedValue({
      code: "settings_root_parent",
      params: {},
    });
    render(<Harness tab="project.worktree" />);
    fireEvent.change(screen.getByPlaceholderText(".worktrees"), {
      target: { value: ".wt" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(screen.getByTestId("settings-error")).toBeInTheDocument()
    );
    expect(screen.queryByTestId("worktree-saved")).not.toBeInTheDocument();
  });

  it("shows git version and settings path, and restores global defaults after confirmation", async () => {
    vi.mocked(tauriApi.getSettingsPath).mockResolvedValue(
      "/Users/me/.justgit/settings.json"
    );
    useJustGitStore.setState({
      gitVersion: { major: 2, minor: 54, patch: 0, raw: "git version 2.54.0" },
      settings: {
        ...DEFAULT_SETTINGS,
        global: {
          ...DEFAULT_SETTINGS.global,
          theme: "dark",
          cliLogLimit: 500,
        },
      },
    });
    render(<Harness tab="about" />);
    expect(screen.getByText("2.54.0")).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.getByText("/Users/me/.justgit/settings.json")
      ).toBeInTheDocument()
    );
    // the app version travels with package.json; never hard-code it here
    expect(screen.getByText(pkg.version)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "恢复默认" }));
    fireEvent.click(screen.getByRole("button", { name: "确认恢复" }));
    await waitFor(() => expect(tauriApi.saveSettings).toHaveBeenCalled());
    expect(useJustGitStore.getState().settings.global).toEqual(
      DEFAULT_SETTINGS.global
    );
    expect(
      await screen.findByTestId("about-reset-done")
    ).toBeInTheDocument();
    // a later settings change invalidates the "defaults restored" marker
    vi.mocked(tauriApi.saveSettings).mockResolvedValue(undefined);
    await useJustGitStore.getState().updateGlobalSettings({ theme: "dark" });
    await waitFor(() =>
      expect(screen.queryByTestId("about-reset-done")).not.toBeInTheDocument()
    );
  });

  it("moves focus into the dialog when it opens", () => {
    render(<Harness />);
    expect(document.activeElement).toBe(screen.getByRole("dialog"));
  });

  it("shows the GitHub auth tab from the rail", async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "代码托管" }));
    expect(await screen.findByTestId("providers-panel")).toBeInTheDocument();
    expect(await screen.findByTestId("gh-auth-panel")).toBeInTheDocument();
  });

  it("closes on Escape and on overlay click", () => {
    render(<Harness />);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("settings-modal")).not.toBeInTheDocument();

    render(<Harness />);
    fireEvent.click(screen.getByTestId("settings-modal"));
    expect(screen.queryByTestId("settings-modal")).not.toBeInTheDocument();
  });

  it("groups the appearance controls with accessible names", () => {
    render(<Harness tab="appearance" />);
    expect(screen.getByRole("group", { name: "主题" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "语言" })).toBeInTheDocument();
  });

  it("shows only settings errors inside the modal, not unrelated global errors", async () => {
    vi.mocked(tauriApi.saveSettings).mockRejectedValue({
      code: "io_error",
      detail: "read-only",
    });
    useJustGitStore.setState({ errorBanner: "unrelated git failure" });
    render(<Harness tab="appearance" />);
    // unrelated global banner never appears inside the settings modal
    expect(screen.queryByText("unrelated git failure")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "深色" }));
    expect(await screen.findByTestId("settings-error")).toHaveTextContent(
      "read-only"
    );
    // saved successfully next time: the settings error clears, the global banner does not
    vi.mocked(tauriApi.saveSettings).mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole("button", { name: "浅色" }));
    await waitFor(() =>
      expect(screen.queryByTestId("settings-error")).not.toBeInTheDocument()
    );
    expect(useJustGitStore.getState().errorBanner).toBe("unrelated git failure");
  });
});
