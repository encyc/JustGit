import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ProvidersPanel } from "../components/providers/ProvidersPanel";
import * as prApi from "../api/provider";
import * as ghApi from "../api/github";
import { usePrStore } from "../store/usePrStore";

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
  providerCredentials: vi.fn(),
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
  onGhAuthCode: vi.fn().mockResolvedValue(() => {}),
}));

vi.mock("../api/tauri", () => ({
  openExternal: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  usePrStore.getState().reset();
  vi.mocked(ghApi.ghStatus).mockResolvedValue({
    installed: true,
    version: "2.45.0",
    tooOld: false,
    auth: { hosts: [] },
  });
  vi.mocked(prApi.providerCredentials).mockResolvedValue([]);
});

describe("ProvidersPanel", () => {
  it("loads credentials and saves, tests, and clears a Gitee token", async () => {
    vi.mocked(prApi.providerSaveToken).mockResolvedValue([
      {
        provider: "gitee",
        host: "gitee.com",
        hasToken: true,
        tokenMasked: "tok***123",
      },
    ]);
    vi.mocked(prApi.providerTestToken).mockResolvedValue({ login: "alice" });
    vi.mocked(prApi.providerClearToken).mockResolvedValue([]);

    render(<ProvidersPanel />);
    const gitee = await screen.findByTestId("provider-section-gitee");
    const input = gitee.querySelector('input[type="password"]') as HTMLInputElement;
    fireEvent.change(input, { target: { value: "secret-token" } });

    const testBtn = Array.from(gitee.querySelectorAll("button")).find(
      (b) => b.textContent === "测试连接"
    )!;
    fireEvent.click(testBtn);
    await waitFor(() =>
      expect(prApi.providerTestToken).toHaveBeenCalledWith(
        "gitee",
        "gitee.com",
        "secret-token"
      )
    );
    expect(await screen.findByText(/alice/)).toBeInTheDocument();

    const saveBtn = Array.from(gitee.querySelectorAll("button")).find(
      (b) => b.textContent === "保存"
    )!;
    fireEvent.click(saveBtn);
    await waitFor(() =>
      expect(prApi.providerSaveToken).toHaveBeenCalledWith(
        "gitee",
        "gitee.com",
        "secret-token"
      )
    );
    expect(await screen.findByText("已配置 (tok***123)")).toBeInTheDocument();

    const clearBtn = Array.from(gitee.querySelectorAll("button")).find(
      (b) => b.textContent === "清除"
    )!;
    fireEvent.click(clearBtn);
    await waitFor(() =>
      expect(prApi.providerClearToken).toHaveBeenCalledWith(
        "gitee",
        "gitee.com"
      )
    );
  });
});
