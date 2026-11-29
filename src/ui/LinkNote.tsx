import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "./cn";
import { IconLink } from "./icons";
import { focusRing } from "./interactive";

export function LinkNote({
  label,
  note,
  className,
  iconClassName,
}: {
  label: string;
  note: string;
  className?: string;
  iconClassName?: string;
}) {
  const noteId = `link-note${useId().replace(/[^\w-]/g, "")}`;
  const anchor = `--${noteId}`;
  const native = "popover" in HTMLElement.prototype;
  const [shownWithoutPopover, setShownWithoutPopover] = useState(false);
  const link = useRef<HTMLButtonElement>(null);
  const noteBox = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!shownWithoutPopover) return;
    const hide = () => setShownWithoutPopover(false);
    const hideOutside = (event: PointerEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      if (!link.current?.contains(target) && !noteBox.current?.contains(target)) hide();
    };
    const hideOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide();
    };
    const hideOnFocusElsewhere = (event: FocusEvent) => {
      if (event.target !== link.current) hide();
    };
    document.addEventListener("pointerdown", hideOutside);
    document.addEventListener("keydown", hideOnEscape);
    document.addEventListener("focusin", hideOnFocusElsewhere);
    return () => {
      document.removeEventListener("pointerdown", hideOutside);
      document.removeEventListener("keydown", hideOnEscape);
      document.removeEventListener("focusin", hideOnFocusElsewhere);
    };
  }, [shownWithoutPopover]);

  const noteElement = (
    <span
      ref={noteBox}
      id={noteId}
      popover={native ? "auto" : undefined}
      hidden={!native && !shownWithoutPopover}
      onClick={native ? undefined : () => setShownWithoutPopover(false)}
      style={{ positionAnchor: anchor }}
      className={cn(
        "rounded-md border-0 bg-ink px-2.5 py-2 text-left text-xs leading-snug font-medium wrap-anywhere text-paper shadow-card",
        native ? "link-note w-max max-w-60" : "fixed inset-x-4 bottom-4 z-50",
      )}
    >
      {note}
    </span>
  );

  return (
    <>
      <button
        ref={link}
        type="button"
        popoverTarget={native ? noteId : undefined}
        aria-expanded={native ? undefined : shownWithoutPopover}
        onClick={native ? undefined : () => setShownWithoutPopover((shown) => !shown)}
        aria-label={label}
        aria-describedby={noteId}
        title={note}
        style={{ anchorName: anchor }}
        className={cn(
          "grid shrink-0 cursor-help place-items-center rounded-full text-ink-3 transition-colors duration-150 hover:text-ink",
          focusRing,
          className,
        )}
      >
        <IconLink className={iconClassName} />
      </button>
      {native ? noteElement : createPortal(noteElement, document.body)}
    </>
  );
}
