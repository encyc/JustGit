import "@testing-library/jest-dom/vitest";
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { ResizableRail, usePaneWidth } from "../components/ResizableRail";
import {
  PANE_WIDTHS,
  defaultPaneWidths,
  useJustGitStore,
} from "../store/useJustGitStore";
import { dragSeparator } from "./helpers";

const range = { min: 300, max: 720 };

function setup(props: Partial<Parameters<typeof ResizableRail>[0]> = {}) {
  const onResize = vi.fn();
  render(
    <ResizableRail
      id="test"
      side="left"
      width={380}
      range={range}
      defaultWidth={380}
      onResize={onResize}
      label="resize left sidebar"
      className="relative"
      {...props}
    >
      <div>content</div>
    </ResizableRail>
  );
  return {
    onResize,
    separator: screen.getByRole("separator", { name: "resize left sidebar" }),
  };
}

// jsdom has no PointerEvent, so pointer events are dispatched as mouse events
// carrying the same button / clientX and no pointerId (undefined on all sides).
function pointer(
  separator: HTMLElement,
  type: "pointerdown" | "pointermove" | "pointerup",
  init: { button?: number; clientX: number }
) {
  fireEvent(
    separator,
    new MouseEvent(type, {
      button: init.button ?? 0,
      clientX: init.clientX,
      bubbles: true,
      cancelable: true,
    })
  );
}

afterEach(() => {
  document.body.classList.remove("is-resizing");
});

describe("ResizableRail", () => {
  it("follows the pointer through the DOM and commits once on release", () => {
    const { onResize, separator } = setup();
    const pane = separator.parentElement!;

    pointer(separator, "pointerdown", { clientX: 380 });
    expect(document.body.classList.contains("is-resizing")).toBe(true);
    pointer(separator, "pointermove", { clientX: 430 });
    expect(pane.style.width).toBe("430px");
    pointer(separator, "pointermove", { clientX: 460 });
    expect(pane.style.width).toBe("460px");
    expect(onResize).not.toHaveBeenCalled();

    pointer(separator, "pointerup", { clientX: 460 });
    expect(onResize).toHaveBeenCalledTimes(1);
    expect(onResize).toHaveBeenCalledWith(460);
    expect(document.body.classList.contains("is-resizing")).toBe(false);
    expect(separator).toHaveAttribute("data-testid", "resize-test");
  });

  it("widens a right rail when dragged left and ignores other buttons", () => {
    const { onResize, separator } = setup({ side: "right", width: 320 });
    pointer(separator, "pointerdown", { button: 2, clientX: 1000 });
    pointer(separator, "pointermove", { clientX: 900 });
    pointer(separator, "pointerup", { clientX: 900 });
    expect(onResize).not.toHaveBeenCalled();

    dragSeparator(separator, 1000, 900);
    expect(onResize).toHaveBeenCalledWith(420);
  });

  it("clamps to the range and keeps room for the workspace", () => {
    // jsdom lays nothing out, so the pane falls back to its 1024px viewport:
    // 1024 - 480 for the workspace = 544 of room.
    const { onResize, separator } = setup();
    dragSeparator(separator, 380, 900);
    expect(onResize).toHaveBeenLastCalledWith(544);
    dragSeparator(separator, 544, 0);
    expect(onResize).toHaveBeenLastCalledWith(300);
  });

  it("limits a nested pane by its own container", () => {
    const { onResize, separator } = setup({ minRemaining: 280 });
    Object.defineProperty(separator.parentElement!.parentElement, "clientWidth", {
      value: 900,
      configurable: true,
    });

    dragSeparator(separator, 380, 700);
    expect(onResize).toHaveBeenLastCalledWith(620);
  });

  it("subtracts the opposite rail from the room without snapping narrower", () => {
    const { onResize, separator } = setup({ reserved: 320 });
    dragSeparator(separator, 380, 600);
    expect(onResize).toHaveBeenLastCalledWith(380);
  });

  it("keeps a fraction of its container when told to", () => {
    const { onResize, separator } = setup({
      unit: "fraction",
      width: 1 / 3,
      range: { min: 0.15, max: 0.6 },
      minRemaining: 0.15,
    });
    const pane = separator.parentElement!;
    expect(pane.style.width).toBe("33.3333%");
    expect(separator).toHaveAttribute("aria-valuenow", "33");

    // 256px of the 1024px container is a quarter more of the row.
    dragSeparator(separator, 400, 656);
    expect(pane.style.width).toBe("58.3333%");
    expect(onResize).toHaveBeenCalledWith(expect.closeTo(7 / 12, 5));
  });

  it("resets to the default width on double-click", () => {
    const { onResize, separator } = setup({ width: 500 });
    expect(separator).toHaveAttribute("aria-valuenow", "500");

    fireEvent.doubleClick(separator);
    expect(onResize).toHaveBeenLastCalledWith(380);
  });

  it("nudges with the arrow keys", () => {
    const { onResize, separator } = setup();

    fireEvent.keyDown(separator, { key: "ArrowRight" });
    expect(onResize).toHaveBeenLastCalledWith(396);
    fireEvent.keyDown(separator, { key: "ArrowLeft", shiftKey: true });
    expect(onResize).toHaveBeenLastCalledWith(316);
    fireEvent.keyDown(separator, { key: "ArrowUp" });
    expect(onResize).toHaveBeenCalledTimes(2);
  });
});

describe("usePaneWidth", () => {
  it("binds a rail to its pane's preset and remembered width", () => {
    let binding: ReturnType<typeof usePaneWidth> | undefined;
    function Probe() {
      binding = usePaneWidth("sidebar");
      return null;
    }
    useJustGitStore.setState({ paneWidths: { ...defaultPaneWidths(), sidebar: 410 } });
    const { rerender } = render(<Probe />);

    expect(binding).toMatchObject({ width: 410, defaultWidth: 380 });
    expect(binding?.range).toEqual({ min: PANE_WIDTHS.sidebar.min, max: PANE_WIDTHS.sidebar.max });
    expect(binding?.minRemaining).toBe(PANE_WIDTHS.sidebar.room);
    expect(binding?.unit).toBe("px");

    act(() => binding!.onResize(500));
    expect(useJustGitStore.getState().paneWidths.sidebar).toBe(500);
    rerender(<Probe />);
    expect(binding?.width).toBe(500);
  });
});
