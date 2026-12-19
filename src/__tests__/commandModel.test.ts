import { describe, expect, it } from "vitest";
import {
  type CommandEntry,
  formatBinding,
  isEditableTarget,
  matchesBinding,
  parsePaletteQuery,
  searchEntries,
} from "../commands/model";

function entry(overrides: Partial<CommandEntry>): CommandEntry {
  return {
    id: "cmd.test",
    label: "Test command",
    group: "Git",
    scope: "workspace",
    run: () => {},
    ...overrides,
  };
}

describe("parsePaletteQuery", () => {
  it("treats plain and > queries as command search", () => {
    expect(parsePaletteQuery("")).toEqual({ mode: "commands", text: "" });
    expect(parsePaletteQuery("  push  ")).toEqual({ mode: "commands", text: "push" });
    expect(parsePaletteQuery("> merge")).toEqual({ mode: "commands", text: "merge" });
  });

  it("maps @, # and / to branches, commits and files", () => {
    expect(parsePaletteQuery(" @ main ")).toEqual({ mode: "branches", text: "main" });
    expect(parsePaletteQuery("#fix login")).toEqual({ mode: "commits", text: "fix login" });
    expect(parsePaletteQuery("/src/app")).toEqual({ mode: "files", text: "src/app" });
  });
});

describe("searchEntries", () => {
  const push = entry({
    id: "git.push",
    label: "Push branch",
    detail: "Publish local commits",
    keywords: ["upload", "remote"],
  });
  const pull = entry({
    id: "git.pull",
    label: "Pull changes",
    detail: "Fetch and merge remote updates",
    keywords: ["sync", "download"],
  });

  it("returns the original order for an empty query", () => {
    expect(searchEntries([pull, push], "   ")).toEqual([pull, push]);
  });

  it("matches labels, details and keywords case-insensitively", () => {
    expect(searchEntries([push, pull], "BRANCH")).toEqual([push]);
    expect(searchEntries([push, pull], "publish")).toEqual([push]);
    expect(searchEntries([push, pull], "download")).toEqual([pull]);
  });

  it("requires every whitespace-separated term to match", () => {
    expect(searchEntries([push, pull], "git publish")).toEqual([push]);
    expect(searchEntries([push, pull], "git missing")).toEqual([]);
  });

  it("ranks title-prefix matches over keyword-only matches and keeps disabled rows", () => {
    const keyword = entry({ id: "a", label: "Upload files", keywords: ["push"] });
    const title = entry({ id: "b", label: "Push branch" });
    const disabled = entry({ id: "c", label: "Push protected", disabledReason: "Read only" });
    const ids = searchEntries([keyword, disabled, title], "push").map((item) => item.id);
    expect(ids.slice(0, 2).sort()).toEqual(["b", "c"]);
    expect(ids[2]).toBe("a");
  });
});

describe("keyboard helpers", () => {
  it("matches platform-primary chords on both macOS and other systems", () => {
    const binding = { key: "p", primary: true, shift: true } as const;
    expect(
      matchesBinding(
        { key: "P", metaKey: true, ctrlKey: false, shiftKey: true, altKey: false },
        binding,
        "mac",
      ),
    ).toBe(true);
    expect(
      matchesBinding(
        { key: "P", metaKey: false, ctrlKey: true, shiftKey: true, altKey: false },
        binding,
        "mac",
      ),
    ).toBe(false);
    expect(
      matchesBinding(
        { key: "P", metaKey: false, ctrlKey: true, shiftKey: true, altKey: false },
        binding,
        "other",
      ),
    ).toBe(true);
  });

  it("matches a literal character shortcut and rejects extra modifiers", () => {
    const help = { key: "?", shift: true } as const;
    expect(
      matchesBinding(
        { key: "?", metaKey: false, ctrlKey: false, shiftKey: true, altKey: false },
        help,
        "other",
      ),
    ).toBe(true);
    expect(
      matchesBinding(
        { key: "?", metaKey: true, ctrlKey: false, shiftKey: true, altKey: false },
        help,
        "other",
      ),
    ).toBe(false);
  });

  it("formats bindings for display without leaking platform-neutral names", () => {
    expect(formatBinding({ key: "p", primary: true, shift: true }, "mac")).toBe("⌘⇧P");
    expect(formatBinding({ key: "p", primary: true, shift: true }, "other")).toBe("Ctrl+Shift+P");
    expect(formatBinding({ key: "F1" }, "mac")).toBe("F1");
    expect(formatBinding({ key: "`", ctrl: true }, "other")).toBe("Ctrl+`");
  });

  it("detects text entry and terminal targets, but not ordinary buttons", () => {
    const input = document.createElement("input");
    const button = document.createElement("button");
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    const terminal = document.createElement("div");
    terminal.className = "xterm";
    expect(isEditableTarget(input)).toBe(true);
    expect(isEditableTarget(editable)).toBe(true);
    expect(isEditableTarget(terminal)).toBe(true);
    expect(isEditableTarget(button)).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });
});
