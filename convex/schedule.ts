import { v } from "convex/values";
import { isValidMonth } from "../shared/dates";
import type { Doc, Id } from "./_generated/dataModel";
import { query, type QueryCtx } from "./_generated/server";
import { groupAnswersIn } from "./availability";
import { findOwnedGroup } from "./model/access";
import { datedSessionOf } from "./sessionLifecycle";
import { profileImageUrl } from "./model/profileImages";
import {
  groupTimeAndPlaceOf,
  groupTimeAndPlaceView,
  overriddenFields,
  sessionDetailField,
  sessionTimeAndPlace,
  sessionTimeAndPlaceFields,
} from "./model/timeAndPlace";
import { answerValue, datedSession } from "./schema";

const monthSchedule = v.object({
  players: v.array(
    v.object({
      _id: v.id("players"),
      name: v.string(),
      image: v.optional(v.string()),
      claimed: v.boolean(),
      claimedAt: v.optional(v.number()),
    }),
  ),
  answers: v.array(v.object({ playerId: v.id("players"), date: v.string(), answer: answerValue })),
  sessions: v.array(
    v.object({
      _id: v.id("sessions"),
      ...datedSession.fields,
      published: v.boolean(),
      ...sessionTimeAndPlaceFields,
      overrides: v.array(sessionDetailField),
    }),
  ),
  timeAndPlace: groupTimeAndPlaceView,
});

export const month = query({
  args: { groupId: v.string(), month: v.string() },
  returns: v.union(monthSchedule, v.null()),
  handler: async (ctx, { groupId, month }) => {
    const group = await findOwnedGroup(ctx, groupId);
    if (group === null || !isValidMonth(month)) return null;
    const roster = await playersOf(ctx, group._id);
    const [players, answers, sessions] = await Promise.all([
      rosterView(ctx, roster),
      groupAnswersIn(ctx, group._id, roster, month),
      sessionsOf(ctx, group),
    ]);
    return { players, answers, sessions, timeAndPlace: groupTimeAndPlaceOf(group) };
  },
});

async function playersOf(ctx: QueryCtx, groupId: Id<"groups">) {
  return await ctx.db
    .query("players")
    .withIndex("by_groupId_and_nameKey", (q) => q.eq("groupId", groupId))
    .collect();
}

async function rosterView(ctx: QueryCtx, players: Doc<"players">[]) {
  return await Promise.all(
    players.map(async ({ _id, name, userId, claimedAt }) => {
      const image = userId && (await profileImageUrl(ctx, await ctx.db.get("users", userId)));
      const claim = userId === undefined ? { claimed: false } : { claimed: true, claimedAt };
      return image ? { _id, name, image, ...claim } : { _id, name, ...claim };
    }),
  );
}

async function sessionsOf(ctx: QueryCtx, group: Doc<"groups">) {
  const sessions = await ctx.db
    .query("sessions")
    .withIndex("by_groupId_and_date", (q) => q.eq("groupId", group._id))
    .collect();
  return sessions.map((session) => ({
    _id: session._id,
    ...datedSessionOf(session),
    published: session.published !== undefined,
    ...sessionTimeAndPlace(group, session),
    overrides: overriddenFields(session),
  }));
}
