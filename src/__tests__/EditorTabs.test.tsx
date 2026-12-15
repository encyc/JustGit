import "@testing-library/jest-dom/vitest";
import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { EditorTabs } from "../components/EditorTabs";
import { useJustGitStore, DEFAULT_SETTINGS } from "../store/useJustGitStore";

beforeEach(() => {
  useJustGitStore.setState({
    selectedFile: null,
    diffTabs: [],
    settings: {
      version: 1,
      global: { ...DEFAULT_SETTINGS.global, theme: "dark", locale: "zh-CN" },
      projects: {},
    },
  });
});

describe("EditorTabs", () => {
  it("renders nothing without open tabs", () => {
    const { container } = render(<EditorTabs />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows open files, switches active tab, and closes tabs choosing a neighbor", () => {
    useJustGitStore.getState().selectFile({ source: "wip", path: "src/a.ts" });
    useJustGitStore
      .getState()
      .selectFile({ source: "commit", hash: "bbb2222", path: "src/b.ts" });
    expect(useJustGitStore.getState().diffTabs).toHaveLength(2);

    render(<EditorTabs />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(2);
    expect(tabs[0]).toHaveAttribute("aria-selected", "false");
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("a.ts")).toBeInTheDocument();
    expect(screen.getByText("b.ts")).toBeInTheDocument();

    fireEvent.click(screen.getByText("a.ts"));
    expect(useJustGitStore.getState().selectedFile).toEqual({
      source: "wip",
      path: "src/a.ts",
    });

    fireEvent.click(screen.getByLabelText("关闭 a.ts"));
    expect(useJustGitStore.getState().diffTabs).toEqual([
      { source: "commit", hash: "bbb2222", path: "src/b.ts" },
    ]);
    expect(useJustGitStore.getState().selectedFile).toEqual({
      source: "commit",
      hash: "bbb2222",
      path: "src/b.ts",
    });
  });
});
