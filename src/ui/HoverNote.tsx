import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

const GAP = 6;
const EDGE = 8;

let keyboardLast = false;
let closeOpenNote: (() => void) | null = null;
if (typeof document !== "undefined") {
  document.addEventListener("keydown", () => (keyboardLast = true), true);
  document.addEventListener("pointerdown", () => (keyboardLast = false), true);
}

export function useHoverNote() {
  const id = useId();
  const [trigger, setTrigger] = useState<HTMLElement | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);

  const close = useCallback(() => {
    setHovered(false);
    setFocused(false);
  }, []);
  const openOn = (element: HTMLElement) => {
    if (closeOpenNote !== close) closeOpenNote?.();
    closeOpenNote = close;
    setTrigger(element);
  };

  const triggerProps = {
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType === "touch") return;
      openOn(event.currentTarget);
      setHovered(true);
    },
    onPointerLeave: () => setHovered(false),
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (!keyboardLast) return;
      openOn(event.currentTarget);
      setFocused(true);
    },
    onBlur: () => setFocused(false),
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.key !== "Escape" || !(hovered || focused)) return;
      event.stopPropagation();
      close();
    },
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
    const clips = clippingAncestors(anchor);
    let frame = 0;
    const place = () => {
      const box = anchor.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = shown;
      const roomBelow = window.innerHeight - EDGE - box.bottom - GAP;
      const roomAbove = box.top - GAP - EDGE;
      const below = height <= roomBelow || roomBelow >= roomAbove;
      const top = below ? box.bottom + GAP : box.top - GAP - height;
      shown.style.left = `${String(clamp(box.left, EDGE, window.innerWidth - EDGE - width))}px`;
      shown.style.top = `${String(clamp(top, EDGE, window.innerHeight - EDGE - height))}px`;
      shown.style.visibility = inView(box, clips) ? "visible" : "hidden";
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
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

function clippingAncestors(anchor: HTMLElement) {
  const clips: HTMLElement[] = [];
  for (let parent = anchor.parentElement; parent; parent = parent.parentElement) {
    if (getComputedStyle(parent).overflow !== "visible") clips.push(parent);
  }
  return clips;
}

function inView(box: DOMRect, clips: HTMLElement[]) {
  const viewport = { top: 0, left: 0, bottom: window.innerHeight, right: window.innerWidth };
  return [viewport, ...clips.map((clip) => clip.getBoundingClientRect())].every(
    (clip) =>
      box.bottom >= clip.top &&
      box.top <= clip.bottom &&
      box.right >= clip.left &&
      box.left <= clip.right,
  );
}
