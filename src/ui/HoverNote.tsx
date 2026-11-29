import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

const GAP = 6;
const EDGE = 8;

let keyboardLast = false;
if (typeof document !== "undefined") {
  document.addEventListener("keydown", () => (keyboardLast = true), true);
  document.addEventListener("pointerdown", () => (keyboardLast = false), true);
}

export function useHoverNote() {
  const id = useId();
  const [trigger, setTrigger] = useState<HTMLElement | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);

  const triggerProps = {
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType !== "mouse") return;
      setTrigger(event.currentTarget);
      setHovered(true);
    },
    onPointerLeave: () => setHovered(false),
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (!keyboardLast) return;
      setTrigger(event.currentTarget);
      setFocused(true);
    },
    onBlur: () => setFocused(false),
  };
  const open = (hovered || focused) && trigger?.isConnected === true;
  return { id, anchor: open ? trigger : null, trigger: triggerProps };
}

export function HoverNote({
  id,
  anchor,
  children,
}: {
  id: string;
  anchor: HTMLElement | null;
  children: ReactNode;
}) {
  const note = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const shown = note.current;
    if (!anchor || !shown) return;
    const place = () => {
      const box = anchor.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = shown;
      const roomBelow = window.innerHeight - EDGE - box.bottom - GAP;
      const roomAbove = box.top - GAP - EDGE;
      const below = height <= roomBelow || roomBelow >= roomAbove;
      const top = below ? box.bottom + GAP : box.top - GAP - height;
      shown.style.left = `${String(clamp(box.left, EDGE, window.innerWidth - EDGE - width))}px`;
      shown.style.top = `${String(clamp(top, EDGE, window.innerHeight - EDGE - height))}px`;
      shown.style.visibility = shownWithin(anchor, box) ? "visible" : "hidden";
    };
    place();
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    resized?.observe(shown);
    window.addEventListener("scroll", place, { capture: true, passive: true });
    window.addEventListener("resize", place);
    return () => {
      resized?.disconnect();
      window.removeEventListener("scroll", place, { capture: true });
      window.removeEventListener("resize", place);
    };
  }, [anchor]);

  return createPortal(
    <span
      ref={note}
      id={id}
      role="tooltip"
      hidden={!anchor}
      className="pointer-events-none fixed z-50 w-max max-w-[min(15rem,calc(100vw-1rem))] rounded-md bg-ink px-2.5 py-2 text-left text-xs leading-snug font-medium wrap-anywhere text-paper shadow-card"
    >
      {children}
    </span>,
    document.body,
  );
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, max));
}

function shownWithin(anchor: HTMLElement, box: DOMRect) {
  for (let parent = anchor.parentElement; parent; parent = parent.parentElement) {
    if (getComputedStyle(parent).overflow === "visible") continue;
    const clip = parent.getBoundingClientRect();
    if (box.bottom < clip.top || box.top > clip.bottom) return false;
    if (box.right < clip.left || box.left > clip.right) return false;
  }
  return true;
}
