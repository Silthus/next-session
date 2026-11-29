import type { ReactNode } from "react";
import { cn } from "./cn";

export function HoverNote({
  id,
  fill = false,
  children,
}: {
  id: string;
  fill?: boolean;
  children: ReactNode;
}) {
  return (
    <span
      id={id}
      role="tooltip"
      className={cn(
        "pointer-events-none absolute top-full left-0 z-20 hidden pt-1.5 opacity-0 transition-opacity duration-150 group-focus-within/note:opacity-100 group-hover/note:opacity-100 pointer-fine:block",
        fill ? "right-0" : "w-max max-w-60",
      )}
    >
      <span className="block rounded-md bg-ink px-2.5 py-2 text-left text-xs leading-snug font-medium text-paper shadow-card">
        {children}
      </span>
    </span>
  );
}
