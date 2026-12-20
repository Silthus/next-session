import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { IsoMonth } from "../../../../shared/dates";
import { ResetMonth } from "../calendar/ResetMonth";
import type { PlayerProgress, PlayerRow } from "../../../../shared/monthSummary";
import { Avatar } from "../../../ui/Avatar";
import { Button } from "../../../ui/Button";
import { cn } from "../../../ui/cn";
import { IconCheck, IconMore } from "../../../ui/icons";
import { focusRing, mutedStepsUp } from "../../../ui/interactive";
import { LinkNote } from "../../../ui/LinkNote";
import { errorMessage } from "../../../lib/errors";
import { NameForm } from "./NameForm";
import { EmptyLine, RailCard } from "./RailCard";

type PlayersProps<Player extends PlayerRow> = {
  progress: readonly PlayerProgress<Player>[];
  addRequest?: number;
  reset?: { month: IsoMonth; run: (player: Player) => Promise<void> };
  onAdd: (name: string) => Promise<unknown>;
  onRename: (playerId: Player["_id"], name: string) => Promise<unknown>;
  onRemove: (playerId: Player["_id"]) => Promise<unknown>;
  onRelease: (playerId: Player["_id"], claimedAt: number | undefined) => Promise<unknown>;
};

type AddForm = "closed" | "open" | "openedByGm";

export function Players<Player extends PlayerRow>({
  progress,
  addRequest = 0,
  reset,
  onAdd,
  onRename,
  onRemove,
  onRelease,
}: PlayersProps<Player>) {
  const [addForm, setAddForm] = useState<AddForm>(progress.length === 0 ? "open" : "closed");
  const [handledAddRequest, setHandledAddRequest] = useState(addRequest);
  if (addRequest !== handledAddRequest) {
    setHandledAddRequest(addRequest);
    setAddForm("openedByGm");
  }
  const addButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const refocusAdd = useRef(false);
  const closeForm = () => {
    refocusAdd.current = true;
    setAddForm("closed");
  };

  useEffect(() => {
    if (addForm !== "closed" || !refocusAdd.current) return;
    refocusAdd.current = false;
    addButton.current?.focus();
  }, [addForm]);

  return (
    <RailCard
      title={`Players · ${String(progress.length)}`}
      status={rosterStatus(progress)}
      headingRef={heading}
      action={
        addForm === "closed" && (
          <button
            ref={addButton}
            type="button"
            aria-label="Add player"
            onClick={() => setAddForm("openedByGm")}
            className={cn(
              "rounded-sm text-xs font-semibold text-accent-strong hover:underline",
              focusRing,
            )}
          >
            + Add
          </button>
        )
      }
    >
      {progress.length === 0 && (
        <EmptyLine>
          Players add themselves when they open your link. You can also add names now.
        </EmptyLine>
      )}
      {progress.length > 0 && (
        <ul className="mt-3 flex max-h-[26.5rem] flex-col gap-0.5 overflow-y-auto">
          {progress.map((entry) => (
            <PlayerItem
              key={entry.player._id}
              entry={entry}
              reset={reset}
              onRename={(name) => onRename(entry.player._id, name)}
              onRemove={async () => {
                await onRemove(entry.player._id);
                (addButton.current ?? heading.current)?.focus();
              }}
              onRelease={(claimedAt) => onRelease(entry.player._id, claimedAt)}
            />
          ))}
        </ul>
      )}
      {addForm !== "closed" && (
        <NameForm
          label="Player name"
          autoFocus={addForm === "openedByGm"}
          focusRequest={addRequest}
          placeholder="Player name"
          submitLabel="Add"
          topic="roster"
          className="mt-3"
          readyForNextAfterSubmit
          onSubmit={onAdd}
          onCancel={closeForm}
        />
      )}
    </RailCard>
  );
}

function rosterStatus(progress: readonly PlayerProgress<PlayerRow>[]) {
  const fillable = progress[0]?.fillable ?? 0;
  if (fillable === 0) return undefined;
  const quiet = progress.filter((entry) => entry.answered === 0).length;
  if (quiet > 0) return `${String(quiet)} still to answer`;
  const done = progress.filter((entry) => entry.answered === fillable).length;
  if (done === progress.length) return "Everyone answered every night";
  return `${String(done)} of ${String(progress.length)} answered every night`;
}

export function PlayerProgressList({
  progress,
}: {
  progress: readonly PlayerProgress<PlayerRow>[];
}) {
  return (
    <RailCard title={`Players · ${String(progress.length)}`} status={rosterStatus(progress)}>
      <ul className="mt-3 flex max-h-[26.5rem] flex-col gap-3 overflow-y-auto">
        {progress.map(({ player, answered, fillable }) => (
          <li key={player._id} className="flex items-center gap-2.5">
            <Avatar name={player.name} size="sm" />
            <span className="min-w-0 flex-1 truncate text-sm font-medium">
              {player.name}
              <AnswerTrack answered={answered} fillable={fillable} />
            </span>
            <AnswerProgress answered={answered} fillable={fillable} />
          </li>
        ))}
      </ul>
    </RailCard>
  );
}

type Mode = "view" | "actions" | "renaming" | "confirmingRemove" | "confirmingUnlock";

function PlayerItem<Player extends PlayerRow>({
  entry: { player, answered, fillable },
  reset,
  onRename,
  onRemove,
  onRelease,
}: {
  entry: PlayerProgress<Player>;
  reset?: PlayersProps<Player>["reset"];
  onRename: (name: string) => Promise<unknown>;
  onRemove: () => Promise<unknown>;
  onRelease: (claimedAt: number | undefined) => Promise<unknown>;
}) {
  const [mode, setMode] = useState<Mode>("view");
  const [refocusOnUnlocked, setRefocusOnUnlocked] = useState(false);
  const [confirmedClaim, setConfirmedClaim] = useState<number | undefined>();
  if (mode === "confirmingUnlock" && (!player.claimed || player.claimedAt !== confirmedClaim)) {
    setMode("view");
    setRefocusOnUnlocked(true);
  }
  const more = useRef<HTMLButtonElement>(null);
  const refocusMore = useRef(false);
  const actionsId = useId();
  const backToView = () => {
    refocusMore.current = true;
    setMode("view");
  };
  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    if (event.target instanceof Element && event.target.closest("dialog")) return;
    event.stopPropagation();
    backToView();
  };

  useEffect(() => {
    if (mode !== "view" || !(refocusMore.current || refocusOnUnlocked)) return;
    refocusMore.current = false;
    setRefocusOnUnlocked(false);
    more.current?.focus();
  }, [mode, refocusOnUnlocked]);

  if (mode === "renaming") {
    return (
      <li className="py-1">
        <NameForm
          label={`New name for ${player.name}`}
          initialName={player.name}
          submitLabel="Save"
          topic="roster"
          onSubmit={async (name) => {
            await onRename(name);
            backToView();
          }}
          onCancel={backToView}
        />
      </li>
    );
  }
  if (mode === "confirmingRemove") {
    return (
      <li className="py-1">
        <RemoveConfirm name={player.name} onRemove={onRemove} onKeep={backToView} />
      </li>
    );
  }
  if (mode === "confirmingUnlock") {
    return (
      <li className="py-1">
        <UnlockConfirm
          name={player.name}
          onUnlock={async () => {
            await onRelease(confirmedClaim);
            backToView();
          }}
          onKeep={backToView}
        />
      </li>
    );
  }
  const showingActions = mode === "actions";
  const canReset = !player.claimed && answered > 0 && reset;
  return (
    <li
      onKeyDown={showingActions ? closeOnEscape : undefined}
      className={cn(
        "group flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-md px-1.5 py-1.5 transition-colors duration-150 hover:bg-surface-hover",
        mutedStepsUp,
      )}
    >
      <Avatar name={player.name} image={player.image} size="sm" />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1 text-sm font-medium">
          <span className="truncate">{player.name}</span>
          {player.claimed && (
            <LinkNote
              label={`Why ${player.name} is locked`}
              note={`Kept by an account. Only that account can answer as ${player.name} until you unlock ${player.name}.`}
              className="-my-1 size-6"
              iconClassName="size-3.5"
            />
          )}
        </span>
        <AnswerTrack answered={answered} fillable={fillable} />
      </span>
      {showingActions ? (
        <span
          id={actionsId}
          className={cn(
            "flex items-center gap-1",
            player.claimed || canReset ? "order-last basis-full justify-end flex-wrap" : "shrink-0",
          )}
        >
          <button type="button" className={rowActionClassName} onClick={() => setMode("renaming")}>
            Rename
          </button>
          {canReset && (
            <ResetMonth
              key={reset.month}
              name={player.name}
              month={reset.month}
              className={rowActionClassName}
              onReset={async () => {
                await reset.run(player);
                backToView();
              }}
            />
          )}
          {player.claimed && (
            <button
              type="button"
              className={rowActionClassName}
              onClick={() => {
                setConfirmedClaim(player.claimedAt);
                setMode("confirmingUnlock");
              }}
            >
              Unlock
            </button>
          )}
          <button
            type="button"
            className={cn(rowActionClassName, "text-busy hover:bg-busy-soft")}
            onClick={() => setMode("confirmingRemove")}
          >
            Remove
          </button>
        </span>
      ) : (
        <AnswerProgress answered={answered} fillable={fillable} />
      )}
      <button
        ref={more}
        type="button"
        aria-label={`More for ${player.name}`}
        aria-expanded={showingActions}
        aria-controls={showingActions ? actionsId : undefined}
        onClick={() => setMode(showingActions ? "view" : "actions")}
        className={cn(
          "rounded-sm p-1 text-ink-3 transition-opacity hover:text-ink focus-visible:opacity-100 aria-expanded:opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100",
          focusRing,
        )}
      >
        <IconMore />
      </button>
    </li>
  );
}

const rowActionClassName = `rounded-sm px-2 py-1 text-xs font-semibold text-ink-2 transition-colors hover:bg-surface hover:text-ink ${focusRing}`;

function AnswerTrack({ answered, fillable }: { answered: number; fillable: number }) {
  if (fillable === 0) return null;
  const done = answered === fillable;
  return (
    <span
      aria-hidden="true"
      className="mt-1 block h-1 w-full max-w-28 overflow-hidden rounded-full bg-surface-2"
    >
      <span
        className={cn(
          "block h-full rounded-full transition-[width] duration-300 ease-out",
          done ? "bg-free" : "bg-accent",
        )}
        style={{ width: `${String(Math.round((answered / fillable) * 100))}%` }}
      />
    </span>
  );
}

function AnswerProgress({ answered, fillable }: { answered: number; fillable: number }) {
  if (fillable > 0 && answered === fillable) {
    return (
      <span role="img" aria-label="Answered every night" className="text-free">
        <IconCheck className="size-3.5" />
      </span>
    );
  }
  return (
    <span
      className={cn(
        "font-mono text-[11px] tabular-nums",
        answered === 0 ? "text-ink-3" : "text-ink-2",
      )}
    >
      {`${String(answered)}/${String(fillable)}`}
    </span>
  );
}

function RemoveConfirm({
  name,
  onRemove,
  onKeep,
}: {
  name: string;
  onRemove: () => Promise<unknown>;
  onKeep: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const questionId = useId();
  const remove = async () => {
    setBusy(true);
    setFailure(null);
    try {
      await onRemove();
    } catch (error) {
      setFailure(errorMessage(error, "roster"));
      setBusy(false);
    }
  };
  return (
    <div
      role="group"
      aria-labelledby={questionId}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        if (!busy) onKeep();
      }}
      className="rounded-md bg-busy-soft p-2.5 text-xs text-ink"
    >
      <p id={questionId} className="font-medium break-words">
        {`Remove ${name}? Their answers go too.`}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="danger"
          busy={busy && "Removing…"}
          onClick={() => void remove()}
          className="max-w-full"
        >
          <span className="truncate">{`Remove ${name}`}</span>
        </Button>
        <Button size="sm" variant="ghost" onClick={onKeep} disabled={busy} autoFocus>
          Keep
        </Button>
      </div>
      {failure && (
        <p role="alert" className="mt-2 font-medium text-busy">
          {failure}
        </p>
      )}
    </div>
  );
}

function UnlockConfirm({
  name,
  onUnlock,
  onKeep,
}: {
  name: string;
  onUnlock: () => Promise<unknown>;
  onKeep: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const questionId = useId();
  const unlock = async () => {
    setBusy(true);
    setFailure(null);
    try {
      await onUnlock();
    } catch (error) {
      setFailure(errorMessage(error, "roster"));
      setBusy(false);
    }
  };
  return (
    <div
      role="group"
      aria-labelledby={questionId}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        if (!busy) onKeep();
      }}
      className="rounded-md bg-surface-2 p-2.5 text-xs text-ink"
    >
      <p id={questionId} className="font-medium break-words">
        {`Unlock ${name}? Anyone with your link can answer as ${name} again. ${name}'s answers stay. The account that kept ${name} may get cancellations for this group's upcoming calendar invites.`}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          size="sm"
          busy={busy && "Unlocking…"}
          onClick={() => void unlock()}
          className="max-w-full"
        >
          <span className="truncate">{`Unlock ${name}`}</span>
        </Button>
        <Button size="sm" variant="ghost" onClick={onKeep} disabled={busy} autoFocus>
          Keep locked
        </Button>
      </div>
      {failure && (
        <p role="alert" className="mt-2 font-medium text-busy">
          {failure}
        </p>
      )}
    </div>
  );
}
