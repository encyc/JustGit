import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AuthStatus, GhStatus } from "../types/provider";

// ---- gh install / auth -----------------------------------------------------

export const ghStatus = (): Promise<GhStatus> => invoke("gh_status");

export const ghAuthStatus = (): Promise<AuthStatus> => invoke("gh_auth_status");

export const ghAuthLogin = (host: string): Promise<AuthStatus> =>
  invoke("gh_auth_login", { host });

export const ghAuthCancel = (): Promise<void> => invoke("gh_auth_cancel");

export const ghAuthLogout = (host: string, login: string): Promise<AuthStatus> =>
  invoke("gh_auth_logout", { host, login });

export const ghAuthSwitch = (host: string, login: string): Promise<AuthStatus> =>
  invoke("gh_auth_switch", { host, login });

/** One-time code emitted while `gh auth login` waits for the browser flow. */
export function onGhAuthCode(
  handler: (payload: { host: string; code: string }) => void
): Promise<() => void> {
  return listen<{ host: string; code: string }>("gh-auth-code", (event) =>
    handler(event.payload)
  );
}
