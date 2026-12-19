import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CommandEntry } from "../commands/model";
import { ShortcutHelp } from "../components/ShortcutHelp";

function command(overrides: Partial<CommandEntry>): CommandEntry {
  return {
    id: "cmd.test",
    label: "Test command",
    group: "Git",
    scope: "workspace",
    run: () => {},
    ...overrides,
  };
}

const commands = [
  command({
    id: "palette",
    label: "打开命令面板",
    group: "通用",
    scope: "global",
    binding: { key: "p", primary: true, shift: true },
  }),
  command({
    id: "push",
    label: "推送当前分支",
    group: "Git",
    scope: "workspace",
    binding: { key: "P", shift: true },
  }),
  command({
    id: "no-key",
    label: "没有快捷键的动作",
    group: "Git",
    scope: "workspace",
  }),
  command({
    id: "other-scope",
    label: "项目页专用",
    group: "项目",
    scope: "projects",
    binding: { key: "o", primary: true },
  }),
];

describe("ShortcutHelp", () => {
  it("shows only bound shortcuts in the current scope", () => {
    render(
      <ShortcutHelp
        commands={commands}
        onClose={vi.fn()}
        open
        showAllScopes={false}
        workspaceOpen
      />,
    );
    expect(screen.getByText("打开命令面板")).toBeInTheDocument();
    expect(screen.getByText("推送当前分支")).toBeInTheDocument();
    expect(screen.queryByText("没有快捷键的动作")).not.toBeInTheDocument();
    expect(screen.queryByText("项目页专用")).not.toBeInTheDocument();
  });

  it("shows all scopes for F1 and filters by label or chord", () => {
    render(<ShortcutHelp commands={commands} onClose={vi.fn()} open showAllScopes />);
    expect(screen.getByText("项目页专用")).toBeInTheDocument();
    const input = screen.getByTestId("shortcut-help-input");
    fireEvent.change(input, { target: { value: "项目页" } });
    expect(screen.getByText("项目页专用")).toBeInTheDocument();
    expect(screen.queryByText("打开命令面板")).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: "ctrl+shift+p" } });
    expect(screen.queryByText("打开命令面板")).toBeInTheDocument();
  });

  it("closes with Escape", () => {
    const onClose = vi.fn();
    render(<ShortcutHelp commands={commands} onClose={onClose} open showAllScopes />);
    fireEvent.keyDown(screen.getByTestId("shortcut-help-input"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
