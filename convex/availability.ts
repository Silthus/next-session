import { fillRestDates, type Answer } from "../shared/answers";
import { addMonths, monthDays, monthOf, type IsoDate, type IsoMonth } from "../shared/dates";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";

export type Answers = Record<IsoDate, Answer>;

export type GroupAnswer = { playerId: Id<"players">; date: IsoDate; answer: Answer };

export async function answersOf(
  ctx: QueryCtx,
  player: Doc<"players">,
  month: IsoMonth,
): Promise<Answers> {
  const rows = await ctx.db
    .query("answers")
    .withIndex("by_playerId_and_date", (q) =>
      q
        .eq("playerId", player._id)
        .gte("date", firstDayOf(month))
        .lt("date", firstDayOf(addMonths(month, 1))),
    )
    .collect();
  return Object.fromEntries(rows.map(({ date, answer }) => [date, answer]));
}

export async function groupAnswersIn(
  ctx: QueryCtx,
  groupId: Id<"groups">,
  month: IsoMonth,
): Promise<GroupAnswer[]> {
  const rows = await ctx.db
    .query("answers")
    .withIndex("by_groupId_and_date", (q) =>
      q
        .eq("groupId", groupId)
        .gte("date", firstDayOf(month))
        .lt("date", firstDayOf(addMonths(month, 1))),
    )
    .collect();
  return rows.map(({ playerId, date, answer }) => ({ playerId, date, answer }));
}

export async function openDateCount(
  ctx: QueryCtx,
  player: Doc<"players">,
  from: IsoDate,
  to: IsoDate,
): Promise<number> {
  const days = daysBetween(from, to);
  const answered = await ctx.db
    .query("answers")
    .withIndex("by_playerId_and_date", (q) =>
      q.eq("playerId", player._id).gte("date", from).lte("date", to),
    )
    .take(days);
  return days - answered.length;
}

export async function setAnswer(
  ctx: MutationCtx,
  player: Doc<"players">,
  date: IsoDate,
  answer: Answer | null,
): Promise<void> {
  const existing = await ctx.db
    .query("answers")
    .withIndex("by_playerId_and_date", (q) => q.eq("playerId", player._id).eq("date", date))
    .unique();
  if (answer === null) {
    if (existing !== null) await ctx.db.delete("answers", existing._id);
  } else if (existing === null) {
    await ctx.db.insert("answers", { groupId: player.groupId, playerId: player._id, date, answer });
  } else {
    await ctx.db.patch("answers", existing._id, { answer });
  }
}

export async function fillRest(
  ctx: MutationCtx,
  player: Doc<"players">,
  month: IsoMonth,
  today: IsoDate,
): Promise<void> {
  const answered = new Set(Object.keys(await answersOf(ctx, player, month)));
  for (const date of fillRestDates(month, today, answered)) {
    await ctx.db.insert("answers", {
      groupId: player.groupId,
      playerId: player._id,
      date,
      answer: "busy",
    });
  }
}

export async function deleteAnswersOf(ctx: MutationCtx, playerId: Id<"players">): Promise<void> {
  const rows = await ctx.db
    .query("answers")
    .withIndex("by_playerId_and_date", (q) => q.eq("playerId", playerId))
    .collect();
  for (const row of rows) await ctx.db.delete("answers", row._id);
}

export async function deleteAnswerBatchIn(
  ctx: MutationCtx,
  groupId: Id<"groups">,
  batchSize: number,
): Promise<boolean> {
  const rows = await ctx.db
    .query("answers")
    .withIndex("by_groupId_and_date", (q) => q.eq("groupId", groupId))
    .take(batchSize);
  for (const row of rows) await ctx.db.delete("answers", row._id);
  return rows.length > 0;
}

function daysBetween(first: IsoDate, last: IsoDate) {
  let days = 0;
  for (let month = monthOf(first); month <= monthOf(last); month = addMonths(month, 1)) {
    days += monthDays(month).filter((date) => first <= date && date <= last).length;
  }
  return days;
}

function firstDayOf(month: IsoMonth) {
  return `${month}-01`;
}
