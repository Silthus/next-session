import { useId, useState } from "react";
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
  const [shownInline, setShownInline] = useState(false);
  return (
    <>
      <button
        type="button"
        popoverTarget={native ? noteId : undefined}
        aria-expanded={native ? undefined : shownInline}
        onClick={native ? undefined : () => setShownInline((shown) => !shown)}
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
        hidden={!native && !shownInline}
        style={{ positionAnchor: anchor }}
        className="link-note w-max max-w-60 rounded-md border-0 bg-ink px-2.5 py-2 text-left text-xs leading-snug font-medium wrap-anywhere text-paper shadow-card"
      >
        {note}
      </span>
    </>
  );
}
