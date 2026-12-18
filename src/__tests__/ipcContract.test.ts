import { describe, expect, it } from "vitest";

const frontendModules = import.meta.glob("../**/*.{ts,tsx}", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const rustModules = import.meta.glob("../../src-tauri/src/lib.rs", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/**
 * Intentional one-sided command names. Keep this explicit so an accidental
 * rename cannot hide behind a broad allow-list.
 */
const ALLOWED_FRONTEND_ONLY: string[] = [];
const ALLOWED_BACKEND_ONLY: string[] = [];

describe("Tauri IPC contract", () => {
  it("every frontend invoke has a registered Rust handler and vice versa", () => {
    const invoked = new Set<string>();
    for (const [path, source] of Object.entries(frontendModules)) {
      if (path.includes("/__tests__/")) continue;
      for (const match of source.matchAll(
        /\binvoke\s*(?:<[\s\S]*?>)?\s*\(\s*["']([A-Za-z0-9_-]+)["']/g
      )) {
        invoked.add(match[1]);
      }
    }

    const libSource = Object.values(rustModules)[0] ?? "";
    const handlerBlock =
      /generate_handler!\[\s*([\s\S]*?)\]/.exec(libSource)?.[1] ?? "";
    const registered = new Set(
      handlerBlock
        .split(",")
        .map((name) => name.trim().split("::").pop() ?? "")
        .filter(Boolean)
    );

    expect(invoked.size).toBeGreaterThan(50);
    expect(registered.size).toBeGreaterThan(50);
    const frontendOnly = [...invoked].filter((name) => !registered.has(name));
    const backendOnly = [...registered].filter((name) => !invoked.has(name));

    expect(
      frontendOnly.filter((name) => !ALLOWED_FRONTEND_ONLY.includes(name))
    ).toEqual([]);
    expect(
      backendOnly.filter((name) => !ALLOWED_BACKEND_ONLY.includes(name))
    ).toEqual([]);
  });
});
