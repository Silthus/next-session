import { useMutation } from "convex/react";
import { useRef } from "react";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { IsoMonth } from "../../../../shared/dates";
import { errorMessage } from "../../../lib/errors";
import { monthLabel } from "../calendar/calendarDates";
import type { ShowToast } from "../useToast";

export function useRailActions(groupId: Id<"groups">, show: ShowToast) {
  const linkChanging = useRef(false);
  const rotateShareToken = useMutation(api.groups.rotateShareToken);
  const undoRotateShareToken = useMutation(api.groups.undoRotateShareToken);
  const addPlayer = useMutation(api.roster.addPlayer);
  const renamePlayer = useMutation(api.roster.renamePlayer);
  const removePlayer = useMutation(api.roster.removePlayer);
  const releasePlayer = useMutation(api.roster.releasePlayer);
  const clearMonth = useMutation(api.player.clearMonth);

  async function changeLink(change: () => Promise<unknown>, done: () => void) {
    if (linkChanging.current) return;
    linkChanging.current = true;
    try {
      await change();
      done();
    } catch (error) {
      show(errorMessage(error, "shareLink"));
    } finally {
      linkChanging.current = false;
    }
  }

  function undoRotate() {
    return changeLink(
      () => undoRotateShareToken({ groupId }),
      () => show("The old link works again."),
    );
  }

  function rotate() {
    return changeLink(
      () => rotateShareToken({ groupId }),
      () => show("Link rotated. Old links stopped working.", () => void undoRotate()),
    );
  }

  return {
    rotate,
    resetForMonth: (shareToken: string, month: IsoMonth) => ({
      month,
      async run(player: { _id: Id<"players">; name: string }) {
        await clearMonth({
          shareToken,
          playerId: player._id,
          month,
          action: { resetShared: false },
        });
        show(`Reset ${monthLabel(month)} for ${player.name}.`);
      },
    }),
    addPlayer: (name: string) => addPlayer({ groupId, name }),
    renamePlayer: (playerId: Id<"players">, name: string) => renamePlayer({ playerId, name }),
    removePlayer: (playerId: Id<"players">) => removePlayer({ playerId }),
    releasePlayer: (playerId: Id<"players">, claimedAt: number | undefined) =>
      releasePlayer({ playerId, claimedAt }),
  };
}
