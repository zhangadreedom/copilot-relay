import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

export interface MenuItem {
  key: string;
  label: string;
  onSelect?: () => void;
  danger?: boolean;
  disabled?: boolean;
  checked?: boolean;
  heading?: boolean;
  separator?: boolean;
}

/**
 * Fixed-position popover so it is not clipped by the rail's own scroller.
 * This is the non-drag path into every grouping action — keyboard and touch
 * users have nothing else — so it closes politely but is never the fallback
 * that got skipped.
 */
export function RailMenu({
  anchor,
  items,
  children,
  onClose
}: {
  anchor: DOMRect;
  items?: MenuItem[];
  children?: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: anchor.bottom + 4, left: anchor.left });

  // Layout effects run before paint, so the provisional position above is never
  // seen. Do not hide the menu until it is measured — an element that is not
  // visible cannot take focus, which would break the keyboard path below.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const top =
      anchor.bottom + 4 + r.height > window.innerHeight - 8
        ? Math.max(8, anchor.top - r.height - 4)
        : anchor.bottom + 4;
    setPos({ top, left: Math.max(8, anchor.right - r.width) });
  }, [anchor]);

  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, []);

  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    window.addEventListener("scroll", onClose, true);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("scroll", onClose, true);
      window.removeEventListener("resize", onClose);
    };
  }, [onClose]);

  return (
    <div
      className="menu"
      ref={ref}
      role="menu"
      style={{ top: pos.top, left: pos.left }}
    >
      {children}
      {items?.map((it) => {
        if (it.separator) return <div className="menu-sep" key={it.key} />;
        if (it.heading)
          return (
            <div className="menu-head" key={it.key}>
              {it.label}
            </div>
          );
        return (
          <button
            key={it.key}
            role="menuitem"
            className={`menu-item${it.danger ? " danger" : ""}`}
            disabled={it.disabled}
            onClick={() => {
              it.onSelect?.();
            }}
          >
            <span className="menu-label">{it.label}</span>
            {it.checked && <span className="menu-tick">✓</span>}
          </button>
        );
      })}
    </div>
  );
}
