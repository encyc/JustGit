/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import { DICTIONARIES } from "../i18n";

// Rust sources are read as raw text so the seam between the backend's message
// codes and the frontend dictionaries can be checked for drift.
const rustSources = import.meta.glob("../../src-tauri/src/**/*.rs", {
  eager: true,
  query: "?raw",
  import: "default",
}) as Record<string, string>;

const tsSources = import.meta.glob(["../**/*.ts", "../**/*.tsx"], {
  eager: true,
  query: "?raw",
  import: "default",
}) as Record<string, string>;

const zh = DICTIONARIES["zh-CN"];
const en = DICTIONARIES["en-US"];

function placeholders(template: string): string[] {
  return [...template.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
}

function fileName(path: string): string {
  return path.split("/").pop() ?? path;
}

describe("i18n seam", () => {
  it("both locales carry exactly the same keys", () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort());
  });

  it("each key interpolates the same placeholders in both locales", () => {
    const mismatched = Object.keys(zh).filter(
      (key) =>
        JSON.stringify(placeholders(zh[key])) !==
        JSON.stringify(placeholders(en[key] ?? ""))
    );
    expect(mismatched).toEqual([]);
  });

  it("every message code the Rust side emits resolves to copy", () => {
    const missing: string[] = [];
    for (const [file, source] of Object.entries(rustSources)) {
      for (const m of source.matchAll(/\bmsg\("([^"]+)"/g)) {
        const code = m[1];
        if (!(code in zh) || !(code in en)) missing.push(`${code} (${fileName(file)})`);
      }
      for (const m of source.matchAll(/ApiError::new\("([^"]+)"/g)) {
        const code = `errors.${m[1]}`;
        if (!(code in zh) || !(code in en)) missing.push(`${code} (${fileName(file)})`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("every literal t(...) key in the UI resolves to copy", () => {
    const missing: string[] = [];
    for (const [file, source] of Object.entries(tsSources)) {
      if (file.includes("__tests__")) continue;
      for (const m of source.matchAll(/\bt\(\s*"([a-zA-Z0-9_.]+)"/g)) {
        const key = m[1];
        if (!(key in zh) || !(key in en)) missing.push(`${key} (${fileName(file)})`);
      }
      // dynamic keys: `t(`prefix.${...}`)` needs at least one key under the prefix
      for (const m of source.matchAll(/\bt\(\s*`([a-zA-Z0-9_.]+)\$\{/g)) {
        const prefix = m[1];
        if (!Object.keys(zh).some((key) => key.startsWith(prefix))) {
          missing.push(`${prefix}* (${fileName(file)})`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
