import { fillRestDates, type Answer } from "../shared/answers";
import { addMonths, monthDays, monthOf, type IsoDate, type IsoMonth } from "../shared/dates";
import { MAX_CLAIMED_PLAYERS_PER_ACCOUNT, MAX_PLAYERS_PER_GROUP } from "../shared/limits";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";

export type Answers = Record<IsoDate, Answer>;

export type GroupAnswer = { playerId: Id<"players">; date: IsoDate; answer: Answer };

type Span = { first: IsoDate; last: IsoDate };

const EVERY_DATE: Span = { first: "0000-01-01", last: "9999-12-31" };
const CAUTION: Record<Answer, number> = { free: 0, maybe: 1, busy: 2 };

export async function answersOf(
  ctx: QueryCtx,
  player: Doc<"players">,
  month: IsoMonth,
): Promise<Answers> {
  return await answersIn(ctx, player, monthSpan(month));
}

export async function groupAnswersIn(
  ctx: QueryCtx,
  groupId: Id<"groups">,
  month: IsoMonth,
): Promise<GroupAnswer[]> {
  const span = monthSpan(month);
  const [rows, roster] = await Promise.all([
    ctx.db
      .query("answers")
      .withIndex("by_groupId_and_date", (q) =>
        q.eq("groupId", groupId).gte("date", span.first).lte("date", span.last),
      )
      .collect(),
    ctx.db
      .query("players")
      .withIndex("by_groupId_and_nameKey", (q) => q.eq("groupId", groupId))
      .take(MAX_PLAYERS_PER_GROUP),
  ]);
  const byPlayer = new Map<Id<"players">, Answers>();
  for (const { playerId, date, answer } of rows) {
    byPlayer.set(playerId, { ...byPlayer.get(playerId), [date]: answer });
  }
  const claimed = await Promise.all(
    roster.flatMap(({ _id, userId }) =>
      userId === undefined
        ? []
        : [accountRows(ctx, userId, span).then((shared) => ({ _id, shared }))],
    ),
  );
  for (const { _id, shared } of claimed) {
    byPlayer.set(_id, mostCautious(answersFrom(shared), byPlayer.get(_id) ?? {}));
  }
  return [...byPlayer]
    .flatMap(([playerId, answers]) =>
      Object.entries(answers).map(([date, answer]) => ({ playerId, date, answer })),
    )
    .sort((first, second) => first.date.localeCompare(second.date));
}

export async function openDateCount(
  ctx: QueryCtx,
  player: Doc<"players">,
  from: IsoDate,
  to: IsoDate,
): Promise<number> {
  const answered = await answersIn(ctx, player, { first: from, last: to });
  return daysBetween(from, to) - Object.keys(answered).length;
}

export async function setAnswer(
  ctx: MutationCtx,
  player: Doc<"players">,
  date: IsoDate,
  answer: Answer | null,
): Promise<void> {
  if (player.userId === undefined) return await putPlayerAnswer(ctx, player, date, answer);
  await putAccountAnswer(ctx, player.userId, date, answer);
  for (const claimed of await claimedPlayersOf(ctx, player.userId)) {
    const [legacy] = await playerRows(ctx, claimed._id, { first: date, last: date });
    if (legacy !== undefined) await ctx.db.delete("answers", legacy._id);
  }
}

export async function fillRest(
  ctx: MutationCtx,
  player: Doc<"players">,
  month: IsoMonth,
  today: IsoDate,
): Promise<void> {
  const span = monthSpan(month);
  const { userId } = player;
  const answered =
    userId === undefined
      ? await answersIn(ctx, player, span)
      : await answersAnywhere(ctx, userId, span);
  for (const date of fillRestDates(month, today, new Set(Object.keys(answered)))) {
    if (userId === undefined) {
      await ctx.db.insert("answers", {
        groupId: player.groupId,
        playerId: player._id,
        date,
        answer: "busy",
      });
    } else {
      await ctx.db.insert("accountAnswers", { userId, date, answer: "busy" });
    }
  }
}

export async function adoptOnClaim(
  ctx: MutationCtx,
  userId: Id<"users">,
  player: Doc<"players">,
): Promise<void> {
  for (const row of await playerRows(ctx, player._id, EVERY_DATE)) {
    if ((await accountRow(ctx, userId, row.date)) === null) {
      await ctx.db.insert("accountAnswers", { userId, date: row.date, answer: row.answer });
    }
    await ctx.db.delete("answers", row._id);
  }
}

export async function leaveOnRelease(
  ctx: MutationCtx,
  userId: Id<"users">,
  player: Doc<"players">,
): Promise<void> {
  const legacy = new Map(
    (await playerRows(ctx, player._id, EVERY_DATE)).map((row) => [row.date, row]),
  );
  const shared = answersFrom(await accountRows(ctx, userId, EVERY_DATE));
  const kept = mostCautious(shared, answersFrom([...legacy.values()]));
  for (const [date, answer] of Object.entries(kept)) {
    const row = legacy.get(date);
    if (row === undefined) {
      await ctx.db.insert("answers", {
        groupId: player.groupId,
        playerId: player._id,
        date,
        answer,
      });
    } else if (row.answer !== answer) {
      await ctx.db.patch("answers", row._id, { answer });
    }
  }
}

export async function moveToAccount(
  ctx: MutationCtx,
  player: Doc<"players">,
  limit: number,
): Promise<number> {
  const { userId } = player;
  if (userId === undefined || limit === 0) return 0;
  const rows = await ctx.db
    .query("answers")
    .withIndex("by_playerId_and_date", (q) => q.eq("playerId", player._id))
    .take(limit);
  for (const row of rows) {
    const shared = await accountRow(ctx, userId, row.date);
    if (shared === null) {
      await ctx.db.insert("accountAnswers", { userId, date: row.date, answer: row.answer });
    } else if (CAUTION[row.answer] > CAUTION[shared.answer]) {
      await ctx.db.patch("accountAnswers", shared._id, { answer: row.answer });
    }
    await ctx.db.delete("answers", row._id);
  }
  return rows.length;
}

export async function deleteAnswersOf(ctx: MutationCtx, playerId: Id<"players">): Promise<void> {
  for (const row of await playerRows(ctx, playerId, EVERY_DATE)) {
    await ctx.db.delete("answers", row._id);
  }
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

async function answersIn(ctx: QueryCtx, player: Doc<"players">, span: Span) {
  const own = answersFrom(await playerRows(ctx, player._id, span));
  if (player.userId === undefined) return own;
  return mostCautious(answersFrom(await accountRows(ctx, player.userId, span)), own);
}

async function answersAnywhere(ctx: QueryCtx, userId: Id<"users">, span: Span) {
  const claimed = await claimedPlayersOf(ctx, userId);
  const legacy = await Promise.all(claimed.map(({ _id }) => playerRows(ctx, _id, span)));
  return legacy.reduce(
    (answers, rows) => mostCautious(answers, answersFrom(rows)),
    answersFrom(await accountRows(ctx, userId, span)),
  );
}

async function putPlayerAnswer(
  ctx: MutationCtx,
  player: Doc<"players">,
  date: IsoDate,
  answer: Answer | null,
) {
  const [existing] = await playerRows(ctx, player._id, { first: date, last: date });
  if (answer === null) {
    if (existing !== undefined) await ctx.db.delete("answers", existing._id);
  } else if (existing === undefined) {
    await ctx.db.insert("answers", { groupId: player.groupId, playerId: player._id, date, answer });
  } else {
    await ctx.db.patch("answers", existing._id, { answer });
  }
}

async function putAccountAnswer(
  ctx: MutationCtx,
  userId: Id<"users">,
  date: IsoDate,
  answer: Answer | null,
) {
  const existing = await accountRow(ctx, userId, date);
  if (answer === null) {
    if (existing !== null) await ctx.db.delete("accountAnswers", existing._id);
  } else if (existing === null) {
    await ctx.db.insert("accountAnswers", { userId, date, answer });
  } else {
    await ctx.db.patch("accountAnswers", existing._id, { answer });
  }
}

async function playerRows(ctx: QueryCtx, playerId: Id<"players">, span: Span) {
  return await ctx.db
    .query("answers")
    .withIndex("by_playerId_and_date", (q) =>
      q.eq("playerId", playerId).gte("date", span.first).lte("date", span.last),
    )
    .collect();
}

async function accountRows(ctx: QueryCtx, userId: Id<"users">, span: Span) {
  return await ctx.db
    .query("accountAnswers")
    .withIndex("by_userId_and_date", (q) =>
      q.eq("userId", userId).gte("date", span.first).lte("date", span.last),
    )
    .collect();
}

async function accountRow(ctx: QueryCtx, userId: Id<"users">, date: IsoDate) {
  return await ctx.db
    .query("accountAnswers")
    .withIndex("by_userId_and_date", (q) => q.eq("userId", userId).eq("date", date))
    .unique();
}

async function claimedPlayersOf(ctx: QueryCtx, userId: Id<"users">) {
  return await ctx.db
    .query("players")
    .withIndex("by_userId_and_groupId", (q) => q.eq("userId", userId))
    .take(MAX_CLAIMED_PLAYERS_PER_ACCOUNT);
}

function answersFrom(rows: { date: IsoDate; answer: Answer }[]): Answers {
  return Object.fromEntries(rows.map(({ date, answer }) => [date, answer]));
}

function mostCautious(first: Answers, second: Answers): Answers {
  const merged = { ...first };
  for (const [date, answer] of Object.entries(second)) {
    const kept = merged[date];
    if (kept === undefined || CAUTION[answer] > CAUTION[kept]) merged[date] = answer;
  }
  return merged;
}

function monthSpan(month: IsoMonth): Span {
  return { first: `${month}-01`, last: `${month}-31` };
}

function daysBetween(first: IsoDate, last: IsoDate) {
  let days = 0;
  for (let month = monthOf(first); month <= monthOf(last); month = addMonths(month, 1)) {
    days += monthDays(month).filter((date) => first <= date && date <= last).length;
  }
  return days;
}
