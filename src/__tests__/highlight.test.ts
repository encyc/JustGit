import { describe, expect, it } from "vitest";
import {
  highlightLine,
  highlightLines,
  highlightToHtml,
  languageForFence,
  languageForPath,
  splitHighlightedLines,
} from "../utils/highlight";

describe("languageForPath", () => {
  it("maps the mainstream extensions", () => {
    const cases: [string, string][] = [
      ["src/App.tsx", "typescript"],
      ["src/app.ts", "typescript"],
      ["src/main.js", "javascript"],
      ["src/App.jsx", "javascript"],
      ["scripts/tool.py", "python"],
      ["src-tauri/src/lib.rs", "rust"],
      ["cmd/server/main.go", "go"],
      ["src/util.c", "c"],
      ["include/util.h", "c"],
      ["src/widget.cpp", "cpp"],
      ["src/widget.hpp", "cpp"],
      ["android/Main.java", "java"],
      ["Main.kt", "kotlin"],
      ["App.swift", "swift"],
      ["app.rb", "ruby"],
      ["index.php", "php"],
      ["Program.cs", "csharp"],
      ["run.sh", "bash"],
      ["data.json", "json"],
      ["ci.yml", "yaml"],
      ["Cargo.toml", "ini"],
      ["README.md", "markdown"],
      ["styles.css", "css"],
      ["page.html", "xml"],
      ["query.sql", "sql"],
      ["main.lua", "lua"],
      ["Dockerfile", "dockerfile"],
      ["Makefile", "makefile"],
      [".zshrc", "bash"],
    ];
    for (const [path, language] of cases) {
      expect(languageForPath(path), path).toBe(language);
    }
  });

  it("returns null for unknown, extensionless or missing paths", () => {
    expect(languageForPath("notes.txt")).toBeNull();
    expect(languageForPath("LICENSE")).toBeNull();
    expect(languageForPath("")).toBeNull();
    expect(languageForPath(null)).toBeNull();
    expect(languageForPath(undefined)).toBeNull();
  });

  it("looks at the file name, not a dot in a parent directory", () => {
    expect(languageForPath("dir.with.dots/Makefile")).toBe("makefile");
    expect(languageForPath("dir.v1/script.ts")).toBe("typescript");
    expect(languageForPath("C:\\repo\\app.py")).toBe("python");
  });
});

describe("languageForFence", () => {
  it("accepts aliases, full names and rejects unknown tags", () => {
    expect(languageForFence("ts")).toBe("typescript");
    expect(languageForFence("py")).toBe("python");
    expect(languageForFence("rust")).toBe("rust");
    expect(languageForFence("rs")).toBe("rust");
    expect(languageForFence("c++")).toBe("cpp");
    expect(languageForFence("sh")).toBe("bash");
    expect(languageForFence("nope")).toBeNull();
    expect(languageForFence("")).toBeNull();
    expect(languageForFence(undefined)).toBeNull();
  });
});

describe("highlightToHtml", () => {
  it("emits token spans for supported languages", () => {
    const html = highlightToHtml("const x = 1;", "typescript");
    expect(html).toContain("hljs-keyword");
    expect(html).toContain("hljs-number");
    expect(html).not.toContain("const x");
  });

  it("escapes the text when the language is unknown or null", () => {
    expect(highlightToHtml("<script>a & b</script>", null)).toBe(
      "&lt;script&gt;a &amp; b&lt;/script&gt;"
    );
    expect(highlightToHtml("<b>hi</b>", "not-a-language")).toBe(
      "&lt;b&gt;hi&lt;/b&gt;"
    );
  });

  it("highlights every language the app registers", () => {
    const samples: [string, string, string][] = [
      ["typescript", "const x: number = 1;", "hljs-keyword"],
      ["javascript", "function f() { return 1; }", "hljs-keyword"],
      ["python", "def f(x):\n    return x", "hljs-keyword"],
      ["rust", "fn main() { let x = 1; }", "hljs-keyword"],
      ["go", "func main() { x := 1 }", "hljs-keyword"],
      ["c", "int main(void) { return 0; }", "hljs-type"],
      ["cpp", "std::vector<int> v;", "hljs-type"],
      ["java", "public class A {}", "hljs-keyword"],
      ["kotlin", "fun main() = println(1)", "hljs-keyword"],
      ["swift", "let x = 1", "hljs-keyword"],
      ["ruby", "def f; 1; end", "hljs-keyword"],
      ["php", "<?php echo 1;", "hljs-meta"],
      ["csharp", "public class A { }", "hljs-keyword"],
      ["bash", "if true; then echo hi; fi", "hljs-keyword"],
      ["json", '{"a": 1}', "hljs-attr"],
      ["yaml", "key: value", "hljs-attr"],
      ["ini", "[section]\nkey = 1", "hljs-section"],
      ["markdown", "# Title\n**bold**", "hljs-section"],
      ["css", "a { color: red; }", "hljs-attribute"],
      ["scss", "$x: 1;", "hljs-variable"],
      ["less", "@x: 1;", "hljs-variable"],
      ["xml", "<a href=\"x\">y</a>", "hljs-tag"],
      ["sql", "SELECT * FROM t;", "hljs-keyword"],
      ["dockerfile", "FROM node:20", "hljs-keyword"],
      ["makefile", "all:\n\techo hi", "hljs-section"],
      ["lua", "local x = 1", "hljs-keyword"],
      ["r", "x <- 1", "hljs-operator"],
      ["dart", "void main() {}", "hljs-keyword"],
      ["scala", "object A extends B", "hljs-keyword"],
    ];
    for (const [language, code, token] of samples) {
      const html = highlightToHtml(code, language);
      expect(html, language).toContain(token);
    }
  });
});

describe("splitHighlightedLines", () => {
  it("closes and reopens a token that spans lines", () => {
    const lines = splitHighlightedLines(
      '<span class="hljs-comment">/* a\nb */</span> tail'
    );
    expect(lines).toEqual([
      '<span class="hljs-comment">/* a</span>',
      '<span class="hljs-comment">b */</span> tail',
    ]);
  });
});

describe("highlightLines", () => {
  it("returns exactly one HTML entry per source line", () => {
    const code = "const a = 1;\n\n// done\nreturn a;\n";
    const lines = highlightLines(code, "typescript");
    expect(lines).toHaveLength(5);
    expect(lines[0]).toContain("hljs-keyword");
    expect(lines[1]).toBe("");
    expect(lines[2]).toContain("hljs-comment");
  });

  it("keeps multi-line comments highlighted on continuation lines", () => {
    const code = "/* start\nstill comment\n*/\nconst x = 1;";
    const lines = highlightLines(code, "javascript");
    expect(lines).toHaveLength(4);
    for (const line of lines.slice(0, 3)) {
      expect(line).toContain("hljs-comment");
    }
    expect(lines[3]).toContain("hljs-keyword");
    // Every line is a closed, self-contained snippet.
    for (const line of lines) {
      expect((line.match(/<span/g) ?? []).length).toBe(
        (line.match(/<\/span>/g) ?? []).length
      );
    }
  });

  it("escapes raw html in the code", () => {
    const lines = highlightLines("const html = '<b>&</b>';", "typescript");
    expect(lines[0]).not.toContain("<b>");
    expect(lines[0]).toContain("&lt;b&gt;");
  });

  it("falls back to escaped plain text without a language", () => {
    expect(highlightLines("a < b\nc", null)).toEqual(["a &lt; b", "c"]);
  });
});

describe("highlightLine", () => {
  it("tokenizes a single line and escapes without a language", () => {
    expect(highlightLine("return 1;", "typescript")).toContain("hljs-keyword");
    expect(highlightLine("a < b", null)).toBe("a &lt; b");
    expect(highlightLine("", "typescript")).toBe("");
  });
});
