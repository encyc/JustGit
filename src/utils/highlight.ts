import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import css from "highlight.js/lib/languages/css";
import dart from "highlight.js/lib/languages/dart";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import go from "highlight.js/lib/languages/go";
import ini from "highlight.js/lib/languages/ini";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import kotlin from "highlight.js/lib/languages/kotlin";
import less from "highlight.js/lib/languages/less";
import lua from "highlight.js/lib/languages/lua";
import makefile from "highlight.js/lib/languages/makefile";
import markdown from "highlight.js/lib/languages/markdown";
import php from "highlight.js/lib/languages/php";
import python from "highlight.js/lib/languages/python";
import r from "highlight.js/lib/languages/r";
import ruby from "highlight.js/lib/languages/ruby";
import rust from "highlight.js/lib/languages/rust";
import scala from "highlight.js/lib/languages/scala";
import scss from "highlight.js/lib/languages/scss";
import sql from "highlight.js/lib/languages/sql";
import swift from "highlight.js/lib/languages/swift";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";

// Only the grammars the app highlights are registered, so the bundle carries
// these ~30 languages instead of highlight.js' full catalogue.
const GRAMMARS = {
  bash,
  c,
  cpp,
  csharp,
  css,
  dart,
  dockerfile,
  go,
  ini,
  java,
  javascript,
  json,
  kotlin,
  less,
  lua,
  makefile,
  markdown,
  php,
  python,
  r,
  ruby,
  rust,
  scala,
  scss,
  sql,
  swift,
  typescript,
  xml,
  yaml,
};

for (const [name, grammar] of Object.entries(GRAMMARS)) {
  hljs.registerLanguage(name, grammar);
}

const EXTENSION_LANGUAGES: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  py: "python",
  pyw: "python",
  rs: "rust",
  go: "go",
  c: "c",
  h: "c",
  cc: "cpp",
  cpp: "cpp",
  cxx: "cpp",
  "c++": "cpp",
  hpp: "cpp",
  hh: "cpp",
  hxx: "cpp",
  "h++": "cpp",
  java: "java",
  kt: "kotlin",
  kts: "kotlin",
  swift: "swift",
  rb: "ruby",
  php: "php",
  cs: "csharp",
  "c#": "csharp",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  json: "json",
  jsonc: "json",
  yml: "yaml",
  yaml: "yaml",
  toml: "ini",
  ini: "ini",
  md: "markdown",
  markdown: "markdown",
  mdx: "markdown",
  css: "css",
  scss: "scss",
  less: "less",
  html: "xml",
  htm: "xml",
  xml: "xml",
  svg: "xml",
  vue: "xml",
  svelte: "xml",
  sql: "sql",
  mk: "makefile",
  lua: "lua",
  r: "r",
  dart: "dart",
  scala: "scala",
};

/** Extensionless files whose name names the grammar. */
const FILENAME_LANGUAGES: Record<string, string> = {
  dockerfile: "dockerfile",
  containerfile: "dockerfile",
  makefile: "makefile",
  gnumakefile: "makefile",
};

/** highlight.js language id for a repository path, or null when unsupported. */
export function languageForPath(path: string | null | undefined): string | null {
  if (!path) return null;
  const file = path.replace(/\\/g, "/").split("/").pop() ?? "";
  const lower = file.toLowerCase();
  const byName = FILENAME_LANGUAGES[lower];
  if (byName) return byName;
  const dot = lower.lastIndexOf(".");
  if (dot <= 0) {
    // Dotfiles such as `.bashrc` / `.zshrc` are shell nonetheless.
    if (lower === ".bashrc" || lower === ".zshrc" || lower === ".profile") {
      return "bash";
    }
    return null;
  }
  return EXTENSION_LANGUAGES[lower.slice(dot + 1)] ?? null;
}

/** highlight.js language id for a markdown code fence tag (`ts`, `c++`, ...). */
export function languageForFence(
  tag: string | null | undefined
): string | null {
  if (!tag) return null;
  const lower = tag.trim().toLowerCase();
  if (!lower) return null;
  const mapped = EXTENSION_LANGUAGES[lower] ?? FILENAME_LANGUAGES[lower];
  if (mapped) return mapped;
  return hljs.getLanguage(lower) ? lower : null;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

function highlightValue(code: string, language: string | null): string | null {
  if (!language || !hljs.getLanguage(language)) return null;
  try {
    return hljs.highlight(code, { language, ignoreIllegals: true }).value;
  } catch {
    return null;
  }
}

/** Whole-text HTML: token spans for known languages, escaped text otherwise. */
export function highlightToHtml(
  code: string,
  language: string | null
): string {
  const normalized = code.replace(/\r\n/g, "\n");
  return highlightValue(normalized, language) ?? escapeHtml(normalized);
}

/** One line on its own (diffs tokenize row by row). */
export function highlightLine(line: string, language: string | null): string {
  if (!line) return "";
  return highlightValue(line, language) ?? escapeHtml(line);
}

/**
 * Split highlight.js HTML into per-line HTML. A token that spans several lines
 * (block comment, template string) is closed at the end of each line and
 * reopened on the next, so every line is a self-contained snippet.
 */
export function splitHighlightedLines(html: string): string[] {
  const lines: string[] = [];
  const open: string[] = [];
  let current = "";
  let i = 0;
  const closeAll = () => "</span>".repeat(open.length);
  while (i < html.length) {
    const ch = html[i];
    if (ch === "<") {
      const end = html.indexOf(">", i);
      if (end === -1) {
        current += html.slice(i);
        break;
      }
      const tag = html.slice(i, end + 1);
      if (tag.startsWith("</")) {
        open.pop();
      } else if (tag.startsWith("<span")) {
        open.push(tag);
      }
      current += tag;
      i = end + 1;
    } else if (ch === "\n") {
      lines.push(current + closeAll());
      current = open.join("");
      i += 1;
    } else {
      current += ch;
      i += 1;
    }
  }
  lines.push(current + closeAll());
  return lines;
}

/**
 * One HTML snippet per source line. The result always has exactly as many
 * entries as `code.split("\n")`, because callers line it up with line numbers.
 */
export function highlightLines(
  code: string,
  language: string | null
): string[] {
  const normalized = code.replace(/\r\n/g, "\n");
  const expected = normalized.split("\n").length;
  const lines = splitHighlightedLines(highlightToHtml(normalized, language));
  while (lines.length < expected) lines.push("");
  if (lines.length > expected) lines.length = expected;
  return lines;
}
