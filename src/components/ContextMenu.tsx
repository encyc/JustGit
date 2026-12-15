import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

export interface ContextMenuItem {
  id: string;
  label: string;
  onSelect: () => void;
  icon?: ReactNode;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  separatorBefore?: boolean;
}

export interface ContextMenuState {
  x: number;
  y: number;
  items: ContextMenuItem[];
}

export function useContextMenu() {
  const [menu, setMenu] = useState<ContextMenuState | null>(null);

  const open = (e: ReactMouseEvent, items: ContextMenuItem[]) => {
    e.preventDefault();
    e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, items });
  };

  const close = () => setMenu(null);

  return { menu, open, close };
}

export function ContextMenuHost({
  menu,
  onClose,
}: {
  menu: ContextMenuState | null;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: menu?.x ?? 0, y: menu?.y ?? 0 });

  useLayoutEffect(() => {
    if (!menu) return;
    const el = ref.current;
    if (!el) {
      setPos({ x: menu.x, y: menu.y });
      return;
    }
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const x = Math.max(4, Math.min(menu.x, vw - rect.width - 4));
    const y = Math.max(4, Math.min(menu.y, vh - rect.height - 4));
    setPos({ x, y });
    const firstEnabled = el.querySelector<HTMLButtonElement>(
      'button[role="menuitem"]:not([disabled])'
    );
    firstEnabled?.focus();
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    const onDismiss = () => onClose();
    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("contextmenu", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onDismiss);
    window.addEventListener("blur", onDismiss);
    window.addEventListener("scroll", onDismiss, true);
    return () => {
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("contextmenu", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onDismiss);
      window.removeEventListener("blur", onDismiss);
      window.removeEventListener("scroll", onDismiss, true);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  return createPortal(
    <div
      ref={ref}
      role="menu"
      data-testid="context-menu"
      style={{ left: pos.x, top: pos.y }}
      className="fixed z-[100] min-w-[190px] max-w-[280px] py-1 rounded-[4px] border border-subtle bg-elevated shadow-2xl text-[12px] text-ink select-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      {menu.items.map((item) => (
        <div key={item.id}>
          {item.separatorBefore && (
            <div className="my-1 h-px bg-subtle" role="separator" />
          )}
          <button
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
            className={`w-full px-2.5 h-[26px] flex items-center gap-2 text-left transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              item.danger
                ? "text-danger hover:bg-danger/15"
                : "text-ink hover:bg-[var(--sel-bg)] hover:text-[var(--sel-fg)]"
            }`}
          >
            {item.icon && (
              <span className="w-3.5 h-3.5 shrink-0 flex items-center justify-center">
                {item.icon}
              </span>
            )}
            <span className="flex-1 truncate">{item.label}</span>
            {item.shortcut && (
              <span className="shrink-0 text-[10px] font-mono text-ink-dim">
                {item.shortcut}
              </span>
            )}
          </button>
        </div>
      ))}
    </div>,
    document.body
  );
}
