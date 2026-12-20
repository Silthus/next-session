import { useState } from "react";
import type { IsoMonth } from "../../../../shared/dates";
import { errorMessage } from "../../../lib/errors";
import { Button } from "../../../ui/Button";
import { Sheet } from "../../../ui/Sheet";
import { monthLabel } from "./calendarDates";

export function ResetMonth({
  name,
  month,
  shared = false,
  onReset,
  className,
}: {
  name: string;
  month: IsoMonth;
  shared?: boolean;
  onReset: () => Promise<unknown>;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function reset() {
    setBusy(true);
    setFailure(null);
    try {
      await onReset();
      setOpen(false);
    } catch (error) {
      setFailure(errorMessage(error, "clearMonth"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => {
          setFailure(null);
          setOpen(true);
        }}
      >
        Reset month
      </button>
      <Sheet
        open={open}
        title={`Reset ${monthLabel(month)} for ${name}?`}
        dismissible={!busy}
        onClose={() => setOpen(false)}
      >
        <p className="text-sm text-ink-2">
          Clear all answers for the remaining nights in this month. Past nights and sessions stay as
          they are.
        </p>
        {shared && (
          <p className="mt-3 text-sm font-semibold">
            This clears your shared availability in every group where you play with this account.
          </p>
        )}
        {failure && (
          <p role="alert" className="mt-3 text-sm text-busy">
            {failure}
          </p>
        )}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button variant="danger" busy={busy && "Resetting…"} onClick={() => void reset()}>
            Reset month
          </Button>
        </div>
      </Sheet>
    </>
  );
}
