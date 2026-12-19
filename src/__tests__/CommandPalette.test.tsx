import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { CommandEntry, PaletteCollections } from "../commands/model";
import { CommandPalette } from "../components/CommandPalette";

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

function collections(overrides: Partial<PaletteCollections> = {}): PaletteCollections {
  return { commands: [], branches: [], commits: [], files: [], ...overrides };
}

function Harness({
  items,
  onRun,
  onClose,
}: {
  items: PaletteCollections;
  onRun?: (id: string) => void;
  onClose?: (restoreFocus?: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" data-testid="opener" onClick={() => setOpen(true)}>
        opener
      </button>
      {open && (
        <CommandPalette
          collections={items}
          onClose={(restore) => {
            setOpen(false);
            onClose?.(restore);
          }}
          onRun={(entry) => {
            onRun?.(entry.id);
            void entry.run();
          }}
        />
      )}
    </>
  );
}

function openPalette() {
  const opener = screen.getByTestId("opener");
  opener.focus();
  fireEvent.click(opener);
}

describe("CommandPalette", () => {
  it("autofocuses, filters, runs the selection, and does not restore focus to the opener", () => {
    const run = vi.fn();
    const onClose = vi.fn();
    render(
      <Harness
        items={collections({
          commands: [
            command({ id: "git.push", label: "Push branch", run }),
            command({ id: "view.help", label: "Keyboard help" }),
          ],
        })}
        onClose={onClose}
      />,
    );

    openPalette();
    const input = screen.getByTestId("command-palette-input");
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: "push" } });
    expect(screen.getByRole("option", { name: /Push branch/ })).toBeInTheDocument();
    expect(screen.queryByText("Keyboard help")).not.toBeInTheDocument();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(run).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledWith(false);
    expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
  });

  it("moves through enabled rows with arrows and Enter", () => {
    const first = vi.fn();
    const second = vi.fn();
    render(
      <Harness
        items={collections({
          commands: [
            command({ id: "one", label: "Alpha", run: first }),
            command({ id: "two", label: "Beta", run: second }),
          ],
        })}
      />,
    );
    openPalette();
    const input = screen.getByTestId("command-palette-input");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("keeps unavailable commands searchable, shows the reason, and never runs them", () => {
    const run = vi.fn();
    render(
      <Harness
        items={collections({
          commands: [
            command({
              id: "git.push",
              label: "Push branch",
              disabledReason: "没有配置远端仓库",
              run,
            }),
          ],
        })}
      />,
    );
    openPalette();
    const row = screen.getByRole("option", { name: /Push branch/ });
    expect(row).toBeDisabled();
    expect(row).toHaveTextContent("没有配置远端仓库");
    fireEvent.click(row);
    fireEvent.keyDown(screen.getByTestId("command-palette-input"), { key: "Enter" });
    expect(run).not.toHaveBeenCalled();
  });

  it("switches to branches for an @ query and shows a useful empty state", () => {
    render(
      <Harness
        items={collections({
          commands: [command({ id: "cmd.only", label: "Only command" })],
          branches: [
            command({ id: "branch.main", label: "main", group: "Branches" }),
            command({ id: "branch.feat", label: "feat/login", group: "Branches" }),
          ],
        })}
      />,
    );
    openPalette();
    const input = screen.getByTestId("command-palette-input");
    fireEvent.change(input, { target: { value: "@" } });
    expect(screen.getByRole("option", { name: /feat\/login/ })).toBeInTheDocument();
    expect(screen.queryByText("Only command")).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: "@nothing" } });
    expect(screen.getByTestId("command-palette-empty")).toHaveTextContent("没有匹配的结果");
  });

  it("closes on Escape and restores focus to the opener", () => {
    const onClose = vi.fn();
    render(
      <Harness
        items={collections({ commands: [command({ id: "one", label: "Alpha" })] })}
        onClose={onClose}
      />,
    );
    openPalette();
    fireEvent.keyDown(screen.getByTestId("command-palette-input"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledWith(true);
    expect(screen.queryByTestId("command-palette")).not.toBeInTheDocument();
    expect(screen.getByTestId("opener")).toHaveFocus();
  });
});
