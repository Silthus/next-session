import { fillRestDates, type Answer } from "../shared/answers";
import {
  addMonths,
  monthDays,
  monthOf,
  todayUtc,
  type IsoDate,
  type IsoMonth,
} from "../shared/dates";
import { MAX_CLAIMED_PLAYERS_PER_ACCOUNT, MAX_PLAYERS_PER_GROUP } from "../shared/limits";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { upcomingSessions } from "./model/upcomingSessions";

export type Answers = Record<IsoDate, Answer>;

export type GroupAnswer = { playerId: Id<"players">; date: IsoDate; answer: Answer };

export type PlayingNight = { date: IsoDate; groupId: Id<"groups"> };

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
        : [
            Promise.all([
              accountRows(ctx, userId, span),
              datesElsewhere(ctx, userId, groupId, span),
            ]).then(([shared, nights]) => ({ _id, shared, nights })),
          ],
    ),
  );
  for (const { _id, shared, nights } of claimed) {
    const answers = mostCautious(answersFrom(shared), byPlayer.get(_id) ?? {});
    byPlayer.set(_id, { ...answers, ...busyOn(nights) });
  }
  return [...byPlayer]
    .flatMap(([playerId, answers]) =>
      Object.entries(answers).map(([date, answer]) => ({ playerId, date, answer })),
    )
    .sort((first, second) => first.date.localeCompare(second.date));
}

export async function openDateCounts(
  ctx: QueryCtx,
  userId: Id<"users">,
  players: Doc<"players">[],
  from: IsoDate,
  to: IsoDate,
): Promise<Map<Id<"players">, number>> {
  const span = { first: from, last: to };
  const [shared, nights] = await Promise.all([
    accountRows(ctx, userId, span),
    nightsOf(ctx, userId, span),
  ]);
  const counts = await Promise.all(
    players.map(async (player) => {
      const own = answersFrom(await playerRows(ctx, player._id, span));
      const answered = {
        ...mostCautious(answersFrom(shared), own),
        ...busyOn(nights.filter((night) => night.groupId !== player.groupId)),
      };
      return [player._id, daysBetween(from, to) - Object.keys(answered).length] as const;
    }),
  );
  return new Map(counts);
}

export async function playingNightsIn(
  ctx: QueryCtx,
  player: Doc<"players">,
  month: IsoMonth,
): Promise<PlayingNight[]> {
  if (player.userId === undefined) return [];
  const { first, last } = monthSpan(month);
  const today = todayUtc(Date.now());
  if (last < today) return [];
  const span = { first: first < today ? today : first, last };
  return await nightsElsewhere(ctx, player.userId, player.groupId, span);
}

export async function isPlayingElsewhere(
  ctx: QueryCtx,
  player: Doc<"players">,
  date: IsoDate,
): Promise<boolean> {
  if (player.userId === undefined) return false;
  const nights = await nightsElsewhere(ctx, player.userId, player.groupId, {
    first: date,
    last: date,
  });
  return await anyLive(ctx, nights);
}

export async function sessionPublished(
  ctx: MutationCtx,
  session: Doc<"sessions">,
  group: Doc<"groups">,
): Promise<void> {
  const before = await nightsOfSession(ctx, session._id);
  await deleteNights(ctx, before);
  if (session.published?.state !== "scheduled") return;
  const playedHere = new Set(before.map(({ userId }) => userId));
  for (const userId of await accountsPlayingOn(ctx, group, session.date, playedHere)) {
    await insertNight(ctx, userId, session);
  }
}

export async function keptWithAnswer(
  ctx: MutationCtx,
  player: Doc<"players">,
  group: Doc<"groups">,
  date: IsoDate,
): Promise<void> {
  const { userId } = player;
  if (userId === undefined || userId === group.ownerId) return;
  const span = { first: date, last: date };
  const own = await nightsOf(ctx, userId, span);
  await deleteNights(
    ctx,
    own.filter((night) => night.groupId === player.groupId),
  );
  await joinNightsIn(ctx, { ...player, userId }, span);
}

export async function deletePlayingNightBatchIn(
  ctx: MutationCtx,
  groupId: Id<"groups">,
  batchSize: number,
): Promise<boolean> {
  const rows = await ctx.db
    .query("playingNights")
    .withIndex("by_groupId", (q) => q.eq("groupId", groupId))
    .take(batchSize);
  await deleteNights(ctx, rows);
  return rows.length > 0;
}

export async function setAnswer(
  ctx: MutationCtx,
  player: Doc<"players">,
  date: IsoDate,
  answer: Answer | null,
): Promise<void> {
  const { userId } = player;
  if (userId === undefined) return await putPlayerAnswer(ctx, player, date, answer);
  await moveLeftoversIn(ctx, userId, { first: date, last: date });
  await putAccountAnswer(ctx, userId, date, answer);
}

export async function fillRest(
  ctx: MutationCtx,
  player: Doc<"players">,
  month: IsoMonth,
  today: IsoDate,
): Promise<void> {
  const span = monthSpan(month);
  const { userId } = player;
  if (userId !== undefined) await moveLeftoversIn(ctx, userId, span);
  const answered = await answersIn(ctx, player, span);
  const dates = fillRestDates(month, today, new Set(Object.keys(answered)));
  for (const date of dates) {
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
  moved = false,
): Promise<void> {
  await mergeOnClaim(ctx, userId, player);
  if (!moved) await joinNightsIn(ctx, { ...player, userId });
}

async function mergeOnClaim(ctx: MutationCtx, userId: Id<"users">, player: Doc<"players">) {
  const rows = await playerRows(ctx, player._id, EVERY_DATE);
  const span = spanOf(rows);
  if (span === null) return;
  const shared = await sharedIn(ctx, userId, span);
  const leftovers = await leftoversIn(ctx, userId, span, player._id);
  const known = rows.flatMap(({ date }) =>
    leftovers[date] === undefined ? [] : [{ date, answer: leftovers[date] }],
  );
  await mergeIntoShared(ctx, userId, known, moreCautious, shared);
  await moveOntoAccount(ctx, userId, rows, keepShared, shared);
}

async function joinNightsIn(
  ctx: MutationCtx,
  player: Doc<"players"> & { userId: Id<"users"> },
  only: Span = EVERY_DATE,
) {
  const published = (await upcomingSessions(ctx, player.groupId)).filter(
    (session) =>
      session.published?.state === "scheduled" &&
      only.first <= session.date &&
      session.date <= only.last,
  );
  const span = spanOf(published);
  if (span === null) return;
  await moveLeftoversIn(ctx, player.userId, span);
  const [answers, nights] = await Promise.all([
    ownAnswersIn(ctx, player, span),
    nightsOf(ctx, player.userId, span),
  ]);
  const seen: Liveness = new Map();
  for (const session of published) {
    const answer = answers[session.date];
    if (answer !== "free" && answer !== "maybe") continue;
    const taken = nights.filter(({ date }) => date === session.date);
    if (!(await anyLive(ctx, taken, seen))) await insertNight(ctx, player.userId, session);
  }
}

async function insertNight(ctx: MutationCtx, userId: Id<"users">, session: Doc<"sessions">) {
  const { date, groupId, _id: sessionId } = session;
  await ctx.db.insert("playingNights", { userId, date, groupId, sessionId });
}

export async function leaveOnRelease(
  ctx: MutationCtx,
  userId: Id<"users">,
  player: Doc<"players">,
  stays = false,
): Promise<void> {
  const own = await playerRows(ctx, player._id, EVERY_DATE);
  const shared = await sharedIn(ctx, userId, EVERY_DATE);
  await mergeIntoShared(ctx, userId, own, moreCautious, shared);
  const copy = mostCautious(
    Object.fromEntries([...shared].map(([date, { answer }]) => [date, answer])),
    await leftoversIn(ctx, userId, EVERY_DATE, player._id),
  );
  if (!stays) await leaveNightsIn(ctx, userId, player.groupId);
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
  if (player.userId !== undefined) await leaveNightsIn(ctx, player.userId, player.groupId);
  if (player.userId === undefined || span === null) return await deleteRows(ctx, rows);
  const shared = await sharedIn(ctx, player.userId, span);
  await moveOntoAccount(ctx, player.userId, rows, moreCautious, shared);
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

async function leftoversIn(
  ctx: QueryCtx,
  userId: Id<"users">,
  span: Span,
  except: Id<"players">,
): Promise<Answers> {
  const claimed = (await claimedPlayersOf(ctx, userId)).filter(({ _id }) => _id !== except);
  const rows = await Promise.all(claimed.map(({ _id }) => playerRows(ctx, _id, span)));
  return rows.reduce<Answers>(
    (answers, ofPlayer) => mostCautious(answers, answersFrom(ofPlayer)),
    {},
  );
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
  const own = await ownAnswersIn(ctx, player, span);
  if (player.userId === undefined) return own;
  const nights = await nightsElsewhere(ctx, player.userId, player.groupId, span);
  return { ...own, ...busyOn(await liveOnly(ctx, nights)) };
}

async function ownAnswersIn(ctx: QueryCtx, player: Doc<"players">, span: Span) {
  const own = answersFrom(await playerRows(ctx, player._id, span));
  if (player.userId === undefined) return own;
  return mostCautious(answersFrom(await accountRows(ctx, player.userId, span)), own);
}

async function accountsPlayingOn(
  ctx: QueryCtx,
  group: Doc<"groups">,
  date: IsoDate,
  playedHere: Set<Id<"users">>,
) {
  const roster = await ctx.db
    .query("players")
    .withIndex("by_groupId_and_nameKey", (q) => q.eq("groupId", group._id))
    .take(MAX_PLAYERS_PER_GROUP);
  const playing = new Set<Id<"users">>();
  const day = { first: date, last: date };
  const seen: Liveness = new Map();
  for (const player of roster) {
    if (player.userId === undefined) continue;
    const answer = (await ownAnswersIn(ctx, player, day))[date];
    if (answer !== "free" && answer !== "maybe") continue;
    const { userId } = player;
    if (playedHere.has(userId)) playing.add(userId);
    else if (!(await anyLive(ctx, await nightsElsewhere(ctx, userId, group._id, day), seen)))
      playing.add(userId);
  }
  const gm = await ctx.db.get("users", group.ownerId);
  if (gm !== null && gm.isAnonymous !== true) playing.add(gm._id);
  return playing;
}

async function nightsElsewhere(
  ctx: QueryCtx,
  userId: Id<"users">,
  groupId: Id<"groups">,
  span: Span,
): Promise<PlayingNight[]> {
  const rows = await nightsOf(ctx, userId, span);
  return rows.flatMap((row) =>
    row.groupId === groupId ? [] : [{ date: row.date, groupId: row.groupId }],
  );
}

// One Session per Group and date leaves a Group at most one row per Account and night, so the first
// two rows of a night show whether another Group plays it: a month reads at most two rows a night.
async function datesElsewhere(
  ctx: QueryCtx,
  userId: Id<"users">,
  groupId: Id<"groups">,
  { first: from, last }: Span,
): Promise<PlayingNight[]> {
  const nights: PlayingNight[] = [];
  let next = from;
  for (;;) {
    const [first, second] = await nightsOf(ctx, userId, { first: next, last }, 2);
    if (first === undefined) return nights;
    const other = [first, second].find(
      (row) => row?.date === first.date && row.groupId !== groupId,
    );
    if (other !== undefined) nights.push({ date: other.date, groupId: other.groupId });
    next = todayUtc(Date.parse(first.date) + 86_400_000);
  }
}

// A deleted Group's nights wait for its cleanup; they block nothing. One read per Group, kept in
// `seen` across a loop, so an Account that runs many Groups costs one read per Group, not per night.
type Liveness = Map<Id<"groups">, boolean>;

async function isLive(ctx: QueryCtx, groupId: Id<"groups">, seen: Liveness) {
  const known = seen.get(groupId);
  if (known !== undefined) return known;
  const live = (await ctx.db.get("groups", groupId)) !== null;
  seen.set(groupId, live);
  return live;
}

async function anyLive(
  ctx: QueryCtx,
  nights: { groupId: Id<"groups"> }[],
  seen: Liveness = new Map(),
) {
  for (const { groupId } of nights) if (await isLive(ctx, groupId, seen)) return true;
  return false;
}

async function liveOnly<Night extends { groupId: Id<"groups"> }>(ctx: QueryCtx, nights: Night[]) {
  const seen: Liveness = new Map();
  const live: Night[] = [];
  for (const night of nights) if (await isLive(ctx, night.groupId, seen)) live.push(night);
  return live;
}

async function nightsOf(ctx: QueryCtx, userId: Id<"users">, span: Span, limit?: number) {
  const nights = ctx.db
    .query("playingNights")
    .withIndex("by_userId_and_date", (q) =>
      q.eq("userId", userId).gte("date", span.first).lte("date", span.last),
    );
  return await (limit === undefined ? nights.collect() : nights.take(limit));
}

async function nightsOfSession(ctx: QueryCtx, sessionId: Id<"sessions">) {
  return await ctx.db
    .query("playingNights")
    .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
    .collect();
}

async function leaveNightsIn(ctx: MutationCtx, userId: Id<"users">, groupId: Id<"groups">) {
  const group = await ctx.db.get("groups", groupId);
  if (group?.ownerId === userId) return;
  const upcoming = await ctx.db
    .query("playingNights")
    .withIndex("by_userId_and_date", (q) =>
      q.eq("userId", userId).gte("date", todayUtc(Date.now())),
    )
    .collect();
  await deleteNights(
    ctx,
    upcoming.filter((night) => night.groupId === groupId),
  );
}

async function deleteNights(ctx: MutationCtx, rows: Doc<"playingNights">[]) {
  for (const row of rows) await ctx.db.delete("playingNights", row._id);
}

function busyOn(nights: PlayingNight[]): Answers {
  return Object.fromEntries(nights.map(({ date }) => [date, "busy" as const]));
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
  } else await ctx.db.patch("answers", existing._id, { answer });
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
  } else if (existing === null) await ctx.db.insert("accountAnswers", { userId, date, answer });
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
