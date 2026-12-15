import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AboutTab } from "../components/settings/AboutTab";
import { useJustGitStore } from "../store/useJustGitStore";
import * as updaterApi from "../api/updater";
import * as tauriApi from "../api/tauri";

vi.mock("../api/updater", () => ({
  checkForUpdate: vi.fn(),
  downloadAndInstallUpdate: vi.fn(),
  relaunchApp: vi.fn(),
}));

vi.mock("../api/tauri", () => ({
  getSettingsPath: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(tauriApi.getSettingsPath).mockResolvedValue(
    "/Users/me/.justgit/settings.json"
  );
  useJustGitStore.setState({
    updatePhase: "idle",
    updateInfo: null,
    updateProgress: null,
    updateError: null,
  });
});

describe("updater", () => {
  it("checks, installs with progress and relaunches", async () => {
    vi.mocked(updaterApi.checkForUpdate).mockResolvedValue({
      version: "0.2.0",
      currentVersion: "0.1.0",
      date: "2026-12-16T00:00:00Z",
      body: "notes",
    });
    let finish: () => void = () => {};
    vi.mocked(updaterApi.downloadAndInstallUpdate).mockImplementation(
      (onProgress) =>
        new Promise<void>((resolve) => {
          onProgress(0.4);
          finish = resolve;
        })
    );
    vi.mocked(updaterApi.relaunchApp).mockResolvedValue(undefined);
    render(<AboutTab />);
    expect(screen.getByTestId("update-status")).toHaveTextContent(
      "尚未检查更新"
    );
    fireEvent.click(screen.getByTestId("update-check"));
    expect(await screen.findByTestId("update-install")).toBeInTheDocument();
    expect(screen.getByTestId("update-status")).toHaveTextContent("v0.2.0");
    fireEvent.click(screen.getByTestId("update-install"));
    await waitFor(() =>
      expect(screen.getByTestId("update-status")).toHaveTextContent("40%")
    );
    finish();
    expect(
      await screen.findByRole("button", { name: "重启应用" })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重启应用" }));
    await waitFor(() => expect(updaterApi.relaunchApp).toHaveBeenCalled());
  });

  it("reports up to date when no update exists", async () => {
    vi.mocked(updaterApi.checkForUpdate).mockResolvedValue(null);
    render(<AboutTab />);
    fireEvent.click(screen.getByTestId("update-check"));
    expect(await screen.findByTestId("update-status")).toHaveTextContent(
      "已是最新版本"
    );
  });

  it("shows check failures and recovers on retry", async () => {
    vi.mocked(updaterApi.checkForUpdate)
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce({
        version: "0.2.0",
        currentVersion: "0.1.0",
        date: null,
        body: null,
      });
    render(<AboutTab />);
    fireEvent.click(screen.getByTestId("update-check"));
    expect(await screen.findByTestId("update-status")).toHaveTextContent(
      "network down"
    );
    fireEvent.click(screen.getByTestId("update-check"));
    expect(await screen.findByTestId("update-install")).toBeInTheDocument();
  });

  it("shows install failures inline", async () => {
    vi.mocked(updaterApi.checkForUpdate).mockResolvedValue({
      version: "0.2.0",
      currentVersion: "0.1.0",
      date: null,
      body: null,
    });
    vi.mocked(updaterApi.downloadAndInstallUpdate).mockRejectedValue(
      new Error("signature mismatch")
    );
    render(<AboutTab />);
    fireEvent.click(screen.getByTestId("update-check"));
    fireEvent.click(await screen.findByTestId("update-install"));
    expect(await screen.findByTestId("update-status")).toHaveTextContent(
      "signature mismatch"
    );
  });

  it("silent startup checks never surface errors or results", async () => {
    vi.mocked(updaterApi.checkForUpdate).mockRejectedValue(new Error("offline"));
    await useJustGitStore.getState().checkForUpdate(true);
    expect(useJustGitStore.getState().updatePhase).toBe("idle");
    vi.mocked(updaterApi.checkForUpdate).mockResolvedValue(null);
    await useJustGitStore.getState().checkForUpdate(true);
    expect(useJustGitStore.getState().updatePhase).toBe("idle");
  });
});
