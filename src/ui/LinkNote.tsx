import { useId } from "react";
import { cn } from "./cn";
import { IconLink } from "./icons";
import { focusRing } from "./interactive";

// The chain link on a Claimed Player. Tap, click or Enter opens its note as a
// native popover: the browser keeps it above scrolling lists, and closes it on
// Escape or a tap elsewhere. `.link-note` in index.css places it at the link.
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
  return (
    <>
      <button
        type="button"
        popoverTarget={noteId}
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
      <span
        id={noteId}
        popover="auto"
        style={{ positionAnchor: anchor }}
        className="link-note w-max max-w-60 rounded-md border-0 bg-ink px-2.5 py-2 text-left text-xs leading-snug font-medium text-paper shadow-card"
      >
        {note}
      </span>
    </>
  );
}
