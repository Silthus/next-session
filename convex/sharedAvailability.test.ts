import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Answer } from "../shared/answers";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  type GmClient,
  newBackend,
  signedInGmWithGroup,
  signInAccount,
  type TestBackend,
} from "./model/test.setup";

const NOW = Date.UTC(2026, 9, 3, 23, 30);
const TODAY = "2026-10-03";
const MONTH = "2026-10";
const D1 = "2026-10-17";
const D2 = "2026-10-18";
const D3 = "2026-10-24";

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

async function group(): Promise<Group> {
  const gm = await signedInGmWithGroup(t);
  const shareToken = await t.run(
    async (ctx) => (await ctx.db.get("groups", gm.groupId))?.shareToken ?? "",
  );
  return { gm: gm.as, groupId: gm.groupId, shareToken };
}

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
});

describe("releasing a Claimed Player", () => {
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
    return { x, y, account: account.as, inX: await seat(x), inY: await seat(y) };
  }

  async function seedLegacyAnswers(
    { groupId }: Group,
    { playerId }: Seat,
    answers: Record<string, Answer>,
  ) {
    await t.run(async (ctx) => {
      for (const [date, answer] of Object.entries(answers)) {
        await ctx.db.insert("answers", { groupId, playerId, date, answer });
      }
    });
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
    const { y, account, inX, inY } = await legacyAccount();
    await seedLegacyAnswers(y, inY, { [D1]: "free" });

    await account.mutation(api.player.fillRest, { ...inX, month: MONTH });
    await switchOver();

    expect((await answersOf(account, inX))?.[D1]).toBe("free");
    expect((await answersOf(account, inX))?.[D2]).toBe("busy");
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
    const days = 1_200;
    const history = Object.fromEntries(
      Array.from({ length: days }, (_, day) => [
        new Date(Date.UTC(2023, 3, 1) + day * 86_400_000).toISOString().slice(0, 10),
        "maybe" as const,
      ]),
    );
    await seedLegacyAnswers(x, inX, history);
    await seedLegacyAnswers(y, inY, { [D1]: "busy" });

    await switchOver();
    await switchOver();

    expect(await answersOf(account, inY, "2023-04")).toEqual(
      Object.fromEntries(Object.entries(history).filter(([date]) => date.startsWith("2023-04"))),
    );
    expect(Object.keys((await answersOf(account, inY, "2026-06")) ?? {})).toHaveLength(30);
    expect(await gmSees(x, inX.playerId, "2026-06")).toEqual(
      await answersOf(account, inX, "2026-06"),
    );
    expect((await answersOf(account, inX))?.[D1]).toBe("busy");
  });
});
