import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

export interface UpdateInfo {
  version: string;
  currentVersion: string;
  date: string | null;
  body: string | null;
}

let pending: Update | null = null;

/** The updater only exists inside the Tauri webview; plain browser previews skip it. */
function updaterAvailable(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Ask the configured endpoint (releases/latest/download/latest.json) for a newer version. */
export async function checkForUpdate(): Promise<UpdateInfo | null> {
  if (!updaterAvailable()) return null;
  if (pending) {
    await pending.close().catch(() => {});
    pending = null;
  }
  const found = await check();
  if (!found) return null;
  pending = found;
  return {
    version: found.version,
    currentVersion: found.currentVersion,
    date: found.date ?? null,
    body: found.body ?? null,
  };
}

/** Download and install the update announced by the last `checkForUpdate`. */
export async function downloadAndInstallUpdate(
  onProgress: (ratio: number | null) => void,
): Promise<void> {
  if (!pending) throw new Error("no pending update");
  let total = 0;
  let downloaded = 0;
  await pending.downloadAndInstall((event) => {
    if (event.event === "Started") {
      total = event.data.contentLength ?? 0;
      onProgress(total > 0 ? 0 : null);
    } else if (event.event === "Progress") {
      downloaded += event.data.chunkLength;
      if (total > 0) onProgress(Math.min(1, downloaded / total));
    } else if (event.event === "Finished") {
      onProgress(1);
    }
  });
  await pending.close().catch(() => {});
  pending = null;
}

/** Restart the app so a downloaded update takes effect (macOS / Linux). */
export function relaunchApp(): Promise<void> {
  return relaunch();
}
