import { useRef, useState } from "react";

/** Drop-zone key for the 其他对话 bucket. */
export const UNGROUPED = "__ungrouped__";

/** Movement in px before a press becomes a drag instead of a click. */
const THRESHOLD = 4;
/** Hover this long over a collapsed group and it opens so you can aim inside. */
const HOVER_EXPAND_MS = 600;
/** Distance from the scroller edge that starts auto-scrolling. */
const EDGE = 48;
const EDGE_SPEED = 10;

export interface DragView {
  kind: "conv" | "group";
  id: string;
  label: string;
  x: number;
  y: number;
  /** false until the pointer clears THRESHOLD — until then it is still a click */
  active: boolean;
  /** conv drag: drop zone under the pointer (group id or UNGROUPED) */
  over: string | null;
  /** group drag: group the insertion line sits above; null = end of list */
  before: string | null;
}

interface Opts {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  onDropConv: (convId: string, groupId: string | null) => void;
  onDropGroup: (groupId: string, beforeId: string | null) => void;
  isCollapsed: (groupId: string) => boolean;
  setCollapsed: (groupId: string, collapsed: boolean) => void;
}

/**
 * Pointer-event drag for the rail. Hand-written rather than pulled from a
 * library because the two behaviours that matter here — spring-loaded
 * collapsed groups and edge auto-scroll — are the parts libraries make hardest
 * to reach, and the company build should carry as few dependencies as it can.
 *
 * Touch is deliberately excluded: the ⋯ menu is the path there (and for the
 * keyboard), so the rail stays scrollable by finger.
 */
export function useRailDrag(o: Opts) {
  const [view, setView] = useState<DragView | null>(null);
  const opts = useRef(o);
  opts.current = o;
  const busy = useRef(false);
  /** set for one tick after a real drag so the trailing click is swallowed */
  const swallow = useRef(false);

  const startDrag = (
    e: React.PointerEvent,
    kind: DragView["kind"],
    id: string,
    label: string
  ) => {
    if (e.button !== 0 || e.pointerType === "touch" || busy.current) return;
    busy.current = true;

    const node = e.currentTarget as HTMLElement;
    const pointerId = e.pointerId;
    try {
      // capture keeps the gesture alive past the window edge; the move/up
      // listeners live on window, so losing it is survivable
      node.setPointerCapture(pointerId);
    } catch {
      /* no live pointer with this id */
    }

    let v: DragView = {
      kind,
      id,
      label,
      x: e.clientX,
      y: e.clientY,
      active: false,
      over: null,
      before: null
    };
    let last = { x: e.clientX, y: e.clientY };
    let autoOpened: string | null = null;
    let hoverFor: string | null = null;
    let hoverTimer = 0;
    let raf = 0;
    let dir = 0;

    const apply = (patch: Partial<DragView>) => {
      v = { ...v, ...patch };
      setView(v);
    };

    const resolve = () => {
      if (v.kind === "conv") {
        const el = document.elementFromPoint(last.x, last.y) as HTMLElement | null;
        const over = el?.closest<HTMLElement>("[data-drop]")?.dataset.drop ?? null;
        if (over === v.over) return;
        apply({ over });

        window.clearTimeout(hoverTimer);
        hoverFor = null;
        if (over && over !== UNGROUPED && opts.current.isCollapsed(over)) {
          hoverFor = over;
          hoverTimer = window.setTimeout(() => {
            if (!hoverFor) return;
            opts.current.setCollapsed(hoverFor, false);
            autoOpened = hoverFor;
            hoverFor = null;
          }, HOVER_EXPAND_MS);
        }
        // pointer wandered off the group we opened for it — put it back
        if (autoOpened && over !== autoOpened) {
          opts.current.setCollapsed(autoOpened, true);
          autoOpened = null;
        }
      } else {
        const others = Array.from(
          document.querySelectorAll<HTMLElement>("[data-group-section]")
        ).filter((el) => el.dataset.groupSection !== v.id);
        let before: string | null = null;
        for (const el of others) {
          const r = el.getBoundingClientRect();
          if (last.y < r.top + r.height / 2) {
            before = el.dataset.groupSection ?? null;
            break;
          }
        }
        if (before !== v.before) apply({ before });
      }
    };

    const tick = () => {
      const el = opts.current.scrollRef.current;
      if (el && dir) {
        el.scrollTop += dir * EDGE_SPEED;
        resolve();
      }
      raf = requestAnimationFrame(tick);
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      last = { x: ev.clientX, y: ev.clientY };
      if (!v.active) {
        if (
          Math.abs(ev.clientX - v.x) < THRESHOLD &&
          Math.abs(ev.clientY - v.y) < THRESHOLD
        ) {
          return;
        }
        apply({ active: true, x: ev.clientX, y: ev.clientY });
        raf = requestAnimationFrame(tick);
      } else {
        apply({ x: ev.clientX, y: ev.clientY });
      }

      const box = opts.current.scrollRef.current?.getBoundingClientRect();
      dir = !box
        ? 0
        : ev.clientY < box.top + EDGE
          ? -1
          : ev.clientY > box.bottom - EDGE
            ? 1
            : 0;
      resolve();
    };

    const finish = (commit: boolean) => {
      window.clearTimeout(hoverTimer);
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, true);
      try {
        node.releasePointerCapture(pointerId);
      } catch {
        // the pointer is already gone; nothing to release
      }

      if (v.active) {
        swallow.current = true;
        window.setTimeout(() => {
          swallow.current = false;
        }, 0);

        if (commit && v.kind === "conv" && v.over) {
          const target = v.over === UNGROUPED ? null : v.over;
          opts.current.onDropConv(v.id, target);
          // dropped into the group we sprang open: leave it open
          if (autoOpened && autoOpened === target) autoOpened = null;
        }
        if (commit && v.kind === "group") {
          opts.current.onDropGroup(v.id, v.before);
        }
      }
      if (autoOpened) opts.current.setCollapsed(autoOpened, true);

      busy.current = false;
      setView(null);
    };

    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) finish(true);
    };
    const onCancel = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) finish(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      finish(false);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);
    setView(v);
  };

  return {
    drag: view,
    startDrag,
    /** true for the click that ends a drag, so rows do not also get selected */
    swallowClick: () => swallow.current
  };
}
