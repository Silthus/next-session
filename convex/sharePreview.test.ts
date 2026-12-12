import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import {
  CANCELLED,
  seedSession,
  newBackend,
  signedInGmWithGroup,
  signInAccount,
} from "./model/test.setup";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 11, 30, 12));
});

afterEach(() => {
  vi.useRealTimers();
});

async function sharedGroup() {
  const t = newBackend({ transactionLimits: true });
  const { as, groupId } = await signedInGmWithGroup(t);
  await as.mutation(api.groups.rename, { groupId, name: "Thursday Crew" });
  const { shareToken } = (await as.query(api.groups.get, { groupId }))!;
  const preview = (search = "") => t.fetch(`/preview/${shareToken}${search}`);
  return { t, as, groupId, shareToken, preview };
}

it("counts only players who finished the linked month, including claimed players", async () => {
  const { t, shareToken, preview } = await sharedGroup();
  const { as } = await signInAccount(t);
  const ada = await as.mutation(api.player.join, { shareToken, name: "Ada" });
  const ben = await t.mutation(api.player.join, { shareToken, name: "Ben" });
  await as.mutation(api.player.fillRest, { shareToken, playerId: ada, month: "2027-01" });
  await t.mutation(api.player.answer, {
    shareToken,
    playerId: ben,
    date: "2027-01-01",
    answer: "free",
  });

  const response = await preview("?month=2027-01");
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    name: "Thursday Crew",
    description: "1/2 players",
  });
});

it("fits the completion count and next date in one short description", async () => {
  const { t, groupId, shareToken, preview } = await sharedGroup();
  for (const name of ["Ada", "Ben", "Cy"]) {
    const playerId = await t.mutation(api.player.join, { shareToken, name });
    await t.mutation(api.player.fillRest, { shareToken, playerId, month: "2027-01" });
  }
  await t.mutation(api.player.join, { shareToken, name: "Dee" });
  await seedSession(t, groupId, "2027-01-08", { published: { state: "scheduled", revision: 1 } });
  expect(await (await preview("?month=2027-01")).json()).toMatchObject({
    description: "3/4 players · Next Jan 8",
  });
});

it("shows only the next published session, even outside the selected month", async () => {
  const { t, groupId, preview } = await sharedGroup();
  const published = { state: "scheduled", revision: 1 } as const;
  await seedSession(t, groupId, "2026-12-29", { published });
  await seedSession(t, groupId, "2026-12-30", CANCELLED);
  await seedSession(t, groupId, "2026-12-31");
  await seedSession(t, groupId, "2027-01-01", { state: "cancelled", published });
  await seedSession(t, groupId, "2027-01-15", { published });
  await seedSession(t, groupId, "2027-01-08", { published });

  expect(await (await preview()).json()).toEqual({
    name: "Thursday Crew",
    description: "No players yet · Next Jan 8",
  });
});

it("counts remaining dates for the current month and skips completion for past months", async () => {
  const { t, shareToken, preview } = await sharedGroup();
  const playerId = await t.mutation(api.player.join, { shareToken, name: "Ben" });
  await t.mutation(api.player.fillRest, { shareToken, playerId, month: "2026-12" });
  for (const search of ["", "?month=bad", "?month=2027-03"]) {
    expect(await (await preview(search)).json()).toMatchObject({
      description: "1/1 player",
    });
  }
  expect(await (await preview("?month=2026-11")).json()).toMatchObject({
    description: "1 player",
  });
});

it("stops showing the group as soon as the link rotates", async () => {
  const { as, groupId, preview } = await sharedGroup();
  expect((await preview()).status).toBe(200);
  await as.mutation(api.groups.rotateShareToken, { groupId });
  const response = await preview();
  expect(response.status).toBe(404);
  expect(await response.text()).toBe("");
});
