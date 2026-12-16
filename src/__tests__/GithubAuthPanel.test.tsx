import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { GithubAuthPanel } from "../components/providers/GithubAuthPanel";
import { usePrStore } from "../store/usePrStore";
import * as ghApi from "../api/github";
import * as tauriApi from "../api/tauri";
import type { AuthStatus } from "../types/provider";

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

vi.mock("../api/tauri", () => ({ openExternal: vi.fn() }));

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

const singleAccount: AuthStatus = {
  hosts: [
    {
      host: "github.com",
      accounts: [
        {
          login: "encyc",
          active: true,
          source: "keyring",
          tokenMasked: "gho_****",
          scopes: ["repo"],
          missingRepoScope: false,
          problem: null,
        },
      ],
    },
  ],
};

const twoAccounts: AuthStatus = {
  hosts: [
    {
      host: "github.com",
      accounts: [
        {
          login: "encyc",
          active: true,
          source: "keyring",
          tokenMasked: "gho_****",
          scopes: ["repo"],
          missingRepoScope: false,
          problem: null,
        },
        {
          login: "alice",
          active: false,
          source: "plainText",
          tokenMasked: null,
          scopes: ["read:org"],
          missingRepoScope: true,
          problem: null,
        },
      ],
    },
  ],
};

let capturedHandler: ((payload: { host: string; code: string }) => void) | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  capturedHandler = null;
  usePrStore.getState().reset();
  vi.mocked(ghApi.onGhAuthCode).mockImplementation(async (handler) => {
    capturedHandler = handler;
    return () => {};
  });
  vi.mocked(tauriApi.openExternal).mockResolvedValue(undefined);
});

describe("GithubAuthPanel", () => {
  it("shows the install guide when gh is missing", async () => {
    vi.mocked(ghApi.ghStatus).mockResolvedValue({
      installed: false,
      version: null,
      tooOld: false,
      auth: { hosts: [] },
    });
    render(<GithubAuthPanel />);
    expect(await screen.findByText(/未安装 gh/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "复制" })).toBeInTheDocument();
  });

  it("lists accounts with active badge, source and missing-scope hint", async () => {
    vi.mocked(ghApi.ghStatus).mockResolvedValue({
      installed: true,
      version: "2.73.0",
      tooOld: false,
      auth: twoAccounts,
    });
    render(<GithubAuthPanel />);
    expect(await screen.findByText("encyc")).toBeInTheDocument();
    expect(screen.getByText("活跃")).toBeInTheDocument();
    expect(screen.getByText("alice")).toBeInTheDocument();
    expect(screen.getByText(/明文文件/)).toBeInTheDocument();
    expect(screen.getByText(/缺少 repo scope/)).toBeInTheDocument();
  });

  it("shows the one-time code emitted during login and can cancel", async () => {
    vi.mocked(ghApi.ghStatus).mockResolvedValue({
      installed: true,
      version: "2.73.0",
      tooOld: false,
      auth: { hosts: [] },
    });
    let resolveLogin: (status: AuthStatus) => void = () => {};
    vi.mocked(ghApi.ghAuthLogin).mockImplementation(
      () =>
        new Promise<AuthStatus>((resolve) => {
          resolveLogin = resolve;
        })
    );
    vi.mocked(ghApi.ghAuthCancel).mockResolvedValue(undefined);
    render(<GithubAuthPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "登录 GitHub 账号" }));
    await waitFor(() => expect(ghApi.ghAuthLogin).toHaveBeenCalledWith("github.com"));
    await act(async () => {
      capturedHandler?.({ host: "github.com", code: "ABCD-1234" });
    });
    expect(await screen.findByText("ABCD-1234")).toBeInTheDocument();
    expect(tauriApi.openExternal).toHaveBeenCalledWith("https://github.com/login/device");
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(ghApi.ghAuthCancel).toHaveBeenCalled();
    await act(async () => {
      resolveLogin({ hosts: [] });
    });
  });

  it("confirms logout before calling ghAuthLogout", async () => {
    vi.mocked(ghApi.ghStatus).mockResolvedValue({
      installed: true,
      version: "2.73.0",
      tooOld: false,
      auth: singleAccount,
    });
    vi.mocked(ghApi.ghAuthLogout).mockResolvedValue({ hosts: [] });
    render(<GithubAuthPanel />);
    fireEvent.click(await screen.findByRole("button", { name: "登出" }));
    expect(screen.getByTestId("gh-logout-confirm")).toHaveTextContent(
      "不会在 GitHub 上吊销"
    );
    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await waitFor(() =>
      expect(ghApi.ghAuthLogout).toHaveBeenCalledWith("github.com", "encyc")
    );
  });
});

describe("GithubAuthPanel account sources", () => {
  it("warns when the token is stored in plain text", async () => {
    vi.mocked(ghApi.ghStatus).mockResolvedValue({
      installed: true,
      version: "2.73.0",
      tooOld: false,
      auth: {
        hosts: [
          {
            host: "github.com",
            accounts: [
              {
                login: "encyc",
                active: true,
                source: "plainText",
                tokenMasked: null,
                scopes: ["repo"],
                missingRepoScope: false,
                problem: null,
              },
            ],
          },
        ],
      },
    });
    render(<GithubAuthPanel />);
    expect(await screen.findByTestId("gh-plaintext-warning")).toBeInTheDocument();
  });
});
