import { expect, test, type Page } from "@playwright/test";
import { api } from "../convex/_generated/api";
import { addMonths, monthOf, todayUtc, type IsoDate } from "../shared/dates";
import { openAsGm, signInAnonymousGm, signUpAccount, waitUntilPublished } from "./helpers";

const PUBLISH_WAIT_MS = 60_000;
const screenshotDir = process.env.E2E_SCREENSHOTS;

test.use({ viewport: { width: 390, height: 844 } });

const month = addMonths(monthOf(todayUtc(Date.now())), 1);
const night: IsoDate = `${month}-15`;

async function seedGroup(name: string) {
  const gm = await signInAnonymousGm();
  await gm.client.mutation(api.groups.rename, { groupId: gm.groupId, name });
  return { gm, link: `/s/${gm.shareToken}?month=${month}` };
}

function dayLabel(date: IsoDate) {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

function tileOn(page: Page, date: IsoDate) {
  return page.getByRole("button", { name: new RegExp(`^${dayLabel(date)}:`) });
}

async function shot(page: Page, name: string) {
  if (!screenshotDir) return;
  await page.screenshot({
    path: `${screenshotDir}/${name}--390--light.png`,
    fullPage: true,
    animations: "disabled",
  });
}

test("a Session one Group publishes keeps the player busy that night in their other Group", async ({
  page,
}) => {
  test.setTimeout(180_000);
  const [dragons, poker] = [await seedGroup("Dragon Table"), await seedGroup("Poker Night")];
  const account = await signUpAccount();
  const [inDragons, inPoker] = await Promise.all(
    [dragons, poker].map(async ({ gm }) => ({
      shareToken: gm.shareToken,
      playerId: await account.client.mutation(api.player.join, {
        shareToken: gm.shareToken,
        name: "Ada",
      }),
    })),
  );
  await account.client.mutation(api.player.answer, { ...inDragons!, date: night, answer: "free" });
  await page.addInitScript(
    (groupIds) => {
      for (const groupId of groupIds)
        localStorage.setItem(`next-session.playerHint.${groupId}`, "1");
      localStorage.setItem("next-session.othersIntroSeen", "1");
    },
    [dragons.gm.groupId, poker.gm.groupId],
  );

  const sessionId = await dragons.gm.client.mutation(api.sessions.schedule, {
    groupId: dragons.gm.groupId,
    date: night,
  });
  await waitUntilPublished(dragons.gm.client, dragons.gm.groupId, night);

  await test.step("the other Group shows the night busy, names why, and keeps it", async () => {
    await openAsGm(page, account, poker.link);
    const blocked = tileOn(page, night);
    await expect(blocked).toHaveAccessibleName(
      `${dayLabel(night)}: Busy · playing in Dragon Table`,
    );
    await expect(page.getByText("Busy · playing in Dragon Table")).toBeVisible();
    await expect(blocked).toBeDisabled();
    await shot(page, "blocked-night-in-other-group");
  });

  await test.step("the other Group's GM sees only busy", async () => {
    const view = await poker.gm.client.query(api.schedule.month, {
      groupId: poker.gm.groupId,
      month,
    });
    expect(view?.answers.filter((row) => row.playerId === inPoker!.playerId)).toEqual([
      { playerId: inPoker!.playerId, date: night, answer: "busy" },
    ]);
  });

  await test.step("the Group that plays keeps the player's own Answer", async () => {
    await page.goto(dragons.link);
    await expect(tileOn(page, night)).toHaveAccessibleName(`${dayLabel(night)}: Free, Session`);
    await shot(page, "playing-night-in-its-group");
  });

  await test.step("a published cancel opens the night again", async () => {
    await dragons.gm.client.mutation(api.sessions.cancel, { sessionId });
    await page.goto(poker.link);
    await expect(tileOn(page, night)).toHaveAccessibleName(`${dayLabel(night)}: Free`, {
      timeout: PUBLISH_WAIT_MS,
    });
    await expect(page.getByText("Busy · playing in Dragon Table")).toBeHidden();
    await shot(page, "night-open-again-after-cancel");
  });
});
