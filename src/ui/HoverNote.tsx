import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

const GAP = 6;
const EDGE = 8;

type Opener = { id: string; anchor: HTMLElement; close: () => void };

let openers: readonly Opener[] = [];
let keyboardLast = false;
const listeners = new Set<() => void>();

function publish(next: readonly Opener[]) {
  openers = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const currentOpeners = () => openers;

if (typeof document !== "undefined") {
  document.addEventListener(
    "keydown",
    (event) => {
      keyboardLast = true;
      const shown = openers.at(-1);
      if (event.key !== "Escape" || !shown || !inView(shown.anchor)) return;
      event.stopPropagation();
      shown.close();
    },
    true,
  );
  document.addEventListener("pointerdown", () => (keyboardLast = false), true);
}

export function useHoverNote(enabled = true) {
  const id = useId();
  const [trigger, setTrigger] = useState<HTMLElement | null>(null);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const active = enabled && (hovered || focused) && trigger?.isConnected === true;

  useLayoutEffect(() => {
    if (!active || !trigger) return;
    const close = () => {
      setHovered(false);
      setFocused(false);
    };
    publish([...openers.filter((opener) => opener.id !== id), { id, anchor: trigger, close }]);
    return () => publish(openers.filter((opener) => opener.id !== id));
  }, [active, trigger, id]);

  const shown = useSyncExternalStore(subscribe, currentOpeners, currentOpeners).at(-1)?.id === id;

  const triggerProps = {
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType === "touch") return;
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
  return { id, anchor: active && shown ? trigger : null, trigger: triggerProps };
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
    let frame = 0;
    const place = () => {
      const box = anchor.getBoundingClientRect();
      const { clientWidth: viewWidth, clientHeight: viewHeight } = document.documentElement;
      const { offsetWidth: width, offsetHeight: height } = shown;
      const roomBelow = viewHeight - EDGE - box.bottom - GAP;
      const roomAbove = box.top - GAP - EDGE;
      const below = height <= roomBelow || roomBelow >= roomAbove;
      const top = below ? box.bottom + GAP : box.top - GAP - height;
      shown.style.left = `${String(clamp(box.left, EDGE, viewWidth - EDGE - width))}px`;
      shown.style.top = `${String(clamp(top, EDGE, viewHeight - EDGE - height))}px`;
      shown.style.visibility = inView(anchor) ? "visible" : "hidden";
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

function inView(anchor: HTMLElement) {
  const box = anchor.getBoundingClientRect();
  const { clientWidth, clientHeight } = document.documentElement;
  const clips = [{ top: 0, left: 0, bottom: clientHeight, right: clientWidth }];
  for (let parent = anchor.parentElement; parent; parent = parent.parentElement) {
    if (getComputedStyle(parent).overflow !== "visible") clips.push(parent.getBoundingClientRect());
  }
  return clips.every(
    (clip) =>
      box.bottom >= clip.top &&
      box.top <= clip.bottom &&
      box.right >= clip.left &&
      box.left <= clip.right,
  );
}
