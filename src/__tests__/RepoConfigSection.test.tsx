import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { RepoConfigSection } from "../components/settings/RepoConfigSection";
import { useJustGitStore, DEFAULT_SETTINGS } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";

vi.mock("../api/tauri", () => ({
  fetchLocalConfig: vi.fn(async () => []),
  simulatePlan: vi.fn(async () => ({
    fingerprint: { branchHeads: {}, worktreeStatuses: {} },
    steps: [],
    virtualCommits: [],
    virtualRefs: {},
    canApply: false,
  })),
  applyPlan: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  useJustGitStore.setState({
    repoPath: "/repo",
    activeWorktreePath: "/repo",
    planQueue: [],
    settings: DEFAULT_SETTINGS,
  });
});

describe("RepoConfigSection", () => {
  it("says it needs a repository when none is open", () => {
    useJustGitStore.setState({ repoPath: null, activeWorktreePath: null });
    render(<RepoConfigSection />);
    expect(screen.getByText("打开仓库后可编辑仓库级配置。")).toBeInTheDocument();
    expect(tauriApi.fetchLocalConfig).not.toHaveBeenCalled();
  });

  it("prefills the commit identity and applies a configSet edit", async () => {
    vi.mocked(tauriApi.fetchLocalConfig).mockResolvedValue([
      { key: "user.name", value: "Base Name" },
      { key: "user.email", value: "base@justgit.dev" },
    ]);
    render(<RepoConfigSection />);

    const name = await screen.findByTestId("repo-config-name");
    expect(name).toHaveValue("Base Name");
    expect(screen.getByTestId("repo-config-email")).toHaveValue(
      "base@justgit.dev"
    );
    // rows list every local entry
    expect(screen.getAllByTestId("repo-config-row")).toHaveLength(2);

    fireEvent.change(name, { target: { value: "Renamed" } });
    fireEvent.click(screen.getByTestId("repo-config-name-set"));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: {
            type: "configSet",
            key: "user.name",
            value: "Renamed",
          },
        }),
      ])
    );
  });

  it("applies an unset when the value is cleared", async () => {
    vi.mocked(tauriApi.fetchLocalConfig).mockResolvedValue([
      { key: "user.name", value: "Base Name" },
    ]);
    render(<RepoConfigSection />);

    const name = await screen.findByTestId("repo-config-name");
    fireEvent.change(name, { target: { value: "" } });
    fireEvent.click(screen.getByTestId("repo-config-name-set"));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: {
            type: "configSet",
            key: "user.name",
            value: null,
          },
        }),
      ])
    );
    // the row's own remove button unsets directly
    fireEvent.click(screen.getByTestId("repo-config-name-unset"));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledTimes(2)
    );
  });
});
