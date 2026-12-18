import { describe, expect, it } from "vitest";
import ts from "typescript";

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

function scanFrontendInvokes(fileName: string, source: string) {
  const names: string[] = [];
  let dynamic = 0;
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "invoke"
    ) {
      const argument = node.arguments[0];
      if (
        argument &&
        (ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument))
      ) {
        names.push(argument.text);
      } else {
        dynamic += 1;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { names, dynamic };
}

function scanRegisteredHandlers(source: string) {
  const uncommented = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const block = /generate_handler!\[\s*([\s\S]*?)\]/.exec(uncommented)?.[1] ?? "";
  return block
    .split(",")
    .map((name) => name.trim().split("::").pop() ?? "")
    .filter(Boolean);
}

describe("Tauri IPC contract", () => {
  it("every frontend invoke has a registered Rust handler and vice versa", () => {
    const invoked = new Set<string>();
    let dynamicInvocations = 0;
    for (const [path, source] of Object.entries(frontendModules)) {
      if (path.includes("/__tests__/")) continue;
      const scan = scanFrontendInvokes(path, source);
      dynamicInvocations += scan.dynamic;
      for (const name of scan.names) invoked.add(name);
    }

    const libSource = Object.values(rustModules)[0] ?? "";
    const registered = new Set(scanRegisteredHandlers(libSource));

    expect(dynamicInvocations).toBe(0);
    expect(invoked.size).toBeGreaterThan(50);
    expect(registered.size).toBeGreaterThan(50);
    const frontendOnly = [...invoked].filter((name) => !registered.has(name));
    const backendOnly = [...registered].filter((name) => !invoked.has(name));

    expect(frontendOnly.filter((name) => !ALLOWED_FRONTEND_ONLY.includes(name))).toEqual([]);
    expect(backendOnly.filter((name) => !ALLOWED_BACKEND_ONLY.includes(name))).toEqual([]);
  });

  it("handles nested generics and ignores dynamic or commented-out names", () => {
    const scanned = scanFrontendInvokes(
      "fixture.ts",
      [
        'invoke<Record<string, () => void>>("nested_generic");',
        "invoke(name);",
        '// invoke("commented_out");',
      ].join("\n"),
    );
    expect(scanned.names).toEqual(["nested_generic"]);
    expect(scanned.dynamic).toBe(1);
    expect(
      scanRegisteredHandlers(
        "generate_handler![commands::real, // commands::removed,\n/* commands::also_removed, */ commands::other]",
      ),
    ).toEqual(["real", "other"]);
  });
});
