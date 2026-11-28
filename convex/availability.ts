import { fillRestDates, type Answer } from "../shared/answers";
import { addMonths, monthDays, monthOf, type IsoDate, type IsoMonth } from "../shared/dates";
import { MAX_CLAIMED_PLAYERS_PER_ACCOUNT } from "../shared/limits";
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
  roster: Pick<Doc<"players">, "_id" | "userId">[],
  month: IsoMonth,
): Promise<GroupAnswer[]> {
  const span = monthSpan(month);
  const rows = await ctx.db
    .query("answers")
    .withIndex("by_groupId_and_date", (q) =>
      q.eq("groupId", groupId).gte("date", span.first).lte("date", span.last),
    )
    .collect();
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
  await settleLeftovers(ctx, player.userId);
  await putAccountAnswer(ctx, player.userId, date, answer);
}

export async function fillRest(
  ctx: MutationCtx,
  player: Doc<"players">,
  month: IsoMonth,
  today: IsoDate,
): Promise<void> {
  const { userId } = player;
  if (userId !== undefined) await settleLeftovers(ctx, userId);
  const answered = await answersIn(ctx, player, monthSpan(month));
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
  await settleLeftovers(ctx, userId, player._id);
  await moveOntoAccount(ctx, userId, await playerRows(ctx, player._id, EVERY_DATE), keepShared);
}

export async function leaveOnRelease(
  ctx: MutationCtx,
  userId: Id<"users">,
  player: Doc<"players">,
): Promise<void> {
  await settleLeftovers(ctx, userId);
  for (const { date, answer } of await accountRows(ctx, userId, EVERY_DATE)) {
    await ctx.db.insert("answers", { groupId: player.groupId, playerId: player._id, date, answer });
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
  await moveOntoAccount(ctx, userId, rows, moreCautious);
  return rows.length;
}

export async function deleteAnswersOf(ctx: MutationCtx, player: Doc<"players">): Promise<void> {
  await removeRows(ctx, player, await playerRows(ctx, player._id, EVERY_DATE));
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
  for (const [playerId, ofPlayer] of rowsByPlayer(rows)) {
    const player = await ctx.db.get("players", playerId);
    if (player === null) for (const row of ofPlayer) await ctx.db.delete("answers", row._id);
    else await removeRows(ctx, player, ofPlayer);
  }
  return rows.length > 0;
}

async function removeRows(ctx: MutationCtx, player: Doc<"players">, rows: Doc<"answers">[]) {
  if (player.userId !== undefined)
    return await moveOntoAccount(ctx, player.userId, rows, moreCautious);
  for (const row of rows) await ctx.db.delete("answers", row._id);
}

async function settleLeftovers(ctx: MutationCtx, userId: Id<"users">, except?: Id<"players">) {
  for (const claimed of await claimedPlayersOf(ctx, userId)) {
    if (claimed._id === except) continue;
    await moveOntoAccount(
      ctx,
      userId,
      await playerRows(ctx, claimed._id, EVERY_DATE),
      moreCautious,
    );
  }
}

type Merge = (shared: Answer, incoming: Answer) => Answer;

const keepShared: Merge = (shared) => shared;

const moreCautious: Merge = (shared, incoming) =>
  CAUTION[incoming] > CAUTION[shared] ? incoming : shared;

async function moveOntoAccount(
  ctx: MutationCtx,
  userId: Id<"users">,
  rows: Doc<"answers">[],
  merge: Merge,
) {
  if (rows.length === 0) return;
  const dates = rows.map(({ date }) => date).sort();
  const span = { first: dates[0]!, last: dates[dates.length - 1]! };
  const shared = new Map(
    (await accountRows(ctx, userId, span)).map(({ _id, date, answer }) => [date, { _id, answer }]),
  );
  for (const { _id, date, answer } of rows) {
    const kept = shared.get(date);
    if (kept === undefined) {
      shared.set(date, {
        _id: await ctx.db.insert("accountAnswers", { userId, date, answer }),
        answer,
      });
    } else if (merge(kept.answer, answer) !== kept.answer) {
      kept.answer = merge(kept.answer, answer);
      await ctx.db.patch("accountAnswers", kept._id, { answer: kept.answer });
    }
    await ctx.db.delete("answers", _id);
  }
}

function rowsByPlayer(rows: Doc<"answers">[]) {
  const byPlayer = new Map<Id<"players">, Doc<"answers">[]>();
  for (const row of rows) byPlayer.set(row.playerId, [...(byPlayer.get(row.playerId) ?? []), row]);
  return byPlayer;
}

async function answersIn(ctx: QueryCtx, player: Doc<"players">, span: Span) {
  const own = answersFrom(await playerRows(ctx, player._id, span));
  if (player.userId === undefined) return own;
  return mostCautious(answersFrom(await accountRows(ctx, player.userId, span)), own);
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
    merged[date] = kept === undefined ? answer : moreCautious(kept, answer);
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
