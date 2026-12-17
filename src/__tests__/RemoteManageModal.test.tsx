import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { RemoteManageModal } from "../components/GuidedModals";
import { useJustGitStore, DEFAULT_SETTINGS } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";

vi.mock("../api/tauri", () => ({
  fetchRemoteUrls: vi.fn(async () => []),
  simulatePlan: vi.fn(),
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

describe("RemoteManageModal", () => {
  it("lists each remote with its URL and queues a set-url edit", async () => {
    vi.mocked(tauriApi.fetchRemoteUrls).mockResolvedValue([
      { name: "origin", url: "https://old.example.com/x.git" },
    ]);
    render(<RemoteManageModal isOpen onClose={() => {}} />);

    const row = await screen.findByTestId("remote-manage-row");
    expect(row).toBeInTheDocument();
    const input = screen.getByTestId("remote-url-origin");
    expect(input).toHaveAttribute("placeholder", "https://old.example.com/x.git");

    vi.mocked(tauriApi.simulatePlan).mockResolvedValue({
      fingerprint: { branchHeads: {}, worktreeStatuses: {} },
      steps: [],
      virtualCommits: [],
      virtualRefs: {},
      canApply: true,
    });
    fireEvent.change(input, { target: { value: "git@host:x.git" } });
    fireEvent.click(screen.getByRole("button", { name: "设为" }));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: {
            type: "remoteSetUrl",
            name: "origin",
            url: "git@host:x.git",
          },
        }),
      ])
    );
  });

  it("queues a remote add from the bottom form", async () => {
    vi.mocked(tauriApi.fetchRemoteUrls).mockResolvedValue([]);
    render(<RemoteManageModal isOpen onClose={() => {}} />);

    expect(await screen.findByText("还没有远端。")).toBeInTheDocument();
    fireEvent.change(screen.getByTestId("remote-add-name"), {
      target: { value: "upstream" },
    });
    fireEvent.change(screen.getByTestId("remote-add-url"), {
      target: { value: "https://example.com/x.git" },
    });
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue({
      fingerprint: { branchHeads: {}, worktreeStatuses: {} },
      steps: [],
      virtualCommits: [],
      virtualRefs: {},
      canApply: true,
    });
    fireEvent.click(screen.getByTestId("remote-add-submit"));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: {
            type: "remoteAdd",
            name: "upstream",
            url: "https://example.com/x.git",
          },
        }),
      ])
    );
  });

  it("queues a remote delete from the row", async () => {
    vi.mocked(tauriApi.fetchRemoteUrls).mockResolvedValue([
      { name: "origin", url: "https://example.com/x.git" },
    ]);
    render(<RemoteManageModal isOpen onClose={() => {}} />);

    await screen.findByTestId("remote-manage-row");
    vi.mocked(tauriApi.simulatePlan).mockResolvedValue({
      fingerprint: { branchHeads: {}, worktreeStatuses: {} },
      steps: [],
      virtualCommits: [],
      virtualRefs: {},
      canApply: true,
    });
    fireEvent.click(screen.getByTestId("remote-delete-origin"));
    await waitFor(() =>
      expect(tauriApi.simulatePlan).toHaveBeenCalledWith("/repo", [
        expect.objectContaining({
          kind: { type: "remoteDelete", name: "origin" },
        }),
      ])
    );
  });
});
