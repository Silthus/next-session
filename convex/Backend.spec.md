# Backend

The Convex backend: every query, mutation and HTTP route the web app and the outside world call, and the scheduled work behind them.

## entrances
- groups.mine: a GM lists the Groups they own
  handler: mine in groups.ts
  trust: signed-in user
- groups.get: a GM reads one of their Groups; a foreign or missing id reads as null
  handler: get in groups.ts
  trust: signed-in user
- groups.create: a GM creates a Group with a fresh Share Token
  handler: create in groups.ts
  trust: signed-in user
- groups.settings: a GM reads the Time and place of a Group they own; a foreign or missing id reads as null
  handler: settings in groups.ts
  trust: signed-in user
- groups.updateSettings: a GM saves the Time and place of a Group they own, which moves its upcoming scheduled Sessions
  handler: updateSettings in groups.ts
  trust: signed-in user
- groups.rename: a GM renames a Group they own, which renames its upcoming scheduled Sessions in calendars
  handler: rename in groups.ts
  trust: signed-in user
- groups.remove: a GM deletes a Group they own and its children
  handler: remove in groups.ts
  trust: signed-in user
- groups.rotateShareToken: a GM rotates a Group's Share Token, stopping the old Share Link
  handler: rotateShareToken in groups.ts
  trust: signed-in user
- groups.undoRotateShareToken: a GM undoes a rotation within 30 seconds
  handler: undoRotateShareToken in groups.ts
  trust: signed-in user
- schedule.month: a GM reads one month of a Group's Roster, Answers and Sessions
  handler: month in schedule.ts
  trust: signed-in user
- roster.addPlayer: a GM adds a Player to a Group they own
  handler: addPlayer in roster.ts
  trust: signed-in user
- roster.renamePlayer: a GM renames a Player of a Group they own
  handler: renamePlayer in roster.ts
  trust: signed-in user
- roster.removePlayer: a GM removes a Player and their Answers; a Claimed Player's Answers stay on its Account
  handler: removePlayer in roster.ts
  trust: signed-in user
- roster.releasePlayer: a GM unlocks a Claimed Player for the Share Link, and the Group keeps a copy of its Account's Answers
  handler: releasePlayer in roster.ts
  trust: signed-in user
- sessions.schedule: a GM picks a date in the Booking Window as a Session, or restores its Cancelled Session
  handler: schedule in sessions.ts
  trust: signed-in user
- sessions.cancel: a GM cancels a Session, which keeps it as a Cancelled Session unless it was never published
  handler: cancel in sessions.ts
  trust: signed-in user
- sessions.updateDetails: a GM gives a scheduled upcoming Session its own start time, length or place, or sets one back to the Group's
  handler: updateDetails in sessions.ts
  trust: signed-in user
- player.group: whoever holds a Share Link reads its Group's Roster and Sessions
  handler: group in player.ts
  trust: visitor
- player.answers: whoever holds a Share Link reads one unclaimed Player's Answers for a month, and an Account its own Claimed Player's
  handler: answers in player.ts
  trust: visitor
- player.join: whoever holds a Share Link adds a name to the Roster; an Account caller claims it
  handler: join in player.ts
  trust: visitor
- player.claim: an Account claims a Player through the Share Link
  handler: claim in player.ts
  trust: signed-in user
- player.release: an Account releases its Claim in a Group
  handler: release in player.ts
  trust: signed-in user
- player.removeFromMyGroups: an Account drops a Group from My groups by releasing its Claim
  handler: removeFromMyGroups in player.ts
  trust: signed-in user
- player.groupAvailability: a Player who can answer on the Share Link can see the Group's Answers for open nights
  handler: groupAvailability in player.ts
  trust: visitor
- player.clearMonth: a Player who can answer on the Share Link can undo a bulk fill or clear their open nights for one month
  handler: clearMonth in player.ts
  trust: visitor
- player.othersAnswers: whoever holds a Share Link reads how many other Players are free or maybe on each date of a month, as an unclaimed Player or as the Account's own Claimed Player
  handler: othersAnswers in player.ts
  trust: visitor
- player.answer: whoever holds a Share Link sets or clears one unclaimed Player's Answer for one date, and an Account its own Claimed Player's
  handler: answer in player.ts
  trust: visitor
- player.fillRest: whoever holds a Share Link answers busy for every unanswered date left in the month, as an unclaimed Player or as the Account's own Claimed Player
  handler: fillRest in player.ts
  trust: visitor
- me.groups: an Account reads My groups
  handler: groups in me.ts
  trust: signed-in user
- me.notificationSettings: an Account reads its Session updates and Reminders switches; Reminders read as null while they are not configured
  handler: notificationSettings in me.ts
  trust: signed-in user
- me.setSessionEmails: an Account turns Session updates on or off
  handler: setSessionEmails in me.ts
  trust: signed-in user
- me.setReminders: an Account turns its Reminders on or off
  handler: setReminders in me.ts
  trust: signed-in user
- reminderLinks.status: whoever holds a Reminder link reads whether its Account's Reminders are on; an unknown token reads as null
  handler: status in reminderLinks.ts
  trust: visitor
- reminderLinks.turnOff: whoever holds a Reminder link turns its Account's Reminders off
  handler: turnOff in reminderLinks.ts
  trust: visitor
- reminderLinks.turnOn: whoever holds a Reminder link turns its Account's Reminders back on
  handler: turnOn in reminderLinks.ts
  trust: visitor
- me.calendarFeed: an Account gets its Calendar feed link, minted on the first call
  handler: calendarFeed in me.ts
  trust: signed-in user
  control: none — it takes no id and reads and writes only the caller's own users row through requireAccount, so no argument reaches another Account; the calendarFeed rate limit bounds token churn
- me.resetCalendarFeed: an Account resets its Calendar feed link, stopping the old one at once
  handler: resetCalendarFeed in me.ts
  trust: signed-in user
  control: none — it takes no id and reads and writes only the caller's own users row through requireAccount, so no argument reaches another Account; the calendarFeed rate limit bounds token churn
- account.me: a caller reads whether they are anonymous and their email
  handler: me in account.ts
  trust: signed-in user
- account.startSave: an Anonymous GM starts a Save and gets a claim code
  handler: startSave in account.ts
  trust: signed-in user
- account.finishSave: an Account redeems a claim code, moving the Anonymous GM's Groups to it
  handler: finishSave in account.ts
  trust: signed-in user
- account.confirmTips: an Account confirms it wants the Tips emails
  handler: confirmTips in account.ts
  trust: signed-in user
- signInOptions.available: anyone reads which sign-in methods are switched on
  handler: available in signInOptions.ts
  trust: visitor
  control: none — it reads only which sign-in providers are configured in the deployment environment and touches no stored data
- auth routes: Convex Auth's HTTP routes: sign-in, sign-out, OAuth callbacks and token refresh, from anyone on the web
  handler: auth in auth.ts
  trust: visitor
  control: none — the Convex Auth library owns these routes and their token checks; sign-ups pass the project's rate limits in admitAnonymousSignUp and admitAccountSignUp
- share preview: GET /preview/<Share Token>, a chat app reads the Group name, monthly completion count, Roster size and next scheduled date
  handler: sharePreview in http.ts
  trust: visitor
  control: groupByShareToken looks up the current Share Token on every request. The query returns the Group name and a one-line summary of the counts and next published scheduled date.
- calendar download: GET /cal/s/<Share Token>.ics, whoever holds a Share Link downloads its Group's upcoming scheduled Sessions as a calendar file
  handler: downloadGroupCalendar in calendarFiles.ts
  trust: visitor
- calendar feed: GET /cal/a/<feed token>.ics, whoever holds an Account's feed link reads the published Sessions of the Groups that Account runs or plays in as a calendar file
  handler: serveAccountFeed in calendarFiles.ts
  trust: visitor
- expiry sweep: the daily cron deletes Unsaved Groups past their Expiry
  handler: sweepExpiredGroups in cleanup.ts
  trust: operator
- one-time invites: the operator starts it once at the Session mail switch-on; it invites the calendar recipient set to every upcoming Session that never had a round to its whole calendar recipient set, paced to half the daily quota
  handler: inviteScheduledSessions in oneTimeInvites.ts
  trust: operator
- reminder job: the scheduler fires a Reminder 1 day or 2 hours before a published Session starts, and it emails the Accounts behind the Group's Claimed Players
  handler: fire in reminders.ts
  trust: operator
- answers switch-over: the deploy job starts it after every successful Convex deploy from main, even when the Worker deploy or smoke fails; it moves each Claimed Player's Answers onto its Account, busy over maybe over free where the Account's Groups disagree, and changes nothing once done
  handler: moveClaimedAnswersToAccounts in backfill.ts
  trust: operator
- reminder backfill: the operator runs it once at switch-on to schedule Reminders for upcoming Sessions published while Reminders were off
  handler: scheduleUpcoming in reminders.ts
  trust: operator

## invariants
- owner-only groups: A GM reads or changes a Group, its Players and its Sessions only when they own the Group; another GM's ids read as missing and nothing changes.
  over: every public function of the groups, roster, schedule and sessions modules, called by one GM with another GM's Group, Player and Session ids
  via: every GM-facing function treats another GM's Group, Player and Session as missing and changes nothing
  because: a Group is one table's private plan; without the ownership check any signed-in GM could read or edit another table's Roster, Answers and Sessions, and a refusal that differs from a missing id would let ids be probed
  crossing: signed-in user -> store
  refuted: groupOwnedBy returned the Group without comparing its ownerId -> the oracle failed by name (2026-10-12)
  entrances: groups.mine, groups.get, groups.create, groups.settings, groups.updateSettings, groups.rename, groups.remove, groups.rotateShareToken, groups.undoRotateShareToken, schedule.month, roster.addPlayer, roster.renamePlayer, roster.removePlayer, roster.releasePlayer, sessions.schedule, sessions.cancel, sessions.updateDetails
  kinds: read, identity
  checklist: scoped-reads declared as owner-only groups
  checklist: capability-authorization declared as share link scoping
  checklist: redaction dismissed: a foreign id returns null or NOT_FOUND exactly like a missing one, so no partial view of the Group exists to scrub
  checklist: canonical-encoding dismissed: every id passes through ctx.db.normalizeId, and a Group has no second encoding of its identity
  checklist: identity-continuity declared as save never replaces
- share link scoping: A call through a Share Token reads and writes only Players of the Group behind that token's current value; a rotated-away token opens nothing.
  over: every public function that takes a Share Token, called with another Group's Player and with a rotated-away token
  via: every Share Token function reaches only Players of the Group behind its current token
  because: the Share Link is the only Player credential (ADR-0004); if it reached another Group's Players one leaked link would expose or overwrite every Group, and rotating it would not stop a link the GM revoked
  crossing: visitor -> store
  refuted: playerOnShareLink stopped checking the Player's Group -> the oracle failed by name (2026-10-12)
  entrances: player.group, player.answers, player.join, player.answer, player.fillRest, player.groupAvailability, player.clearMonth
  kinds: read, credential
  checklist: scoped-reads declared as share link scoping
  checklist: capability-authorization declared as share link scoping
  checklist: revalidated-permission dismissed: no Share Token work is deferred; each call resolves the token inside its own transaction
  checklist: message-authenticity dismissed: the Share Token is a bearer credential, not a signed message
  checklist: encrypted-storage dismissed: the GM must be able to copy the Share Link again, so the token is stored readable by design (ADR-0004); rotation revokes it
  checklist: key-rotation-compatibility dismissed: rotating the Share Token deliberately stops the old link; no reader keeps using it
  checklist: redaction dismissed: a scoped-out call returns null or NOT_FOUND with nothing of the other Group in it
  checklist: separation-of-duties declared as claimed player lock
- claimed player lock: Only its own Account reads or changes Answers as a Claimed Player; anyone else holding the Share Link who calls a Player function on it reads null and is refused. The Group-wide others counts and the GM calendar still count its Answers, as for every Player.
  over: every public function that takes a Player through a Share Link, called on a Claimed Player by a visitor, an Anonymous GM, another Account and the Group's GM
  via: every Player function refuses a Claimed Player to everyone but its Account
  because: a Claimed Player's availability will be shared across all of its Account's Groups (ADR-0016); if one Group's link still answered as it, anyone holding that link would change the player's nights everywhere
  crossing: visitor -> store
  entrances: player.answers, player.othersAnswers, player.answer, player.fillRest, player.groupAvailability, player.clearMonth
  kinds: read, credential
  checklist: scoped-reads declared as claimed player lock
  checklist: capability-authorization declared as claimed player lock
  checklist: revalidated-permission dismissed: each call reads the claim and the caller inside its own transaction
  checklist: redaction dismissed: a locked read returns null exactly like a missing Player
  checklist: separation-of-duties dismissed: a Claimed Player has one role, its Account; the GM has no answering role on the player surface
  checklist: message-authenticity dismissed: the caller is the Convex Auth session, not a signed message
  checklist: encrypted-storage dismissed: the lock stores nothing new; it reads the existing players.userId
  checklist: key-rotation-compatibility dismissed: the lock follows the claim, not a key; rotating the Share Token leaves it as it is
- reminder link scoping: A Reminder link token reads and changes only its own Account's Reminders switch, and an unknown token reaches nothing.
  over: every public function that takes a Reminder link token, called with one Account's token while another Account exists, and with unknown tokens
  via: every Reminder link function reaches only its own Account's Reminders switch
  because: the Reminder link works without signing in and travels in every Reminder; if it reached another Account, or anything beyond the switch, one forwarded mail would expose or change other players' settings
  crossing: visitor -> store
  refuted: switchRemindersWith patched every Account with a Reminder link, not only the token's -> the oracle failed by name (2026-10-16)
  entrances: reminderLinks.status, reminderLinks.turnOff, reminderLinks.turnOn
  kinds: read, credential
  checklist: scoped-reads declared as reminder link scoping
  checklist: capability-authorization declared as reminder link scoping
  checklist: revalidated-permission dismissed: no Reminder link work is deferred; each call resolves the token inside its own transaction
  checklist: message-authenticity dismissed: the Reminder link token is a bearer credential, not a signed message
  checklist: encrypted-storage dismissed: every Reminder must carry the link again, so the token is stored readable by design, like the Share Token; it switches only Reminders
  checklist: key-rotation-compatibility dismissed: the token is never rotated (spec #140); a leaked link can do no more than switch its Account's Reminders
  checklist: redaction dismissed: status returns only whether Reminders are on, and an unknown token returns null or NOT_FOUND with nothing of any Account in it
  checklist: separation-of-duties dismissed: the link has one role, the Reminders switch of its Account
- save never replaces: Save adds every Group of the Anonymous GM to the Account and leaves the Account's own Groups exactly as they were.
  over: an Account that already owns Groups redeeming the claim code of an Anonymous GM that owns a Group
  via: adds to an Account's Groups and never replaces them
  because: signing in to keep a group must never cost an Account its existing tables (ADR-0003); a Save that replaced instead of merged would delete a GM's Groups behind a sign-in
  crossing: signed-in user -> store
  refuted: moveGroups deleted the Account's own Groups first -> the oracle failed by name (2026-10-12)
  entrances: account.finishSave
  kinds: identity
  checklist: capability-authorization dismissed: the claim code is single use, hashed and expires after ten minutes; its acceptance is covered by the account tests, not by this merge rule
  checklist: canonical-encoding dismissed: the claim code is compared by its hash and has one encoding
  checklist: identity-continuity declared as save never replaces
- no personal data to posthog: Every backend event and log sent to PostHog carries no Group name, Player name, Share Token, claim code, email, location or start time.
  over: every event and log a full journey sends: create a link, rename, save a Time and place, rotate, join, schedule, give a Session its own time and place, Save, claim, release, get and reset the Calendar feed link, and the expiry sweep
  via: sends no Group name, Player name, Share Token, claim code, email, location or start time in any event or log
  because: Next Session shares its PostHog project with Lonir and promises in the Privacy Policy to send no names or credentials; a leaked Share Token in an event would hand out a Group
  crossing: store -> egress
  refuted: toPostHogEvent added the actor's email to every event -> the oracle failed by name (2026-10-12)
  kinds: output
  checklist: redaction declared as no personal data to posthog
  checklist: destination-confinement dismissed: send posts only to the fixed PostHog EU host constant, never to a caller-supplied address
  checklist: commit-ordered-effects dismissed: track schedules send with ctx.scheduler.runAfter inside the mutation, and Convex drops what an uncommitted mutation scheduled
  checklist: circuit-breaker-policy dismissed: telemetry is fire and forget with a ten second timeout; a PostHog outage drops events and never blocks the product
  checklist: declared-target-coverage dismissed: there is one target, PostHog
- published only: Session updates, Reminders, the Calendar download and the Calendar feed never show a change before its Undo window ends.
  over: Session updates and Reminders sent for every schedule, cancel and Undo a GM makes through sessions.schedule and sessions.cancel, and every Time and place a GM saves through groups.updateSettings, and the Calendar download and a Claimed Player's Calendar feed fetched after the same changes
  via: never announces a change before its Undo window ends
  because: the Undo window promises that a mis-tap reaches nobody (#124); a mail sent before it ends tells players about a night the GM took back, and calendars that arrive later would add and remove entries for nothing
  crossing: store -> egress
  refuted: recordChange scheduled settle at once instead of after UNDO_WINDOW_MS -> the oracle failed by name (2026-10-16)
  refuted: the Reminder body read its start from the live Group time instead of published -> the oracle failed by name (2026-10-16)
  refuted: the Calendar download took each Session's live state instead of its published state -> the oracle failed by name (2026-10-16)
  refuted: the Calendar feed took each Session's live state instead of its published state -> the oracle failed by name (2026-10-16)
  kinds: output
  checklist: commit-ordered-effects declared as published only
  checklist: revalidated-permission dismissed: every send attempt rechecks the published revision, the Group, the Claim or the calendar recipient set, and the Session email or Reminders switch in its own query
  checklist: destination-confinement dismissed: Session mail goes only to PostHog's fixed EU host, and its file only to the upload URL PostHog answers with, and Reminders only to their configured Workflows webhook, never to a caller-supplied address
  checklist: redaction dismissed: each body is what the recipient's own mail needs, built at send time; it carries a Share Token only in the Share Link a Player's mail links to, and it never reaches telemetry
  checklist: circuit-breaker-policy dismissed: a failing webhook or PostHog send gets four attempts with backoff through the action retrier and is then dropped; an outage never blocks a GM's change
  checklist: declared-target-coverage dismissed: Session mail goes only through PostHog's code send, and only while PostHog's token and key are set, and Reminders have their own webhook; the oracle's title names a test for each, and both wait for the same settle
- calendar recipients: Session mail reaches only the calendar recipient set of its Group: the GM's Account and the Accounts behind its Claimed Players, and a withdrawal only an Account that left it.
  over: every send of a broadcast round for a Group with its GM, two Claimed Players, an unclaimed Player and an Account that claims only in another Group, with one Claimed Player releasing between attempts, and of the withdrawals queued by that release and by a release a re-claim undoes before it sends
  via: mails only the Group's calendar recipient set, rechecked on every attempt
  because: a Session mail carries the Group's name, the night, its location and a Share Link; sent beyond the GM and the Accounts that keep the Group it would hand a table's plans and its Player credential to strangers, and a release that still got the next retry would mail someone who just left; a withdrawal that reached an Account back in the set would take a night it keeps out of its calendar
  crossing: store -> egress
  refuted: isCalendarRecipient answered true for every Account, so a send no longer rechecked the Claim -> the oracle failed by name (2026-10-16)
  refuted: withdrawalMail stopped rechecking the calendar recipient set at send time, so a withdrawal a re-claim undid still sent -> the oracle failed by name (2026-10-16)
  kinds: output
  checklist: destination-confinement dismissed: the send goes only to PostHog's fixed EU host, its file only to the upload URL PostHog answers with, and the recipient is the Account's own stored email, never a caller-supplied address
  checklist: redaction declared as no personal data to posthog
  checklist: commit-ordered-effects declared as published only
  checklist: circuit-breaker-policy dismissed: a failing PostHog send gets four attempts with backoff through the action retrier and is then dropped; an outage never blocks a GM's change
  checklist: declared-target-coverage dismissed: the fan-out reads the whole set through calendarRecipients, bounded by the 100-Player cap, and drops only Accounts the send-time rules exclude
- deletion cancels first: Only deleting a Group removes a published Session, and before it goes it cancels each upcoming published Session in every calendar it reached: the GM's and the Accounts behind its Claimed Players.
  over: groups.remove for a Group with its GM, a Claimed Player and two upcoming published scheduled Sessions, after each received the invites
  via: cancels every upcoming published Session in each calendar it reached before the Group goes
  because: an invite puts the night into a calendar that outlives the Group (architecture invariant 5); a deletion that dropped the published rows without a cancel would leave every GM and Player with nights that will never happen, and nothing could take them out later, because the Group and its Sessions are gone
  crossing: store -> egress
  refuted: groupDeleting returned before writing the calendarCancellations row, so deleting a Group dropped its published Sessions without a cancel -> the oracle failed by name (2026-10-16)
  kinds: output
  checklist: destination-confinement dismissed: the send goes only to PostHog's fixed EU host, its file only to the upload URL PostHog answers with, and the recipient is the Account's own stored email, never a caller-supplied address
  checklist: redaction declared as no personal data to posthog
  checklist: commit-ordered-effects dismissed: groupDeleting writes the calendarCancellations row and schedules its drain inside the deleting mutation, so a deletion that rolls back queues no cancel, and one that commits always has its row
  checklist: circuit-breaker-policy dismissed: a failing PostHog send gets four attempts with backoff through the action retrier and is then dropped; an outage never blocks the deletion
  checklist: declared-target-coverage dismissed: the row freezes the whole calendar recipient set through calendarRecipients, bounded by the 100-Player cap, and every upcoming published Session; the drain queues each pair once, 200 per run, and drops only Accounts the send-time rules exclude
- feed scoping: A calendar file reached through a Share Token holds only the published Sessions of the Group behind that token's current value, and one reached through a feed token only those of the Groups its Account runs or plays in; a rotated-away, reset or unknown token reaches nothing, and the Calendar feed never shows a Share Token.
  over: the Calendar download fetched for two Groups with Sessions on the same date, through each Group's current Share Token and through a rotated-away one; and the Calendar feed fetched for two Accounts that run their own Groups and play in one shared Group, through each current feed token and through a reset one
  via: every calendar file holds only the published Sessions its own token reaches
  because: the Share Link is the only Player credential (ADR-0004) and the feed link is an Account's; a file that reached another Group's or Account's Sessions would turn one leaked link into every table's plans, one that still opened after a rotation or reset would undo the remedy for a leaked link, and a Share Token in the feed would let a leaked feed link answer as the Account's Players
  crossing: visitor -> store
  refuted: groupDownload read every Group's Sessions in the window instead of only its own Group's index range -> the oracle failed by name (2026-10-16)
  refuted: accountFeed read every Group as one the Account runs instead of only its own by_ownerId range -> the oracle failed by name (2026-10-16)
  entrances: calendar download, calendar feed
  kinds: read, credential
  checklist: scoped-reads declared as feed scoping
  checklist: capability-authorization declared as feed scoping
  checklist: revalidated-permission dismissed: no calendar work is deferred; each request resolves its Share Token or feed token inside its own query
  checklist: message-authenticity dismissed: the Share Token and the feed token are bearer credentials, not signed messages
  checklist: encrypted-storage dismissed: the GM must be able to copy the Share Link again and the Account its feed link, so both tokens are stored readable by design (ADR-0004); rotation and Reset feed link revoke them
  checklist: key-rotation-compatibility dismissed: rotating the Share Token or resetting the feed link deliberately stops the old link; no reader keeps using it
  checklist: redaction dismissed: an unknown, rotated-away or reset token gets 404 with no body, a Group's own file holds only what its Share Link already shows, and the feed links each entry to /g/<groupId> or /me instead of a Share Link
  checklist: separation-of-duties dismissed: each file has one role; whoever holds the Share Link reads the Group's published Sessions (ADR-0010), and whoever holds the feed link reads the Account's
