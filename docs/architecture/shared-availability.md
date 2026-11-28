# Shared availability across Groups

Status: locked with Michael on 2026-11-28, in three architecture rounds. Decision record: [ADR-0016](../adr/0016-claimed-players-are-locked-and-share-one-availability.md).

## The question

Michael: "Make it so that players with an account automatically share their availability across all groups they are part of. So they only need to enter their availability once. A date marked as playing by the GM should auto mark the date on their other groups as cannot play."

How should Answers be stored and shared so that an Account enters them once, and who may change them?

## How it works today

- An Answer belongs to one Player in one Group: an `answers` row with `playerId`, `date` and free, maybe or busy (`convex/schema.ts`). An Account links to at most 50 Claimed Players through `players.userId` (`shared/limits.ts`).
- Nine places in five files read or write `answers`: `convex/player.ts` (the player calendar, the others overlay, `writeAnswer`, and Fill Rest, which inserts on its own), `convex/schedule.ts` (the GM month view and Best Nights), `convex/me.ts` (open dates on My groups), `convex/roster.ts` and `convex/model/groups.ts` (deletes).
- Since PR 2, `convex/availability.ts` is the only module that reads or writes `answers`; the line above is the state before it.
- Since PR 1, the Share Link answers only as unclaimed Players; a Claimed Player answers only through its Account (ADR-0016, amending ADR-0004 and ADR-0010).
- Since PR 3, a Claimed Player's Answers live on its Account in `accountAnswers`, and every Group where the Account plays reads them.
- Since PR 4, a published scheduled Session writes `playingNights` rows, and every Answer read treats them as busy in the Account's other Groups.
- A Session publishes in `settle` after its 30-second Undo window (`convex/sessionLifecycle.ts`), where Session mail and Reminders hook in. A cancel inside the first Undo window deletes the Session and never publishes.

## Locked decisions

1. **One availability per Account.** Every Group where an Account has a Claimed Player reads the same Answers. There are no per-Group overrides and no copy prompt. Players without an Account keep per-Group Answers as today.
2. **Claimed Players are locked to their Account.** The name picker marks a Claimed Player with a lock. A visitor who picks it gets the Account sheet with Log in first; once signed in as that Account, the page opens as that Player, and as another Account it shows the existing "Another account keeps this name" line. The server refuses answers and Fill Rest for a Claimed Player from anyone but its Account (`PLAYER_LOCKED`), and its answer reads return nothing. The Group-wide counts of the others overlay and the GM calendar still include it, as for every Player. The GM sees the lock on the Roster and can unlock a mistaken claim there (`roster.releasePlayer`): the Player and its Answers stay, and its Account does not take it back on its next answer.
3. **A remembered name locks too.** A signed-out device that remembers a Claimed Player shows the name picker with that name locked and "Log in to answer as <name>". It opens no sheet on its own.
4. **Claim merges, release copies back.** Claiming a Player with Answers keeps the Account's Answers where it has them and fills the rest from the Player's, then the Player's rows go. Releasing (Not you?, Remove from my groups) copies the Account's Answers back into the Player's rows, so the Group keeps them (ADR-0010: releasing never deletes Answers).
5. **Switch-over takes the most cautious answer.** For Accounts already in several Groups, a date with different Answers becomes busy over maybe over free, with no prompt.
6. **A scheduled Session blocks the night elsewhere.** When Group X publishes a scheduled Session on D, each Account in X that answered free or maybe on D, and X's GM Account, reads busy on D in its other Groups. A published cancel removes it, and a Session undone inside its Undo window never blocks.
7. **Only the player sees why.** In Group Y the player sees "Busy · playing in <Group X>"; Y's GM and other players see busy.
8. **Four pull requests, the lock first.** The lock; `convex/availability.ts` owning every `answers` read and write with no behaviour change; the shared list with claim, release and switch-over; the Session blocks.

## Contracts

### `convex/availability.ts` (PR 2, grown in PR 3 and PR 4)

The only module that touches `answers`, and later `accountAnswers` and `playingNights`. Endpoints keep auth, rate limits, telemetry and view shaping.

```ts
type Answers = Record<IsoDate, Answer>;

answersOf(ctx, player: Doc<"players">, month: IsoMonth): Promise<Answers>;
groupAnswersIn(ctx, groupId: Id<"groups">, roster: Pick<Doc<"players">, "_id" | "userId">[], month: IsoMonth): Promise<{ playerId: Id<"players">; date: IsoDate; answer: Answer }[]>;
openDateCounts(ctx, userId: Id<"users">, players: Doc<"players">[], from: IsoDate, to: IsoDate): Promise<Map<Id<"players">, number>>;
setAnswer(ctx, player: Doc<"players">, date: IsoDate, answer: Answer | null): Promise<void>;
fillRest(ctx, player: Doc<"players">, month: IsoMonth, today: IsoDate): Promise<void>;
deleteAnswersOf(ctx, player: Doc<"players">): Promise<void>;
deleteAnswerBatchIn(ctx, groupId: Id<"groups">, batchSize: number): Promise<boolean>;
```

PR 2 added `deleteAnswerBatchIn` for the Group deletion, which drops a deleted Group's Answers in batches from `deleteChildBatch` in `convex/model/groups.ts`; the contract above had no Group-wide delete.

PR 3 adds `adoptOnClaim(ctx, userId, player)` and `leaveOnRelease(ctx, userId, player)`, called where `convex/model/players.ts` sets and clears `players.userId`, and `moveToAccount(ctx, player, limit)` for the switch-over. They take the Account's id, because a release by the GM has the Player's `userId` and no Account document. `player.answer` and `player.fillRest` now claim before they write, so the Answer that keeps a picked Player lands on the Account instead of losing to the Account's older Answer on that date; they touch only the Group they answer in, as on the base. `groupAnswersIn` takes the Roster its endpoint already loaded. PR 4 adds `sessionPublished(ctx, session, group)`, called from `settle` next to mail and Reminders. It takes the Group, as `reminders.sessionPublished` does, for the GM and the Roster; it needs no `previous`, because every publish replaces the Session's rows. PR 4 also adds `playingNightsIn(ctx, player, month)` for the reason only the player sees, from today on, `isPlayingElsewhere(ctx, player, date)` for `player.answer`, `deletePlayingNightBatchIn(ctx, groupId, batchSize)` for the Group deletion, and `keptWithAnswer(ctx, player, group, date)` for an Answer that makes the Account's first claim in a Group it does not run. It turns `openDateCount` for one Player into `openDateCounts` for all of an Account's Claimed Players, so My groups reads the Account's Playing nights once.

### Storage

- PR 3: `accountAnswers { userId, date, answer }`, index `by_userId_and_date`. Invariant: a Claimed Player has no `answers` rows; its Answers live on its Account.
- PR 3's switch-over: `backfill.moveClaimedAnswersToAccounts` moves the rows Claimed Players held before PR 3 onto their Accounts, busy over maybe over free, at most 400 per run. The deploy job starts it after every successful Convex deploy, even when the Worker deploy or smoke fails, and it logs when it is done. Until then a Claimed Player reads its Account's Answers merged with its own leftover rows, the most cautious first. Every answer, Fill Rest, claim, release, Player removal and Group deletion first moves the leftover rows on the dates it touches onto the Account, busy over maybe over free (a claim counts them as the Account's Answers on the picked Player's dates, and a release copies them into the released Group with the Account's Answers), so no step reads empty, loses a write, or strands an Answer on a released or deleted Player, and none moves the Account's whole history at once. A later change drops the leftover reads and the deploy step once the logs show the switch-over done.
- PR 4: `playingNights { userId, date, groupId, sessionId }`, indexes `by_userId_and_date`, `by_sessionId`, `by_groupId`. A night reads busy for the Account in every Group but `groupId`; it is never written into `accountAnswers`. The rows follow the published state: every publish of the Session replaces its rows, so a published schedule writes them, a published cancel deletes them, and Schedule again or a moved time writes them again from the Answers at that moment. The Group deletion deletes them first, before its Answers. Each publish takes who plays from the Answers in the Group at that moment, Playing nights included: a night the Account already plays in another Group reads busy, so the first Group to publish keeps it (a republish keeps the Session's earlier players while they still answer free or maybe), and a later Answer in that Group changes nothing until the next publish. A claim in the Group (a join, Undo after Remove from my groups, an Answer that keeps a name) adds the Account's row for each upcoming published scheduled Session it answered free or maybe, unless it already plays that night; an Answer that keeps a name decides its own night. A claim moved to another name in the Group keeps the rows and adds none. A publish, a claim, the player calendar, an Answer and Fill Rest skip a row whose Group is deleted, so a deletion's pending cleanup takes no player or night from it; the GM month view reads it busy until the cleanup. An Account that leaves the Group (Not you?, Remove from my groups, the GM's unlock or removal) loses its upcoming rows there, unless it is the Group's GM; past rows stay, since past nights are read-only.

### Errors

- `PLAYER_LOCKED` (PR 1): `answer` and `fillRest` on a Claimed Player whose Account is not the caller. `answers` and `othersAnswers` return `null` for it, as for a missing Player, so a read reveals nothing.
- `PLAYING_ELSEWHERE` (PR 4): `answer` on a night the Account plays in another Group. Fill Rest skips such a night, since it reads busy.

### Performance

- A player calendar reads one index range of at most 31 rows, plus PR 4's `playingNights` range.
- The GM month view reads one range per Claimed Player, at most 100 Players with 31 rows each.
- A switch-over or a claim merge reads at most 50 Groups × 92 Answers for one Account.
- PR 4 as built: every Answer read of a Claimed Player adds one `playingNights` range over the same dates, and the GM month view reads at most two rows per Claimed Player and night, one range per night that holds any (at most 100 Players × 31 nights), because one Session per Group and date leaves a Group at most one row per Account and night. A publish reads the Roster (at most 100 Players), three ranges per Claimed Player on that one date plus a Group lookup for each of its nights elsewhere until one Group still exists, the GM, and the Session's old rows, and writes at most 101 rows. A claim adds the Group's Sessions in the Booking Window, the switch-over's leftover move over their dates, and two ranges over them. Leaving a Group reads the Account's upcoming nights only. My groups reads the Account's Answers and Playing nights once over the Booking Window, plus one leftover range per Claimed Player. Sessions published before the deploy get their rows on their next publish; no backfill writes them.
- PR 3 as built: a player calendar reads two ranges of at most 31 rows (the Account's and the Player's leftovers). A claim reads the Player's rows and the Account's rows over the same dates in one range each; a release reads the Account's rows once. Until the leftover reads go, an answer, Fill Rest and a claim also read one range per Claimed Player of the Account (at most 50) over the dates they touch, and move what they find onto the Account. A switch-over run and a Group deletion batch look up one Account Answer per moved row. A switch-over run moves at most 400 Answers.

## Follow-ups

- **Session lifecycle emits transitions** (Worth exploring): `settle` returns what it published, and mail, Reminders and the blocks subscribe. It would partly reopen ADR-0013.
- **Claim lookups behind `model/players.ts`** (Worth exploring): five raw `by_userId_and_groupId` queries in `recipients.ts`, `me.ts`, `calendarFiles.ts` and `reminders.ts`, and `changeRecipientSet` moving out of `sessionMail.ts`.
- **Renew an Unsaved Group when shared Answers change it from another Group** (Worth exploring): an Answer, Fill Rest, claim or release renews only the Group it happens in, so an Unsaved Group can expire while it shows Answers its players keep current from their other Groups. PR 3 cut this from scope: each attempt to renew exactly the Groups whose shown Answers change met a new edge case (an auto-claim that adopts an Answer the same mutation clears, leftover rows during the switch-over, Fill Rest after adoption). Compare each Group's shown Answers before and after the whole mutation, once the leftover reads are gone.
- **One read model for the GM view, the player reads and My groups** (Speculative): mostly covered by `availability.ts`.
