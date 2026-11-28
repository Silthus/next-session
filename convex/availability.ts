import { fillRestDates, type Answer } from "../shared/answers";
import { addMonths, monthDays, monthOf, type IsoDate, type IsoMonth } from "../shared/dates";
import { MAX_CLAIMED_PLAYERS_PER_ACCOUNT } from "../shared/limits";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { touchGroup } from "./model/access";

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
  const { userId } = player;
  if (userId === undefined) return await putPlayerAnswer(ctx, player, date, answer);
  const span = { first: date, last: date };
  await renewingWhatChanges(ctx, userId, span, async () => {
    await moveLeftoversIn(ctx, userId, span);
    await putAccountAnswer(ctx, userId, date, answer);
  });
}

export async function fillRest(
  ctx: MutationCtx,
  player: Doc<"players">,
  month: IsoMonth,
  today: IsoDate,
): Promise<void> {
  const span = monthSpan(month);
  const { userId } = player;
  if (userId === undefined) return await fillBusy(ctx, player, month, today);
  await renewingWhatChanges(ctx, userId, span, async () => {
    await moveLeftoversIn(ctx, userId, span);
    await fillBusy(ctx, player, month, today);
  });
}

async function fillBusy(ctx: MutationCtx, player: Doc<"players">, month: IsoMonth, today: IsoDate) {
  const answered = await answersIn(ctx, player, monthSpan(month));
  const { userId, groupId, _id: playerId } = player;
  for (const date of fillRestDates(month, today, new Set(Object.keys(answered)))) {
    if (userId === undefined) {
      await ctx.db.insert("answers", { groupId, playerId, date, answer: "busy" });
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
  const rows = await playerRows(ctx, player._id, EVERY_DATE);
  const span = spanOf(rows);
  if (span === null) return;
  const shared = await sharedIn(ctx, userId, span);
  const others = await othersIn(ctx, userId, span, player._id);
  const before = answersOfShared(shared);
  const leftovers = leftoversOf(others);
  const known = rows.flatMap(({ date }) =>
    leftovers[date] === undefined ? [] : [{ date, answer: leftovers[date] }],
  );
  await mergeIntoShared(ctx, userId, known, moreCautious, shared);
  await moveOntoAccount(ctx, userId, rows, keepShared, shared);
  await renewChanged(ctx, others, before, answersOfShared(shared));
}

export async function leaveOnRelease(
  ctx: MutationCtx,
  userId: Id<"users">,
  player: Doc<"players">,
): Promise<void> {
  const own = await playerRows(ctx, player._id, EVERY_DATE);
  const shared = await sharedIn(ctx, userId, EVERY_DATE);
  const others = await othersIn(ctx, userId, EVERY_DATE, player._id);
  const before = answersOfShared(shared);
  await mergeIntoShared(ctx, userId, own, moreCautious, shared);
  await renewChanged(ctx, others, before, answersOfShared(shared));
  const copy = mostCautious(answersOfShared(shared), leftoversOf(others));
  const byDate = new Map(own.map((row) => [row.date, row]));
  for (const [date, answer] of Object.entries(copy)) {
    const row = byDate.get(date);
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
  await moveOntoAccount(ctx, userId, rows, moreCautious, await sharedOn(ctx, userId, rows));
  return rows.length;
}

export async function deleteAnswersOf(ctx: MutationCtx, player: Doc<"players">): Promise<void> {
  const rows = await playerRows(ctx, player._id, EVERY_DATE);
  const span = spanOf(rows);
  const { userId } = player;
  if (userId === undefined || span === null) return await deleteRows(ctx, rows);
  const shared = await sharedIn(ctx, userId, span);
  const others = await othersIn(ctx, userId, span, player._id);
  const before = answersOfShared(shared);
  await moveOntoAccount(ctx, userId, rows, moreCautious, shared);
  await renewChanged(ctx, others, before, answersOfShared(shared));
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
    const userId = (await ctx.db.get("players", playerId))?.userId;
    if (userId === undefined) await deleteRows(ctx, ofPlayer);
    else {
      const shared = await sharedOn(ctx, userId, ofPlayer);
      await moveOntoAccount(ctx, userId, ofPlayer, moreCautious, shared);
    }
  }
  return rows.length > 0;
}

type Shared = Map<IsoDate, { _id: Id<"accountAnswers">; answer: Answer }>;

type Merge = (shared: Answer, incoming: Answer) => Answer;

const keepShared: Merge = (shared) => shared;

const moreCautious: Merge = (shared, incoming) =>
  CAUTION[incoming] > CAUTION[shared] ? incoming : shared;

async function moveLeftoversIn(ctx: MutationCtx, userId: Id<"users">, span: Span) {
  const claimed = await claimedPlayersOf(ctx, userId);
  const rows = (await Promise.all(claimed.map(({ _id }) => playerRows(ctx, _id, span)))).flat();
  if (rows.length === 0) return;
  await moveOntoAccount(ctx, userId, rows, moreCautious, await sharedIn(ctx, userId, span));
}

async function renewingWhatChanges(
  ctx: MutationCtx,
  userId: Id<"users">,
  span: Span,
  moveEveryLeftover: () => Promise<void>,
) {
  const others = await othersIn(ctx, userId, span, null);
  const before = answersFrom(await accountRows(ctx, userId, span));
  await moveEveryLeftover();
  const after = answersFrom(await accountRows(ctx, userId, span));
  await renewChanged(ctx, others, before, after, { leftoversMoved: true });
}

type Others = Map<Id<"players">, { groupId: Id<"groups">; leftovers: Answers }>;

async function othersIn(
  ctx: QueryCtx,
  userId: Id<"users">,
  span: Span,
  except: Id<"players"> | null,
): Promise<Others> {
  const claimed = (await claimedPlayersOf(ctx, userId)).filter(({ _id }) => _id !== except);
  const others = await Promise.all(
    claimed.map(async ({ _id, groupId }) => {
      const leftovers = answersFrom(await playerRows(ctx, _id, span));
      return [_id, { groupId, leftovers }] as const;
    }),
  );
  return new Map(others);
}

function leftoversOf(others: Others): Answers {
  return [...others.values()].reduce<Answers>(
    (answers, { leftovers }) => mostCautious(answers, leftovers),
    {},
  );
}

async function renewChanged(
  ctx: MutationCtx,
  others: Others,
  before: Answers,
  after: Answers,
  { leftoversMoved } = { leftoversMoved: false },
) {
  for (const { groupId, leftovers } of others.values()) {
    const shown = leftoversMoved ? after : mostCautious(after, leftovers);
    if (sameAnswers(mostCautious(before, leftovers), shown)) continue;
    const group = await ctx.db.get("groups", groupId);
    if (group !== null) await touchGroup(ctx, group);
  }
}

function sameAnswers(first: Answers, second: Answers) {
  const dates = Object.keys(first);
  return (
    dates.length === Object.keys(second).length &&
    dates.every((date) => first[date] === second[date])
  );
}

function answersOfShared(shared: Shared): Answers {
  return Object.fromEntries([...shared].map(([date, { answer }]) => [date, answer]));
}

async function moveOntoAccount(
  ctx: MutationCtx,
  userId: Id<"users">,
  rows: Doc<"answers">[],
  merge: Merge,
  shared: Shared,
) {
  await mergeIntoShared(ctx, userId, rows, merge, shared);
  await deleteRows(ctx, rows);
}

async function mergeIntoShared(
  ctx: MutationCtx,
  userId: Id<"users">,
  incoming: { date: IsoDate; answer: Answer }[],
  merge: Merge,
  shared: Shared,
) {
  for (const { date, answer } of incoming) {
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
  }
}

async function sharedIn(ctx: QueryCtx, userId: Id<"users">, span: Span): Promise<Shared> {
  const rows = await accountRows(ctx, userId, span);
  return new Map(rows.map(({ _id, date, answer }) => [date, { _id, answer }]));
}

async function sharedOn(
  ctx: QueryCtx,
  userId: Id<"users">,
  rows: { date: IsoDate }[],
): Promise<Shared> {
  const shared: Shared = new Map();
  for (const date of new Set(rows.map(({ date }) => date))) {
    const row = await accountRow(ctx, userId, date);
    if (row !== null) shared.set(date, { _id: row._id, answer: row.answer });
  }
  return shared;
}

async function deleteRows(ctx: MutationCtx, rows: Doc<"answers">[]) {
  for (const row of rows) await ctx.db.delete("answers", row._id);
}

function spanOf(rows: { date: IsoDate }[]): Span | null {
  if (rows.length === 0) return null;
  const dates = rows.map(({ date }) => date).sort();
  return { first: dates[0]!, last: dates[dates.length - 1]! };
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
  if (existing?.answer === answer || (existing === undefined && answer === null)) return;
  if (answer === null) await ctx.db.delete("answers", existing!._id);
  else if (existing === undefined) {
    await ctx.db.insert("answers", { groupId: player.groupId, playerId: player._id, date, answer });
  } else await ctx.db.patch("answers", existing._id, { answer });
}

async function putAccountAnswer(
  ctx: MutationCtx,
  userId: Id<"users">,
  date: IsoDate,
  answer: Answer | null,
) {
  const existing = await accountRow(ctx, userId, date);
  if (existing?.answer === answer || (existing === null && answer === null)) return;
  if (answer === null) await ctx.db.delete("accountAnswers", existing!._id);
  else if (existing === null) await ctx.db.insert("accountAnswers", { userId, date, answer });
  else await ctx.db.patch("accountAnswers", existing._id, { answer });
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
