import "@testing-library/jest-dom/vitest";
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { DiffContent } from "../components/DiffContent";
import { parseUnifiedDiff } from "../utils/diff";
import { textContentIs } from "./helpers";

const diff =
  "@@ -1,2 +1,2 @@\n" +
  " const a = 1;\n" +
  "-const b = 2;\n" +
  "+const b = 3;\n";

describe("DiffContent highlighting", () => {
  it("highlights inline diff rows when a language is given", () => {
    const { container } = render(
      <DiffContent
        parsed={parseUnifiedDiff(diff)}
        viewMode="inline"
        language="typescript"
      />
    );
    expect(
      screen.getByText(textContentIs("const b = 3;"))
    ).toBeInTheDocument();
    const keywords = container.querySelectorAll(".hljs-keyword");
    expect(keywords.length).toBeGreaterThan(0);
    expect(keywords[0]).toHaveTextContent("const");
  });

  it("highlights both cells of a split row", () => {
    render(
      <DiffContent
        parsed={parseUnifiedDiff(diff)}
        viewMode="split"
        language="typescript"
      />
    );
    const rows = screen.getAllByTestId("diff-split-row");
    const changeRow = rows.find((row) => row.getAttribute("data-kind") === "change");
    expect(changeRow).toBeTruthy();
    expect(changeRow?.querySelectorAll(".hljs-keyword").length).toBe(2);
  });

  it("leaves plain text untouched without a language", () => {
    render(<DiffContent parsed={parseUnifiedDiff(diff)} viewMode="inline" />);
    expect(screen.getByText("const b = 3;")).toBeInTheDocument();
    expect(document.querySelector(".hljs-keyword")).toBeNull();
  });
});
