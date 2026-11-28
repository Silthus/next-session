import type { GenericDatabaseWriter, GenericDataModel } from "convex/server";
import { v, type GenericId } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { todayUtc } from "../shared/dates";
import { internalMutation, type MutationCtx } from "./_generated/server";
import { hasPlayingNights, moveToAccount, sessionPublished } from "./availability";
import { widenedSnapshot } from "./sessionLifecycle";

export const BACKFILL_PAGE_SIZE = 100;
const RETIRED_MAIL_STATES = "sessionMailStates";
const ANSWERS_MOVED_PER_RUN = 400;
const SESSIONS_BLOCKED_PER_RUN = 10;

export const publishLegacySessions = internalMutation({
  args: { cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("sessions")
      .paginate({ cursor: cursor ?? null, numItems: BACKFILL_PAGE_SIZE });
    for (const session of page.filter(isLegacy)) {
      await ctx.db.patch("sessions", session._id, {
        published: { state: "scheduled", revision: 0 },
      });
    }
    if (isDone) await ctx.scheduler.runAfter(0, internal.backfill.emptyRetiredMailStates, {});
    else
      await ctx.scheduler.runAfter(0, internal.backfill.publishLegacySessions, {
        cursor: continueCursor,
      });
    return null;
  },
});

export const widenPublishedSnapshots = internalMutation({
  args: { cursor: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { cursor }) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("sessions")
      .paginate({ cursor: cursor ?? null, numItems: BACKFILL_PAGE_SIZE });
    for (const session of page) await widenPublishedSnapshot(ctx, session);
    if (!isDone)
      await ctx.scheduler.runAfter(0, internal.backfill.widenPublishedSnapshots, {
        cursor: continueCursor,
      });
    return null;
  },
});

export const moveClaimedAnswersToAccounts = internalMutation({
  args: { cursor: v.optional(v.string()), moved: v.optional(v.number()) },
  returns: v.null(),
  handler: async (ctx, { cursor, moved = 0 }) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("players")
      .paginate({ cursor: cursor ?? null, numItems: BACKFILL_PAGE_SIZE });
    let budget = ANSWERS_MOVED_PER_RUN;
    for (const player of page) budget -= await moveToAccount(ctx, player, budget);
    const total = moved + ANSWERS_MOVED_PER_RUN - budget;
    if (budget === 0) {
      console.log(`Answers switch-over: ${total} Answers moved, continuing on the same page`);
      await ctx.scheduler.runAfter(0, internal.backfill.moveClaimedAnswersToAccounts, {
        cursor,
        moved: total,
      });
    } else if (isDone) {
      console.log(`Answers switch-over: done, ${total} Answers moved onto their Accounts`);
    } else {
      await ctx.scheduler.runAfter(0, internal.backfill.moveClaimedAnswersToAccounts, {
        cursor: continueCursor,
        moved: total,
      });
    }
    return null;
  },
});

export const blockPublishedSessions = internalMutation({
  args: { cursor: v.optional(v.string()), from: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const from = args.from ?? todayUtc(Date.now());
    const { page, isDone, continueCursor } = await ctx.db
      .query("sessions")
      .withIndex("by_date", (q) => q.gte("date", from))
      .paginate({ cursor: args.cursor ?? null, numItems: SESSIONS_BLOCKED_PER_RUN });
    for (const session of page) {
      const group = await ctx.db.get("groups", session.groupId);
      if (group === null || (await hasPlayingNights(ctx, session))) continue;
      await sessionPublished(ctx, session, group);
    }
    if (isDone) console.log(`Playing nights backfill: done for Sessions from ${from}`);
    else
      await ctx.scheduler.runAfter(0, internal.backfill.blockPublishedSessions, {
        cursor: continueCursor,
        from,
      });
    return null;
  },
});

async function widenPublishedSnapshot(ctx: MutationCtx, session: Doc<"sessions">) {
  const { published } = session;
  if (published === undefined || !isNarrow(published)) return;
  const group = await ctx.db.get("groups", session.groupId);
  if (group === null) return;
  await ctx.db.patch("sessions", session._id, {
    published: widenedSnapshot(group, session, published),
  });
}

function isNarrow(published: NonNullable<Doc<"sessions">["published"]>) {
  return published.start === undefined || published.summary === undefined;
}

export const emptyRetiredMailStates = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const rows = await retiredTables(ctx).query(RETIRED_MAIL_STATES).take(BACKFILL_PAGE_SIZE);
    for (const row of rows) {
      await retiredTables(ctx).delete(
        RETIRED_MAIL_STATES,
        row._id as GenericId<"sessionMailStates">,
      );
    }
    if (rows.length === BACKFILL_PAGE_SIZE)
      await ctx.scheduler.runAfter(0, internal.backfill.emptyRetiredMailStates, {});
    return null;
  },
});

function isLegacy(session: Doc<"sessions">) {
  return session.published === undefined && session.changedAt === undefined;
}

function retiredTables(ctx: MutationCtx) {
  return ctx.db as unknown as GenericDatabaseWriter<GenericDataModel>;
}
