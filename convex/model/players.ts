import { MAX_CLAIMED_PLAYERS_PER_ACCOUNT, MAX_PLAYERS_PER_GROUP } from "../../shared/limits";
import { normalizeName, type NormalizedName } from "../../shared/names";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { adoptOnClaim, leaveOnRelease } from "../availability";
import { changeRecipientSet } from "../sessionMail";
import { fail } from "./errors";

const MAX_REMOVALS_PER_GROUP = MAX_PLAYERS_PER_GROUP + 1;
const MAX_UNLOCKS_PER_PLAYER = 20;

export function validName(raw: string): NormalizedName {
  const normalized = normalizeName(raw);
  return normalized === "INVALID_NAME" ? fail({ code: "INVALID_NAME" }) : normalized;
}

export async function ensureNameIsFree(
  ctx: QueryCtx,
  groupId: Id<"groups">,
  { nameKey }: NormalizedName,
  renamedPlayerId?: Id<"players">,
) {
  const holder = await ctx.db
    .query("players")
    .withIndex("by_groupId_and_nameKey", (q) => q.eq("groupId", groupId).eq("nameKey", nameKey))
    .first();
  if (holder !== null && holder._id !== renamedPlayerId) {
    fail({ code: "NAME_TAKEN", playerId: holder._id });
  }
}

export async function ensureRosterHasRoom(ctx: QueryCtx, groupId: Id<"groups">) {
  const roster = await ctx.db
    .query("players")
    .withIndex("by_groupId_and_nameKey", (q) => q.eq("groupId", groupId))
    .take(MAX_PLAYERS_PER_GROUP);
  if (roster.length >= MAX_PLAYERS_PER_GROUP) fail({ code: "ROSTER_FULL" });
}

export async function claimedPlayerIn(
  ctx: QueryCtx,
  accountId: Id<"users">,
  groupId: Id<"groups">,
) {
  return await ctx.db
    .query("players")
    .withIndex("by_userId_and_groupId", (q) => q.eq("userId", accountId).eq("groupId", groupId))
    .first();
}

export function isLockedFor(player: Pick<Doc<"players">, "userId">, account: Doc<"users"> | null) {
  return player.userId !== undefined && player.userId !== account?._id;
}

export function ensureAnswersAs(player: Doc<"players">, account: Doc<"users"> | null) {
  if (isLockedFor(player, account)) fail({ code: "PLAYER_LOCKED" });
}

export async function claimPlayer(
  ctx: MutationCtx,
  account: Doc<"users">,
  player: Doc<"players">,
): Promise<Doc<"players">> {
  if (player.userId === account._id) return player;
  if (player.userId !== undefined) fail({ code: "PLAYER_CLAIMED" });
  const claimed = { ...player, userId: account._id, claimedAt: nextClaimedAt(player) };
  await changeRecipientSet(ctx, { groupId: player.groupId, userId: account._id }, async () => {
    const earlier = await claimedPlayerIn(ctx, account._id, player.groupId);
    if (earlier === null) await ensureRoomForAnotherClaim(ctx, account._id);
    else await unclaim(ctx, earlier);
    await ctx.db.patch("players", player._id, {
      userId: claimed.userId,
      claimedAt: claimed.claimedAt,
    });
    await adoptOnClaim(ctx, account._id, player);
  });
  for (const removal of await removalsIn(ctx, account._id, player.groupId)) {
    if (blocks(removal, player._id)) await ctx.db.delete("groupRemovals", removal._id);
  }
  return claimed;
}

function nextClaimedAt(player: Doc<"players">) {
  return Math.max(Date.now(), (player.claimedAt ?? 0) + 1);
}

export async function keepOnAnswer(
  ctx: MutationCtx,
  account: Doc<"users">,
  group: Doc<"groups">,
  player: Doc<"players">,
) {
  if (!(await answerKeeps(ctx, account, group, player))) return null;
  return await claimPlayer(ctx, account, player);
}

export async function releaseClaim(ctx: MutationCtx, account: Doc<"users">, groupId: Id<"groups">) {
  const claimed = await claimedPlayerIn(ctx, account._id, groupId);
  if (claimed !== null) {
    await changeRecipientSet(ctx, { groupId, userId: account._id }, () => unclaim(ctx, claimed));
  }
  return claimed;
}

export async function removeFromMyGroups(
  ctx: MutationCtx,
  account: Doc<"users">,
  groupId: Id<"groups">,
) {
  const released = await releaseClaim(ctx, account, groupId);
  const removals = await removalsIn(ctx, account._id, groupId);
  const unlockedByGm = removals.length > 0;
  if (
    (released !== null || unlockedByGm) &&
    !removals.some((removal) => removal.playerId === undefined)
  ) {
    await ctx.db.insert("groupRemovals", { userId: account._id, groupId });
  }
  return released;
}

export async function releaseForGm(ctx: MutationCtx, player: Doc<"players">, userId: Id<"users">) {
  const { groupId } = player;
  await changeRecipientSet(ctx, { groupId, userId }, () => unclaim(ctx, player));
  const removals = await removalsIn(ctx, userId, groupId);
  if (removals.some((removal) => removal.playerId === player._id)) return;
  const unlocks = await unlocksOf(ctx, player._id);
  const overCap = Math.max(0, unlocks.length + 1 - MAX_UNLOCKS_PER_PLAYER);
  for (const oldest of unlocks.slice(0, overCap)) {
    await ctx.db.delete("groupRemovals", oldest._id);
  }
  await ctx.db.insert("groupRemovals", { userId, groupId, playerId: player._id });
}

export async function unlocksOf(ctx: QueryCtx, playerId: Id<"players">) {
  return await ctx.db
    .query("groupRemovals")
    .withIndex("by_playerId", (q) => q.eq("playerId", playerId))
    .take(MAX_UNLOCKS_PER_PLAYER);
}

async function answerKeeps(
  ctx: QueryCtx,
  account: Doc<"users">,
  group: Doc<"groups">,
  player: Doc<"players">,
) {
  if (player.userId !== undefined) return false;
  const removals = await removalsIn(ctx, account._id, group._id);
  if (removals.some((removal) => blocks(removal, player._id))) return false;
  return (
    (await claimedPlayerIn(ctx, account._id, group._id)) !== null ||
    !(await atClaimCap(ctx, account._id))
  );
}

export async function hasRemovedGroup(
  ctx: QueryCtx,
  accountId: Id<"users">,
  groupId: Id<"groups">,
) {
  const removals = await removalsIn(ctx, accountId, groupId);
  return removals.some((removal) => removal.playerId === undefined);
}

function blocks(removal: Doc<"groupRemovals">, playerId: Id<"players">) {
  return removal.playerId === undefined || removal.playerId === playerId;
}

async function removalsIn(ctx: QueryCtx, accountId: Id<"users">, groupId: Id<"groups">) {
  return await ctx.db
    .query("groupRemovals")
    .withIndex("by_userId_and_groupId", (q) => q.eq("userId", accountId).eq("groupId", groupId))
    .take(MAX_REMOVALS_PER_GROUP);
}

async function unclaim(ctx: MutationCtx, player: Doc<"players">) {
  if (player.userId !== undefined) await leaveOnRelease(ctx, player.userId, player);
  await ctx.db.patch("players", player._id, { userId: undefined });
}

async function ensureRoomForAnotherClaim(ctx: QueryCtx, accountId: Id<"users">) {
  if (await atClaimCap(ctx, accountId)) fail({ code: "TOO_MANY_GROUPS" });
}

async function atClaimCap(ctx: QueryCtx, accountId: Id<"users">) {
  const claimed = await claimedPlayersOf(ctx, accountId);
  return claimed.length >= MAX_CLAIMED_PLAYERS_PER_ACCOUNT;
}

export async function claimedPlayersOf(ctx: QueryCtx, accountId: Id<"users">) {
  return await ctx.db
    .query("players")
    .withIndex("by_userId_and_groupId", (q) => q.eq("userId", accountId))
    .take(MAX_CLAIMED_PLAYERS_PER_ACCOUNT);
}
