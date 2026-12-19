export type PaletteMode = "commands" | "branches" | "commits" | "files";
export type CommandScope = "global" | "workspace" | "projects";

/** A key chord that can be matched from a KeyboardEvent and rendered in help. */
export interface KeyBinding {
  /** `KeyboardEvent.key`; single letters are compared case-insensitively. */
  key: string;
  /** Command on macOS, Control elsewhere. */
  primary?: boolean;
  /** Literal Control on every platform. */
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
}

/**
 * One executable action. The same entry feeds the palette, shortcut help and
 * global keydown dispatcher, so labels, chords and availability cannot drift.
 */
export interface CommandEntry {
  id: string;
  label: string;
  detail?: string;
  group: string;
  keywords?: string[];
  binding?: KeyBinding;
  /** Override the rendered chord only when a binding cannot express it. */
  shortcut?: string;
  disabledReason?: string;
  scope: CommandScope;
  run: () => void | Promise<void>;
}

export interface PaletteCollections {
  commands: CommandEntry[];
  branches: CommandEntry[];
  commits: CommandEntry[];
  files: CommandEntry[];
}

export function entryShortcut(entry: CommandEntry): string | undefined {
  return entry.shortcut ?? (entry.binding ? formatBinding(entry.binding) : undefined);
}

export function parsePaletteQuery(value: string): { mode: PaletteMode; text: string } {
  const normalized = value.trimStart();
  const prefix = normalized[0];
  const mode: PaletteMode =
    prefix === "@"
      ? "branches"
      : prefix === "#"
        ? "commits"
        : prefix === "/"
          ? "files"
          : "commands";
  const rest = prefix === ">" || mode !== "commands" ? normalized.slice(1) : normalized;
  return { mode, text: rest.trim() };
}

function normalize(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase();
}

function isSubsequence(needle: string, haystack: string): boolean {
  let at = 0;
  for (const char of haystack) {
    if (char === needle[at]) at += 1;
    if (at === needle.length) return true;
  }
  return at === needle.length;
}

function tokenScore(token: string, entry: CommandEntry): number | null {
  const title = normalize(entry.label);
  const detail = normalize(entry.detail ?? "");
  const keywords = normalize((entry.keywords ?? []).join(" "));
  const group = normalize(entry.group);
  const id = normalize(entry.id);
  const shortcut = normalize(entryShortcut(entry) ?? "");
  const haystack = [title, detail, keywords, group, id, shortcut].join(" ");
  if (!haystack.includes(token)) {
    return isSubsequence(token, title) ? 90 : null;
  }
  if (title === token) return 0;
  if (title.startsWith(token)) return 10;
  if (title.split(/\s+/).some((word) => word.startsWith(token))) return 20;
  if (title.includes(token)) return 30;
  if (keywords.split(/\s+/).some((word) => word.startsWith(token))) return 35;
  if (keywords.includes(token)) return 40;
  if (detail.includes(token)) return 50;
  if (group.includes(token)) return 60;
  if (shortcut.includes(token)) return 65;
  if (id.includes(token)) return 70;
  return 80;
}

/**
 * Match every whitespace-separated term against the entry. Prefix matches in
 * the visible title win; equal scores retain the caller's ordering.
 */
export function searchEntries<T extends CommandEntry>(entries: readonly T[], query: string): T[] {
  const trimmed = query.trim();
  if (!trimmed) return [...entries];
  const tokens = normalize(trimmed).split(/\s+/);
  const scored: Array<{ entry: T; score: number; index: number }> = [];
  entries.forEach((entry, index) => {
    let score = 0;
    for (const token of tokens) {
      const tokenResult = tokenScore(token, entry);
      if (tokenResult === null) return;
      score += tokenResult;
    }
    scored.push({ entry, score, index });
  });
  scored.sort((left, right) => left.score - right.score || left.index - right.index);
  return scored.map((row) => row.entry);
}

type BindingEvent = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">;
type Platform = "mac" | "other";

function defaultPlatform(): Platform {
  if (typeof navigator === "undefined") return "other";
  const platform = navigator.platform || navigator.userAgent || "";
  return /mac|iphone|ipad|ipod/i.test(platform) ? "mac" : "other";
}

export function matchesBinding(
  event: BindingEvent,
  binding: KeyBinding,
  platform: Platform = defaultPlatform(),
): boolean {
  if (normalize(event.key) !== normalize(binding.key)) return false;
  if (binding.primary) {
    const primary = platform === "mac" ? event.metaKey : event.ctrlKey;
    const wrongPrimary = platform === "mac" ? event.ctrlKey : event.metaKey;
    if (!primary || wrongPrimary) return false;
  } else if (binding.ctrl) {
    if (!event.ctrlKey || event.metaKey) return false;
  } else if (event.metaKey || event.ctrlKey) {
    return false;
  }
  return !!event.shiftKey === !!binding.shift && !!event.altKey === !!binding.alt;
}

function displayKey(key: string): string {
  if (key === "ArrowUp") return "↑";
  if (key === "ArrowDown") return "↓";
  if (key === "Escape") return "Esc";
  return key.length === 1 ? key.toUpperCase() : key;
}

export function formatBinding(binding: KeyBinding, platform: Platform = defaultPlatform()): string {
  const needsShiftLabel =
    !!binding.shift && binding.key.length > 1 && !/^[a-z]$/i.test(binding.key);
  if (platform === "mac") {
    const prefix = `${binding.ctrl ? "Ctrl" : ""}${binding.primary ? "⌘" : ""}${
      binding.alt ? "⌥" : ""
    }${needsShiftLabel ? "⇧" : binding.shift && binding.key.length === 1 ? "⇧" : ""}`;
    return `${prefix}${displayKey(binding.key)}`;
  }
  const parts: string[] = [];
  if (binding.primary || binding.ctrl) parts.push("Ctrl");
  if (binding.alt) parts.push("Alt");
  if (binding.shift) parts.push("Shift");
  parts.push(displayKey(binding.key));
  return parts.join("+");
}

/** True when a target owns text input, including the embedded xterm editor. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return (
    target.closest(
      "input, textarea, select, [contenteditable='true'], [contenteditable=''], .xterm",
    ) !== null
  );
}
