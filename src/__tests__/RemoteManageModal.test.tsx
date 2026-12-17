import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { RemoteManageModal } from "../components/GuidedModals";
import { useJustGitStore, DEFAULT_SETTINGS } from "../store/useJustGitStore";
import * as tauriApi from "../api/tauri";

vi.mock("../api/tauri", () => ({
  fetchRemoteUrls: vi.fn(async () => []),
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

    fireEvent.change(input, { target: { value: "git@host:x.git" } });
    fireEvent.click(screen.getByRole("button", { name: "设为" }));
    const queue = useJustGitStore.getState().planQueue;
    expect(queue).toHaveLength(1);
    expect(queue[0].kind).toEqual({
      type: "remoteSetUrl",
      name: "origin",
      url: "git@host:x.git",
    });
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
    fireEvent.click(screen.getByTestId("remote-add-submit"));
    const queue = useJustGitStore.getState().planQueue;
    expect(queue).toHaveLength(1);
    expect(queue[0].kind).toEqual({
      type: "remoteAdd",
      name: "upstream",
      url: "https://example.com/x.git",
    });
  });

  it("queues a remote delete from the row", async () => {
    vi.mocked(tauriApi.fetchRemoteUrls).mockResolvedValue([
      { name: "origin", url: "https://example.com/x.git" },
    ]);
    render(<RemoteManageModal isOpen onClose={() => {}} />);

    await screen.findByTestId("remote-manage-row");
    fireEvent.click(screen.getByTestId("remote-delete-origin"));
    expect(useJustGitStore.getState().planQueue[0]?.kind).toEqual({
      type: "remoteDelete",
      name: "origin",
    });
  });
});
