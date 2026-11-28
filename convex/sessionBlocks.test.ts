import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Answer } from "../shared/answers";
import { UNDO_WINDOW_MS } from "../shared/sessions";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  expectErrorCode,
  type GmClient,
  newBackend,
  seedSession,
  signedInGmWithGroup,
  signInAccount,
  type TestBackend,
} from "./model/test.setup";

const NOW = Date.UTC(2026, 9, 3, 23, 30);
const MONTH = "2026-10";
const NIGHT = "2026-10-17";
const OTHER_NIGHT = "2026-10-18";
const PAST_NIGHT = "2026-10-01";
const DAY = 86_400_000;

let t: TestBackend;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  t = newBackend();
});

afterEach(() => {
  vi.useRealTimers();
});

type Group = { gm: GmClient; gmId: Id<"users">; groupId: Id<"groups">; shareToken: string };
type Seat = { shareToken: string; playerId: Id<"players"> };

async function group(name: string): Promise<Group> {
  const gm = await signedInGmWithGroup(t);
  await gm.as.mutation(api.groups.rename, { groupId: gm.groupId, name });
  const view = await gm.as.query(api.groups.get, { groupId: gm.groupId });
  return { gm: gm.as, gmId: gm.userId, groupId: gm.groupId, shareToken: view?.shareToken ?? "" };
}

async function join(as: GmClient | TestBackend, { shareToken }: Group, name: string) {
  const playerId = await as.mutation(api.player.join, { shareToken, name });
  return { shareToken, playerId };
}

async function answer(as: GmClient | TestBackend, seat: Seat, date: string, value: Answer | null) {
  await as.mutation(api.player.answer, { ...seat, date, answer: value });
}

async function answersOf(as: GmClient | TestBackend, seat: Seat) {
  return await as.query(api.player.answers, { ...seat, month: MONTH });
}

async function playingNightsOf(as: GmClient | TestBackend, seat: Seat) {
  return await as.query(api.player.playingNights, { ...seat, month: MONTH });
}

async function gmSees({ gm, groupId }: Group, playerId: Id<"players">) {
  const view = await gm.query(api.schedule.month, { groupId, month: MONTH });
  return Object.fromEntries(
    (view?.answers ?? [])
      .filter((row) => row.playerId === playerId)
      .map((row) => [row.date, row.answer]),
  );
}

async function schedule({ gm, groupId }: Group, date = NIGHT) {
  return await gm.mutation(api.sessions.schedule, { groupId, date });
}

async function cancel({ gm }: Group, sessionId: Id<"sessions">) {
  await gm.mutation(api.sessions.cancel, { sessionId });
}

async function settle() {
  await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS + 1);
  await t.finishInProgressScheduledFunctions();
}

async function playerInTwoGroups(answerInX: Answer | null = "free") {
  const [x, y] = [await group("Dragons"), await group("Poker")];
  const account = await signInAccount(t);
  const inX = await join(account.as, x, "Ada");
  const inY = await join(account.as, y, "Ada");
  if (answerInX !== null) await answer(account.as, inX, NIGHT, answerInX);
  return { x, y, account: account.as, userId: account.userId, inX, inY };
}

describe("a published Session blocks the night in the player's other Groups", () => {
  it.each(["free", "maybe"] as const)(
    "reads busy in every other Group for a player who answered %s",
    async (answered) => {
      const { x, y, account, inX, inY } = await playerInTwoGroups(answered);

      await schedule(x);
      await settle();

      expect(await answersOf(account, inY)).toEqual({ [NIGHT]: "busy" });
      expect(await gmSees(y, inY.playerId)).toEqual({ [NIGHT]: "busy" });
      expect(await answersOf(account, inX)).toEqual({ [NIGHT]: answered });
      expect(await gmSees(x, inX.playerId)).toEqual({ [NIGHT]: answered });
    },
  );

  it("leaves a night the player did not answer in the Group unanswered elsewhere", async () => {
    const { x, account, inY } = await playerInTwoGroups(null);

    await schedule(x);
    await settle();

    expect(await answersOf(account, inY)).toEqual({});
  });

  it("blocks nothing while the Session is inside its Undo window", async () => {
    const { x, account, inY } = await playerInTwoGroups();

    await schedule(x);

    expect(await answersOf(account, inY)).toEqual({ [NIGHT]: "free" });
  });

  it("never blocks a Session undone inside its Undo window", async () => {
    const { x, account, inY } = await playerInTwoGroups();

    await cancel(x, await schedule(x));
    await settle();

    expect(await answersOf(account, inY)).toEqual({ [NIGHT]: "free" });
  });

  it("blocks the night for the GM's Account in the Groups where it plays", async () => {
    const [x, y] = [await group("Dragons"), await group("Poker")];
    const gmInY = await join(x.gm, y, "Gwen");

    await schedule(x);
    await settle();

    expect(await answersOf(x.gm, gmInY)).toEqual({ [NIGHT]: "busy" });
  });

  it("lifts the block on a published cancel and blocks again on Schedule again", async () => {
    const { x, account, inY } = await playerInTwoGroups();
    const sessionId = await schedule(x);
    await settle();

    await cancel(x, sessionId);
    await settle();
    expect(await answersOf(account, inY)).toEqual({ [NIGHT]: "free" });

    await schedule(x);
    await settle();
    expect(await answersOf(account, inY)).toEqual({ [NIGHT]: "busy" });
  });

  it("lifts the block when the Group is deleted", async () => {
    const { x, account, inY } = await playerInTwoGroups();
    await schedule(x);
    await settle();

    await x.gm.mutation(api.groups.remove, { groupId: x.groupId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await answersOf(account, inY)).toEqual({ [NIGHT]: "free" });
    expect(await playingNightsOf(account, inY)).toEqual({});
  });

  it("keeps the first Group that plays a night when another Group schedules it too", async () => {
    const { x, y, account, inX, inY } = await playerInTwoGroups();
    await schedule(x);
    await settle();

    await schedule(y);
    await settle();
    await y.gm.mutation(api.groups.rename, { groupId: y.groupId, name: "Poker Club" });
    await settle();

    expect(await answersOf(account, inX)).toEqual({ [NIGHT]: "free" });
    expect(await playingNightsOf(account, inX)).toEqual({});
    expect(await answersOf(account, inY)).toEqual({ [NIGHT]: "busy" });
  });

  it("blocks the night for a player who joins after the Session published", async () => {
    const [x, y] = [await group("Dragons"), await group("Poker")];
    const account = await signInAccount(t);
    const inY = await join(account.as, y, "Ada");
    await answer(account.as, inY, NIGHT, "free");
    await schedule(x);
    await settle();

    await join(account.as, x, "Ada");

    expect(await answersOf(account.as, inY)).toEqual({ [NIGHT]: "busy" });
  });

  it("blocks the night again when Undo keeps the Group the player removed", async () => {
    const { x, account, inX, inY } = await playerInTwoGroups();
    await schedule(x);
    await settle();

    await account.mutation(api.player.removeFromMyGroups, { groupId: x.groupId });
    await account.mutation(api.player.claim, inX);

    expect(await playingNightsOf(account, inY)).toEqual({ [NIGHT]: "Dragons" });
  });

  it("keeps the night blocked when the player moves the claim to another name in the Group", async () => {
    const { x, account, inY } = await playerInTwoGroups();
    const other = await join(t, x, "Ada B");
    await schedule(x);
    await settle();

    await account.mutation(api.player.claim, other);

    expect(await playingNightsOf(account, inY)).toEqual({ [NIGHT]: "Dragons" });
  });

  it("keeps the night blocked when the player clears the Answer and moves the claim", async () => {
    const { x, account, inX, inY } = await playerInTwoGroups();
    const other = await join(t, x, "Ada B");
    await schedule(x);
    await settle();
    await answer(account, inX, NIGHT, null);

    await account.mutation(api.player.claim, other);

    expect(await playingNightsOf(account, inY)).toEqual({ [NIGHT]: "Dragons" });
  });

  it("keeps the night blocked when the player moves the claim with a busy Answer", async () => {
    const { x, account, inY } = await playerInTwoGroups();
    const other = await join(t, x, "Ada B");
    await schedule(x);
    await settle();

    await answer(account, other, NIGHT, "busy");

    expect(await playingNightsOf(account, inY)).toEqual({ [NIGHT]: "Dragons" });
  });

  it("adds no block when the player answers free after the publish and moves the claim", async () => {
    const { x, account, inX, inY } = await playerInTwoGroups(null);
    const other = await join(t, x, "Ada B");
    await schedule(x);
    await settle();
    await answer(account, inX, NIGHT, "free");

    await account.mutation(api.player.claim, other);

    expect(await playingNightsOf(account, inY)).toEqual({});
  });

  it("lets a deleted Group's leftover nights block nothing while its cleanup waits", async () => {
    const { x, account, userId, inY } = await playerInTwoGroups();
    await t.run(async (ctx) => {
      const gone = await ctx.db.insert("groups", {
        ownerId: userId,
        name: "Gone",
        shareToken: "gone",
      });
      const sessionId = await ctx.db.insert("sessions", { groupId: gone, date: NIGHT });
      await ctx.db.insert("playingNights", { userId, date: NIGHT, groupId: gone, sessionId });
      await ctx.db.delete("groups", gone);
    });

    await schedule(x);
    await settle();

    expect(await playingNightsOf(account, inY)).toEqual({ [NIGHT]: "Dragons" });
  });

  it("keeps the GM's block when the GM keeps a name with a busy Answer", async () => {
    const [x, y] = [await group("Dragons"), await group("Poker")];
    const gmInY = await join(x.gm, y, "Gwen");
    const seat = await join(t, x, "Gwen");
    await schedule(x);
    await settle();

    await answer(x.gm, seat, NIGHT, "busy");

    expect(await playingNightsOf(x.gm, gmInY)).toEqual({ [NIGHT]: "Dragons" });
  });

  it("blocks the night when the Answer that keeps a name says free", async () => {
    const [x, y] = [await group("Dragons"), await group("Poker")];
    const account = await signInAccount(t);
    const inY = await join(account.as, y, "Ada");
    const seat = await join(t, x, "Ada");
    await schedule(x);
    await settle();

    await answer(account.as, seat, NIGHT, "free");

    expect(await playingNightsOf(account.as, inY)).toEqual({ [NIGHT]: "Dragons" });
  });

  it("leaves the night open when the Answer that keeps a name says busy", async () => {
    const [x, y] = [await group("Dragons"), await group("Poker")];
    const account = await signInAccount(t);
    const inY = await join(account.as, y, "Ada");
    await answer(account.as, inY, NIGHT, "maybe");
    const seat = await join(t, x, "Ada");
    await schedule(x);
    await settle();

    await answer(account.as, seat, NIGHT, "busy");

    expect(await playingNightsOf(account.as, inY)).toEqual({});
  });

  it.each([
    [
      "Not you?",
      async (account: GmClient, x: Group) =>
        await account.mutation(api.player.release, { groupId: x.groupId }),
    ],
    [
      "the GM's removal",
      async (_account: GmClient, x: Group, playerId: Id<"players">) =>
        await x.gm.mutation(api.roster.removePlayer, { playerId }),
    ],
  ] as const)("lifts the block when the player leaves the Group through %s", async (_, leave) => {
    const { x, account, inX, inY } = await playerInTwoGroups();
    await schedule(x);
    await settle();

    await leave(account, x, inX.playerId);

    expect(await answersOf(account, inY)).toEqual({ [NIGHT]: "free" });
    expect(await playingNightsOf(account, inY)).toEqual({});
  });
});

describe("Sessions published before playing nights existed", () => {
  it("block their night once the backfill runs, and past or Cancelled ones block nothing", async () => {
    const { x, account, userId, inX, inY } = await playerInTwoGroups();
    await answer(account, inX, OTHER_NIGHT, "free");
    await t.run(
      async (ctx) =>
        await ctx.db.insert("accountAnswers", { userId, date: PAST_NIGHT, answer: "free" }),
    );
    await seedSession(t, x.groupId, NIGHT, { published: { state: "scheduled", revision: 1 } });
    await seedSession(t, x.groupId, OTHER_NIGHT, {
      state: "cancelled",
      published: { state: "cancelled", revision: 2 },
    });
    await seedSession(t, x.groupId, PAST_NIGHT, {
      published: { state: "scheduled", revision: 1 },
    });

    await t.mutation(internal.backfill.blockPublishedSessions, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await answersOf(account, inY)).toEqual({
      [PAST_NIGHT]: "free",
      [NIGHT]: "busy",
      [OTHER_NIGHT]: "free",
    });
    expect(await playingNightsOf(account, inY)).toEqual({ [NIGHT]: "Dragons" });
  });
});

describe("the playing nights backfill", () => {
  it("blocks the rest of a Session whose late joiner blocked the night first", async () => {
    const { x, account, inY } = await playerInTwoGroups();
    await seedSession(t, x.groupId, NIGHT, { published: { state: "scheduled", revision: 1 } });
    const late = await signInAccount(t);
    await answer(late.as, await join(late.as, await group("Chess"), "Bo"), NIGHT, "free");
    await join(late.as, x, "Bo");

    await t.mutation(internal.backfill.blockPublishedSessions, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await playingNightsOf(account, inY)).toEqual({ [NIGHT]: "Dragons" });
  });

  it("leaves a Session that published on this code as it published", async () => {
    const { x, account, inX, inY } = await playerInTwoGroups();
    await schedule(x);
    await settle();
    await answer(account, inX, NIGHT, "busy");
    await seedSession(t, x.groupId, OTHER_NIGHT, {
      published: { state: "scheduled", revision: 1 },
    });

    await t.mutation(internal.backfill.blockPublishedSessions, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await playingNightsOf(account, inY)).toEqual({ [NIGHT]: "Dragons" });
  });
});

describe("playing nights stay cheap to read", () => {
  it("reads the Account's playing nights once for all of My groups", async () => {
    t = newBackend({ transactionLimits: { documentsRead: 4_000 } });
    const { x, account, userId } = await playerInTwoGroups();
    const sessionId = await schedule(x);
    for (const name of ["C", "D", "E", "F", "G", "H"])
      await join(account, await group(name), "Ada");
    await t.run(async (ctx) => {
      for (let night = 0; night < 600; night++) {
        const date = new Date(NOW + (night % 80) * DAY).toISOString().slice(0, 10);
        await ctx.db.insert("playingNights", { userId, date, groupId: x.groupId, sessionId });
      }
    });

    const mine = await account.query(api.me.groups, { today: "2026-10-03" });

    expect(mine?.playing).toHaveLength(8);
  });

  it("reads only upcoming nights when the player leaves a Group", async () => {
    t = newBackend({ transactionLimits: { documentsRead: 1_000 } });
    const { x, account, userId, inY } = await playerInTwoGroups();
    const sessionId = await schedule(x);
    await settle();
    await t.run(async (ctx) => {
      for (let day = 1; day <= 1_200; day++) {
        const date = new Date(NOW - day * DAY).toISOString().slice(0, 10);
        await ctx.db.insert("playingNights", { userId, date, groupId: x.groupId, sessionId });
      }
    });

    await account.mutation(api.player.release, { groupId: x.groupId });

    expect((await answersOf(account, inY))?.[NIGHT]).toBe("free");
  });
});

describe("only the player sees why a night is blocked", () => {
  it("names the Group the player plays in on that night", async () => {
    const { x, account, inY } = await playerInTwoGroups();

    await schedule(x);
    await settle();

    expect(await playingNightsOf(account, inY)).toEqual({ [NIGHT]: "Dragons" });
  });

  it("names no Group for a night already past", async () => {
    const { x, account, userId, inY } = await playerInTwoGroups();
    const sessionId = await schedule(x);
    await t.run(
      async (ctx) =>
        await ctx.db.insert("playingNights", {
          userId,
          date: PAST_NIGHT,
          groupId: x.groupId,
          sessionId,
        }),
    );

    expect(await playingNightsOf(account, inY)).toEqual({});
  });

  it("shows the other Players of the Group only that the player is busy", async () => {
    const { x, y, inY } = await playerInTwoGroups();
    const visitor = await join(t, y, "Bo");

    await schedule(x);
    await settle();

    const overlay = await t.query(api.player.othersAnswers, { ...visitor, month: MONTH });
    expect(overlay?.days[NIGHT]).toBeUndefined();
    expect(await playingNightsOf(t, inY)).toBeNull();
    expect(await playingNightsOf(t, visitor)).toEqual({});
  });
});

describe("the player cannot overwrite a blocked night", () => {
  it("refuses an Answer on the blocked night in another Group", async () => {
    const { x, account, inX, inY } = await playerInTwoGroups();
    await schedule(x);
    await settle();

    await expectErrorCode(answer(account, inY, NIGHT, "free"), "PLAYING_ELSEWHERE");

    expect(await answersOf(account, inX)).toEqual({ [NIGHT]: "free" });
  });

  it("keeps the Answer in the Group that plays that night", async () => {
    const { x, account, inX } = await playerInTwoGroups();
    await schedule(x);
    await settle();

    await answer(account, inX, NIGHT, "maybe");

    expect(await answersOf(account, inX)).toEqual({ [NIGHT]: "maybe" });
  });

  it("leaves the blocked night out of Fill Rest in another Group", async () => {
    const [x, y] = [await group("Dragons"), await group("Poker")];
    const gmInY = await join(x.gm, y, "Gwen");
    const sessionId = await schedule(x);
    await settle();

    await x.gm.mutation(api.player.fillRest, { ...gmInY, month: MONTH });
    await cancel(x, sessionId);
    await settle();

    const answers = await answersOf(x.gm, gmInY);
    expect(answers?.[NIGHT]).toBeUndefined();
    expect(answers?.[OTHER_NIGHT]).toBe("busy");
  });
});
