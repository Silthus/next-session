import {
  useEffect,
  useId,
  useState,
  type FocusEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

const GAP = 6;
const EDGE = 8;
const WIDTH = 240;
const ROOM_BELOW = 96;

type Place = { left: number; top?: number; bottom?: number };

function placeBeside(target: Element): Place {
  const box = target.getBoundingClientRect();
  const left = Math.max(EDGE, Math.min(box.left, window.innerWidth - EDGE - WIDTH));
  return box.bottom + ROOM_BELOW > window.innerHeight
    ? { left, bottom: window.innerHeight - box.top + GAP }
    : { left, top: box.bottom + GAP };
}

export function useHoverNote() {
  const id = useId();
  const [place, setPlace] = useState<Place | null>(null);

  useEffect(() => {
    if (!place) return;
    const hide = () => setPlace(null);
    window.addEventListener("scroll", hide, { capture: true, passive: true });
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("scroll", hide, { capture: true });
      window.removeEventListener("resize", hide);
    };
  }, [place]);

  const trigger = {
    onPointerEnter: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType === "mouse") setPlace(placeBeside(event.currentTarget));
    },
    onPointerLeave: () => setPlace(null),
    onFocus: (event: FocusEvent<HTMLElement>) => {
      if (event.currentTarget.matches(":focus-visible")) setPlace(placeBeside(event.currentTarget));
    },
    onBlur: () => setPlace(null),
  };
  return { id, place, trigger };
}

export function HoverNote({
  id,
  place,
  children,
}: {
  id: string;
  place: Place | null;
  children: ReactNode;
}) {
  return createPortal(
    <span
      id={id}
      role="tooltip"
      hidden={!place}
      style={
        place
          ? { ...place, maxWidth: `min(${String(WIDTH)}px, 100vw - ${String(2 * EDGE)}px)` }
          : undefined
      }
      className="pointer-events-none fixed z-50 w-max rounded-md bg-ink px-2.5 py-2 text-left text-xs leading-snug font-medium wrap-anywhere text-paper shadow-card"
    >
      {children}
    </span>,
    document.body,
  );
}
