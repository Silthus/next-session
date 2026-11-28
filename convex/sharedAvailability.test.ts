import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Answer } from "../shared/answers";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { UNSAVED_GROUP_QUIET_DAYS } from "../shared/limits";
import {
  type GmClient,
  newBackend,
  signedInGmWithGroup,
  signInAccount,
  signInAnonymousGm,
  type TestBackend,
} from "./model/test.setup";

const NOW = Date.UTC(2026, 9, 3, 23, 30);
const TODAY = "2026-10-03";
const MONTH = "2026-10";
const D1 = "2026-10-17";
const D2 = "2026-10-18";
const D3 = "2026-10-24";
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

type Group = { gm: GmClient; groupId: Id<"groups">; shareToken: string };
type Seat = { shareToken: string; playerId: Id<"players"> };

async function group(signInGm = signInAccount): Promise<Group> {
  const gm = await signedInGmWithGroup(t, signInGm);
  const view = await gm.as.query(api.groups.get, { groupId: gm.groupId });
  return { gm: gm.as, groupId: gm.groupId, shareToken: view?.shareToken ?? "" };
}

const releases = {
  "Not you?": async (account: GmClient, y: Group) =>
    await account.mutation(api.player.release, { groupId: y.groupId }),
  "Remove from my groups": async (account: GmClient, y: Group) =>
    await account.mutation(api.player.removeFromMyGroups, { groupId: y.groupId }),
  "the GM's unlock": async (_account: GmClient, y: Group, playerId: Id<"players">) => {
    const view = await y.gm.query(api.schedule.month, { groupId: y.groupId, month: MONTH });
    const claimedAt = view?.players.find((player) => player._id === playerId)?.claimedAt;
    await y.gm.mutation(api.roster.releasePlayer, { playerId, claimedAt });
  },
};

async function join(as: GmClient | TestBackend, { shareToken }: Group, name: string) {
  const playerId = await as.mutation(api.player.join, { shareToken, name });
  return { shareToken, playerId };
}

async function answer(as: GmClient | TestBackend, seat: Seat, date: string, value: Answer | null) {
  await as.mutation(api.player.answer, { ...seat, date, answer: value });
}

async function answersOf(as: GmClient | TestBackend, seat: Seat, month = MONTH) {
  return await as.query(api.player.answers, { ...seat, month });
}

async function gmSees({ gm, groupId }: Group, playerId: Id<"players">, month = MONTH) {
  const view = await gm.query(api.schedule.month, { groupId, month });
  return Object.fromEntries(
    (view?.answers ?? [])
      .filter((row) => row.playerId === playerId)
      .map((row) => [row.date, row.answer]),
  );
}

async function accountInTwoGroups() {
  const [x, y] = [await group(), await group()];
  const account = await signInAccount(t);
  const inX = await join(account.as, x, "Ada");
  const inY = await join(account.as, y, "Ada");
  return { x, y, account: account.as, userId: account.userId, inX, inY };
}

function maybeEveryDay(days: number): Record<string, Answer> {
  return Object.fromEntries(
    Array.from({ length: days }, (_, day) => [
      new Date(Date.UTC(2023, 3, 1) + day * DAY).toISOString().slice(0, 10),
      "maybe" as const,
    ]),
  );
}

function inMonth(answers: Record<string, Answer>, month: string) {
  return Object.fromEntries(Object.entries(answers).filter(([date]) => date.startsWith(month)));
}

describe("one availability per Account", () => {
  it("shows an Answer given in one Group in every Group where the Account plays", async () => {
    const { y, account, inX, inY } = await accountInTwoGroups();

    await answer(account, inX, D1, "free");

    expect(await answersOf(account, inY)).toEqual({ [D1]: "free" });
    expect(await gmSees(y, inY.playerId)).toEqual({ [D1]: "free" });
  });

  it("changes and clears the Answer in every Group", async () => {
    const { x, account, inX, inY } = await accountInTwoGroups();
    await answer(account, inX, D1, "free");

    await answer(account, inY, D1, "maybe");
    expect(await answersOf(account, inX)).toEqual({ [D1]: "maybe" });
    expect(await gmSees(x, inX.playerId)).toEqual({ [D1]: "maybe" });

    await answer(account, inY, D1, null);
    expect(await answersOf(account, inX)).toEqual({});
    expect(await gmSees(x, inX.playerId)).toEqual({});
  });

  it("fills the rest in every Group and keeps dates answered in another Group", async () => {
    const { account, inX, inY } = await accountInTwoGroups();
    await answer(account, inX, D1, "free");

    await account.mutation(api.player.fillRest, { ...inY, month: MONTH });

    const answers = await answersOf(account, inX);
    expect(answers?.[D1]).toBe("free");
    expect(answers?.[D2]).toBe("busy");
    expect(await answersOf(account, inY)).toEqual(answers);
  });

  it("counts the Account in the other Players' overlay of every Group", async () => {
    const { y, account, inX } = await accountInTwoGroups();
    const visitor = await join(t, y, "Bo");

    await answer(account, inX, D1, "maybe");

    const overlay = await t.query(api.player.othersAnswers, { ...visitor, month: MONTH });
    expect(overlay?.days[D1]).toEqual({ free: 0, maybe: 1 });
  });

  it("counts the open dates on My groups from the shared Answers", async () => {
    const { account, inX } = await accountInTwoGroups();
    const before = await account.query(api.me.groups, { today: TODAY });

    await answer(account, inX, D1, "free");

    const after = await account.query(api.me.groups, { today: TODAY });
    expect(after?.playing.map((card) => card.openDates)).toEqual(
      before?.playing.map((card) => card.openDates - 1),
    );
  });

  it("keeps a Player without an Account answering for its own Group only", async () => {
    const { x, y } = await accountInTwoGroups();
    const inX = await join(t, x, "Bo");
    const inY = await join(t, y, "Bo");

    await answer(t, inX, D1, "free");

    expect(await answersOf(t, inX)).toEqual({ [D1]: "free" });
    expect(await answersOf(t, inY)).toEqual({});
  });
});

describe("claiming a Player with Answers", () => {
  it("keeps the Account's Answers and fills the rest from the Player's", async () => {
    const { account, inX } = await accountInTwoGroups();
    const z = await group();
    await answer(account, inX, D1, "busy");
    const picked = await join(t, z, "Ada Lovelace");
    await answer(t, picked, D1, "free");
    await answer(t, picked, D2, "maybe");

    await account.mutation(api.player.claim, picked);

    expect(await answersOf(account, picked)).toEqual({ [D1]: "busy", [D2]: "maybe" });
    expect(await answersOf(account, inX)).toEqual({ [D1]: "busy", [D2]: "maybe" });
    expect(await gmSees(z, picked.playerId)).toEqual({ [D1]: "busy", [D2]: "maybe" });
  });

  it("saves the Answer that keeps a picked Player for the Account", async () => {
    const { y, account, inX, inY } = await accountInTwoGroups();
    await answer(account, inX, D1, "free");
    const other = await join(t, y, "Bo");

    await answer(account, other, D1, "busy");

    expect(await answersOf(account, other)).toEqual({ [D1]: "busy" });
    expect(await answersOf(account, inX)).toEqual({ [D1]: "busy" });
    expect(await answersOf(t, inY)).toEqual({ [D1]: "free" });
  });

  it("claims a Player with a long history in one go", async () => {
    t = newBackend({ transactionLimits: { databaseQueries: 1_000 } });
    const { account, inX } = await accountInTwoGroups();
    const z = await group();
    const picked = await join(t, z, "Ada Lovelace");
    const history = maybeEveryDay(1_200);
    await t.run(async (ctx) => {
      for (const date of Object.keys(history)) {
        await ctx.db.insert("answers", {
          groupId: z.groupId,
          playerId: picked.playerId,
          date,
          answer: "maybe",
        });
      }
    });

    await account.mutation(api.player.claim, picked);

    expect(await answersOf(account, inX, "2023-04")).toEqual(inMonth(history, "2023-04"));
  });
});

describe("an Unsaved Group where the Account plays", () => {
  async function unsavedAndOther() {
    const [x, y] = [await group(signInAnonymousGm), await group()];
    const account = await signInAccount(t);
    await join(account.as, x, "Ada");
    const inY = await join(account.as, y, "Ada");
    return { x, account: account.as, inY };
  }

  async function sweptAfterQuietDays(days: number) {
    vi.advanceTimersByTime(days * DAY);
    await t.mutation(internal.cleanup.sweepExpiredGroups, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  }

  const changes = {
    answers: async (account: GmClient, inY: Seat) =>
      await answer(account, inY, new Date(Date.now()).toISOString().slice(0, 10), "free"),
    "fills the rest": async (account: GmClient, inY: Seat) =>
      await account.mutation(api.player.fillRest, {
        ...inY,
        month: new Date(Date.now() + 40 * DAY).toISOString().slice(0, 7),
      }),
    "claims a Player with Answers": async (account: GmClient) =>
      await account.mutation(api.player.claim, await pickedWith("maybe")),
    "keeps a Player by giving its Answer again": async (account: GmClient) => {
      const picked = await pickedWith("maybe");
      await answer(account, picked, today(), "maybe");
    },
  };

  const today = () => new Date(Date.now()).toISOString().slice(0, 10);

  async function pickedWith(given: Answer) {
    const picked = await join(t, await group(), "Grace");
    await answer(t, picked, today(), given);
    return picked;
  }

  for (const [name, change] of Object.entries(changes)) {
    it(`stays while the Account ${name} in its other Groups`, async () => {
      const { x, account, inY } = await unsavedAndOther();

      vi.advanceTimersByTime(20 * DAY);
      await change(account, inY);
      await sweptAfterQuietDays(UNSAVED_GROUP_QUIET_DAYS - 5);

      expect(await x.gm.query(api.groups.get, { groupId: x.groupId })).not.toBeNull();
    });
  }
});

describe("an Unsaved Group where the Account plays, without new Answers", () => {
  it("expires when Fill Rest in another Group finds nothing to fill", async () => {
    const [x, y] = [await group(signInAnonymousGm), await group()];
    const account = await signInAccount(t);
    await join(account.as, x, "Ada");
    const inY = await join(account.as, y, "Ada");
    vi.advanceTimersByTime(20 * DAY);
    await account.as.mutation(api.player.fillRest, { ...inY, month: "2026-12" });

    vi.advanceTimersByTime(20 * DAY);
    await account.as.mutation(api.player.fillRest, { ...inY, month: "2026-12" });
    vi.advanceTimersByTime((UNSAVED_GROUP_QUIET_DAYS - 15) * DAY);
    await t.mutation(internal.cleanup.sweepExpiredGroups, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await x.gm.query(api.groups.get, { groupId: x.groupId })).toBeNull();
  });
});

describe("an Unsaved Group where the Account plays, after a clear that changes nothing", () => {
  it("expires on schedule", async () => {
    const [x, y] = [await group(signInAnonymousGm), await group()];
    const account = await signInAccount(t);
    await join(account.as, x, "Ada");
    const inY = await join(account.as, y, "Ada");

    vi.advanceTimersByTime(20 * DAY);
    await answer(account.as, inY, "2026-11-30", null);
    vi.advanceTimersByTime((UNSAVED_GROUP_QUIET_DAYS - 15) * DAY);
    await t.mutation(internal.cleanup.sweepExpiredGroups, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await x.gm.query(api.groups.get, { groupId: x.groupId })).toBeNull();
  });
});

describe("releasing a Claimed Player", () => {
  for (const [name, release] of Object.entries(releases)) {
    it(`leaves the Account's Answers with the Group on ${name}, and stops sharing`, async () => {
      vi.setSystemTime(Date.UTC(2026, 8, 29, 12));
      t = newBackend();
      const { y, account, inX, inY } = await accountInTwoGroups();
      await answer(account, inX, D1, "free");
      await answer(account, inX, "2026-09-30", "maybe");
      vi.setSystemTime(NOW);

      await release(account, y, inY.playerId);
      await answer(account, inX, D1, "busy");

      expect(await answersOf(t, inY)).toEqual({ [D1]: "free" });
      expect(await answersOf(t, inY, "2026-09")).toEqual({ "2026-09-30": "maybe" });
      expect(await gmSees(y, inY.playerId)).toEqual({ [D1]: "free" });
      expect(await answersOf(account, inX)).toEqual({ [D1]: "busy" });
    });
  }
});

describe("deleting where the Account plays", () => {
  it("keeps the Account's Answers in its other Groups when the GM removes its Player", async () => {
    const { y, account, inX, inY } = await accountInTwoGroups();
    await answer(account, inY, D1, "free");

    await y.gm.mutation(api.roster.removePlayer, { playerId: inY.playerId });

    expect(await answersOf(account, inX)).toEqual({ [D1]: "free" });
  });

  it("keeps the Account's Answers in its other Groups when a Group is deleted", async () => {
    const { y, account, inX, inY } = await accountInTwoGroups();
    await answer(account, inY, D1, "free");

    await y.gm.mutation(api.groups.remove, { groupId: y.groupId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await answersOf(account, inX)).toEqual({ [D1]: "free" });
  });
});

describe("switching existing Accounts over", () => {
  async function legacyAccount() {
    const [x, y] = [await group(), await group()];
    const account = await signInAccount(t);
    const seat = async ({ shareToken, groupId }: Group) => ({
      shareToken,
      playerId: await t.run(
        async (ctx) =>
          await ctx.db.insert("players", {
            groupId,
            name: "Ada",
            nameKey: "ada",
            userId: account.userId,
            claimedAt: NOW,
          }),
      ),
    });
    return {
      x,
      y,
      account: account.as,
      userId: account.userId,
      seat,
      inX: await seat(x),
      inY: await seat(y),
    };
  }

  async function seedLegacyAnswers(
    { groupId }: Group,
    { playerId }: Seat,
    answers: Record<string, Answer>,
  ) {
    const rows = Object.entries(answers);
    for (let start = 0; start < rows.length; start += 40) {
      await t.run(async (ctx) => {
        for (const [date, answer] of rows.slice(start, start + 40)) {
          await ctx.db.insert("answers", { groupId, playerId, date, answer });
        }
      });
    }
  }

  async function switchOver() {
    await t.mutation(internal.backfill.moveClaimedAnswersToAccounts, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  }

  it("shares each Account's Answers, most cautious first where its Groups disagree", async () => {
    const { x, y, account, inX, inY } = await legacyAccount();
    await seedLegacyAnswers(x, inX, { [D1]: "free", [D2]: "maybe", [D3]: "free" });
    await seedLegacyAnswers(y, inY, { [D1]: "busy", [D2]: "free" });

    expect(await answersOf(account, inX)).toEqual({ [D1]: "free", [D2]: "maybe", [D3]: "free" });
    expect(await answersOf(account, inY)).toEqual({ [D1]: "busy", [D2]: "free" });

    await switchOver();

    const shared = { [D1]: "busy", [D2]: "maybe", [D3]: "free" };
    expect(await answersOf(account, inX)).toEqual(shared);
    expect(await answersOf(account, inY)).toEqual(shared);
    expect(await gmSees(x, inX.playerId)).toEqual(shared);
    expect(await gmSees(y, inY.playerId)).toEqual(shared);
  });

  it("keeps an Answer the Account gives before its switch-over", async () => {
    const { x, y, account, inX, inY } = await legacyAccount();
    await seedLegacyAnswers(x, inX, { [D1]: "maybe" });
    await seedLegacyAnswers(y, inY, { [D1]: "busy" });

    await answer(account, inX, D1, "free");

    expect(await answersOf(account, inY)).toEqual({ [D1]: "free" });
    await switchOver();
    expect(await answersOf(account, inX)).toEqual({ [D1]: "free" });
    expect(await answersOf(account, inY)).toEqual({ [D1]: "free" });
  });

  it("fills the rest before its switch-over around the dates answered in any Group", async () => {
    const { x, y, account, inX, inY } = await legacyAccount();
    await seedLegacyAnswers(y, inY, { [D1]: "free" });

    await account.mutation(api.player.fillRest, { ...inX, month: MONTH });

    expect((await answersOf(account, inX))?.[D1]).toBe("free");
    expect((await answersOf(account, inX))?.[D2]).toBe("busy");
    expect((await gmSees(x, inX.playerId))[D1]).toBe("free");
  });

  it("keeps the Account's own Answer when it claims a Player before its switch-over", async () => {
    const { account, inX, inY, x } = await legacyAccount();
    await seedLegacyAnswers(x, inX, { [D1]: "free" });
    const picked = await join(t, await group(), "Bea");
    await answer(t, picked, D1, "busy");
    await answer(t, picked, D2, "maybe");

    await account.mutation(api.player.claim, picked);
    await switchOver();

    const shared = { [D1]: "free", [D2]: "maybe" };
    expect(await answersOf(account, inY)).toEqual(shared);
    expect(await answersOf(account, picked)).toEqual(shared);
  });

  const leavings = {
    ...releases,
    "a claim that moves to another name": async (account: GmClient, y: Group) => {
      await join(account, y, "Ada L.");
    },
  };

  for (const [name, leave] of Object.entries(leavings)) {
    it(`shares an Answer only the left Group held after ${name} before its switch-over`, async () => {
      const { y, account, inX, inY } = await legacyAccount();
      await seedLegacyAnswers(y, inY, { [D1]: "free" });

      await leave(account, y, inY.playerId);
      await switchOver();

      expect(await answersOf(account, inX)).toEqual({ [D1]: "free" });
      expect(await answersOf(t, inY)).toEqual({ [D1]: "free" });
      expect(await gmSees(y, inY.playerId)).toEqual({ [D1]: "free" });
    });
  }

  it("leaves a released Group the same Answers before its switch-over as after it", async () => {
    const { x, y, account, inX, inY } = await legacyAccount();
    await seedLegacyAnswers(x, inX, { [D1]: "free" });
    await seedLegacyAnswers(y, inY, { [D1]: "busy" });

    await account.mutation(api.player.release, { groupId: x.groupId });
    await switchOver();

    expect(await answersOf(t, inX)).toEqual({ [D1]: "busy" });
    expect(await answersOf(account, inY)).toEqual({ [D1]: "busy" });
  });

  it("shares an Answer only a removed Player held before its switch-over", async () => {
    const { y, account, inX, inY } = await legacyAccount();
    await seedLegacyAnswers(y, inY, { [D1]: "free" });

    await y.gm.mutation(api.roster.removePlayer, { playerId: inY.playerId });
    await switchOver();

    expect(await answersOf(account, inX)).toEqual({ [D1]: "free" });
  });

  it("shares an Answer only a deleted Group held before its switch-over", async () => {
    const { y, account, inX, inY } = await legacyAccount();
    await seedLegacyAnswers(y, inY, { [D1]: "free" });

    await y.gm.mutation(api.groups.remove, { groupId: y.groupId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await switchOver();

    expect(await answersOf(account, inX)).toEqual({ [D1]: "free" });
  });

  it("leaves a Group what it showed when the Account releases it before its switch-over", async () => {
    const { y, account, inX, inY } = await legacyAccount();
    await seedLegacyAnswers(y, inY, { [D1]: "busy", [D2]: "free" });
    await answer(account, inX, D2, "maybe");
    const picked = await join(t, await group(), "Ada");
    await answer(t, picked, D1, "free");
    await account.mutation(api.player.claim, picked);
    const shown = await answersOf(account, inY);

    await account.mutation(api.player.release, { groupId: y.groupId });
    await switchOver();

    expect(shown).toEqual({ [D1]: "busy", [D2]: "maybe" });
    expect(await answersOf(t, inY)).toEqual(shown);
  });

  it("answers, fills and claims before its switch-over without moving its whole history", async () => {
    t = newBackend({ transactionLimits: { documentsWritten: 100 } });
    const { x, y, account, inX, inY } = await legacyAccount();
    await seedLegacyAnswers(x, inX, maybeEveryDay(150));
    await seedLegacyAnswers(y, inY, maybeEveryDay(150));
    const z = await group();
    const picked = await join(t, z, "Ada");
    await answer(t, picked, D3, "busy");
    await seedLegacyAnswers(z, picked, { "2023-04-02": "free" });

    await answer(account, inX, D1, "free");
    await account.mutation(api.player.fillRest, { ...inX, month: MONTH });
    await account.mutation(api.player.claim, picked);

    expect(await answersOf(account, inY)).toMatchObject({
      [D1]: "free",
      [D2]: "busy",
      [D3]: "busy",
    });
    expect((await answersOf(account, picked, "2023-04"))?.["2023-04-02"]).toBe("maybe");
  });

  it("claims a Player with Answers far apart while many Groups still hold their history", async () => {
    t = newBackend({ transactionLimits: true });
    const { account, seat } = await legacyAccount();
    const history = maybeEveryDay(400);
    for (let other = 0; other < 38; other++) {
      const where = await group();
      await seedLegacyAnswers(where, await seat(where), history);
    }
    const z = await group();
    const picked = await join(t, z, "Grace");
    const [first, last] = [Object.keys(history)[0]!, Object.keys(history).at(-1)!];
    await seedLegacyAnswers(z, picked, { [first]: "busy", [last]: "busy" });

    await account.mutation(api.player.claim, picked);

    expect((await answersOf(account, picked, last.slice(0, 7)))?.[last]).toBe("maybe");
  });

  it("moves Accounts with long migrated histories without scanning them per Player", async () => {
    t = newBackend({ transactionLimits: { documentsRead: 1_000 } });
    const { x, y, account, userId, seat, inX, inY } = await legacyAccount();
    const seats = [
      [x, inX],
      [y, inY],
      ...(await Promise.all(
        [1, 2, 3].map(async () => {
          const where = await group();
          return [where, await seat(where)] as const;
        }),
      )),
    ] as const;
    await t.run(async (ctx) => {
      for (const date of Object.keys(maybeEveryDay(300))) {
        await ctx.db.insert("accountAnswers", {
          userId,
          date: `2025${date.slice(4)}`,
          answer: "free",
        });
      }
    });
    for (const [where, inIt] of seats) {
      await seedLegacyAnswers(where, inIt, { "2025-01-01": "busy", "2025-12-31": "busy" });
    }

    await switchOver();

    expect((await answersOf(account, inY, "2025-01"))?.["2025-01-01"]).toBe("busy");
    expect((await answersOf(account, inX, "2025-12"))?.["2025-12-31"]).toBe("busy");
  });

  it("renews only the Unsaved Groups whose Answers an Answer changes", async () => {
    const { x, y, account, seat, inX, inY } = await legacyAccount();
    const [changed, same] = [await group(signInAnonymousGm), await group(signInAnonymousGm)];
    const [inChanged, inSame] = [await seat(changed), await seat(same)];
    const date = "2026-11-28";
    await seedLegacyAnswers(x, inX, { [date]: "busy" });
    await seedLegacyAnswers(y, inY, { [date]: "busy" });
    await seedLegacyAnswers(same, inSame, { [date]: "busy" });
    await seedLegacyAnswers(changed, inChanged, { [date]: "free" });

    vi.advanceTimersByTime(20 * DAY);
    await answer(account, inX, date, "busy");
    vi.advanceTimersByTime((UNSAVED_GROUP_QUIET_DAYS - 15) * DAY);
    await t.mutation(internal.cleanup.sweepExpiredGroups, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await changed.gm.query(api.groups.get, { groupId: changed.groupId })).not.toBeNull();
    expect(await same.gm.query(api.groups.get, { groupId: same.groupId })).toBeNull();
  });

  it("renews an Unsaved Group when a release shares Answers only the left Group held", async () => {
    const { y, account, seat, inY } = await legacyAccount();
    const unsaved = await group(signInAnonymousGm);
    await seat(unsaved);
    await seedLegacyAnswers(y, inY, { "2026-11-28": "busy" });

    vi.advanceTimersByTime(20 * DAY);
    await account.mutation(api.player.release, { groupId: y.groupId });
    vi.advanceTimersByTime((UNSAVED_GROUP_QUIET_DAYS - 15) * DAY);
    await t.mutation(internal.cleanup.sweepExpiredGroups, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await unsaved.gm.query(api.groups.get, { groupId: unsaved.groupId })).not.toBeNull();
  });

  it("expires an Unsaved Group when an Answer given again only moves older rows", async () => {
    const { x, y, account, seat, inX, inY } = await legacyAccount();
    const unsaved = await group(signInAnonymousGm);
    const inUnsaved = await seat(unsaved);
    const date = "2026-11-28";
    await seedLegacyAnswers(x, inX, { [date]: "free" });
    await seedLegacyAnswers(y, inY, { [date]: "free" });
    await seedLegacyAnswers(unsaved, inUnsaved, { [date]: "free" });

    vi.advanceTimersByTime(20 * DAY);
    await answer(account, inX, date, "free");
    vi.advanceTimersByTime((UNSAVED_GROUP_QUIET_DAYS - 15) * DAY);
    await t.mutation(internal.cleanup.sweepExpiredGroups, {});
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await unsaved.gm.query(api.groups.get, { groupId: unsaved.groupId })).toBeNull();
  });

  it("leaves the Answers of Players without an Account where they are", async () => {
    const { x } = await legacyAccount();
    const visitor = await join(t, x, "Bo");
    await answer(t, visitor, D1, "maybe");

    await switchOver();

    expect(await answersOf(t, visitor)).toEqual({ [D1]: "maybe" });
    expect(await gmSees(x, visitor.playerId)).toEqual({ [D1]: "maybe" });
  });

  it("finishes an Account with more Answers than one run moves, and changes nothing when run again", async () => {
    t = newBackend({ transactionLimits: { databaseQueries: 1_000 } });
    const { x, y, account, inX, inY } = await legacyAccount();
    const history = maybeEveryDay(1_200);
    await seedLegacyAnswers(x, inX, history);
    await seedLegacyAnswers(y, inY, { [D1]: "busy" });
    const views = async () => ({
      april: await answersOf(account, inY, "2023-04"),
      june: await answersOf(account, inY, "2026-06"),
      gmJune: await gmSees(x, inX.playerId, "2026-06"),
      october: await answersOf(account, inX),
    });

    await switchOver();
    const switched = await views();
    await switchOver();

    expect(switched.april).toEqual(inMonth(history, "2023-04"));
    expect(Object.keys(switched.june ?? {})).toHaveLength(30);
    expect(switched.gmJune).toEqual(switched.june);
    expect(switched.october?.[D1]).toBe("busy");
    expect(await views()).toEqual(switched);
  });
});
