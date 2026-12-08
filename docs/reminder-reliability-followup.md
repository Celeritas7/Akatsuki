# Reminder reliability follow-up

Review date: 9 December 2026 (Asia/Tokyo). Final baseline: main
`9126618170f01c870c2fa1a60174d8b0bec27301`, after PRs #81 and #82. Build:
`R085-R3A-RR5`. The review began after PR #80, but main advanced before any
branch write. The completed native reconnect tests and native timed retry
correction were incorporated before preparing this follow-up. Batch 6 stays
closed.

## Evidence and scope

The review reused PRs #75–79, `docs/reminder-ux-progress.md`, the Batch 6
closeout, existing action/account/cross-device tests, and the native reconnect
and reconciliation work in PRs #81–82. The complete final baseline tree was
verified against GitHub tree `d846cdd8b4e448063166db77ec51f8145cad7b66`.

The accepted physical checks already cover Windows/Android/iPad navigation,
scrolling, editor responsiveness, replacement-reminder completion, and iPad
offline cold-start recovery. Draft retention and explicit saving after
reconnection were not physically qualified. Lack of that qualification did not
establish an absent feature: the ordinary reconnect path already retains the
open editor and requires an explicit save.

This follow-up preserves the existing UI, records, permissions, and SQL
contracts. Its executable tests use synthetic clients and local browser
fixtures. It adds no hosted SQL, offline queue, persistent draft store,
integration, service, or expenditure. The protected replacement reminder and
the completed registry registration are outside the mutation scope.

## Original reminder disappearance

The retained checkpoint records that **B6D Device Test** disappeared, its cause
remained unresolved, and no recoverable copy was found. Existing backups did
not cover the relevant reminder task, occurrence, status, and event tables.
The available checkpoint does not provide the original record ID or a
complete incident-level save/deletion trace. The replacement's later
successful completion is separate evidence and does not explain or repair
the original disappearance.

The current review found these existing behaviors:

| Path | Record behavior |
| --- | --- |
| Done / Skip | Update the occurrence's state; retain the closed occurrence. Recurrence creates the next occurrence. |
| Cancel / legacy `delete` action | Set `state='cancelled'`; do not physically delete the occurrence. |
| Source-task conversion | Move references to a stable task and remove a provisional identity; this is distinct from ordinary native snooze. |
| Reminder lists | Filter by status, search, source, category, and dates. Completed defaults to the last 30 local calendar days. |
| Read failure / disconnection | Clear the displayed snapshot and show unavailable status, without deleting rows. |
| Account change | Retire the old account's snapshots, editor, and callbacks. Same-owner token refresh retains the editor. |

Sources: `sql/akatsuki_broadcast_R054.sql`, `sql/akatsuki_broadcast_R064.sql`,
`sql/akatsuki_broadcast_R065.sql`, `sql/akatsuki_tasks_R068.sql`,
`sql/akatsuki_task_history_R069.sql`, `sql/akatsuki_app_tasks_R074.sql`,
`js/akatsuki-reminders.js`, and `index.html`. No normal reminder expiry/purge
route was found in the reviewed source. The history triggers do not provide a
general physical-delete audit trail. These facts do not identify the original
incident's cause.

A direct catalog SELECT inside a read-only transaction confirmed that the
installed create/save functions retain the request-ID behavior described
below, and that the installed management cancel updates state. No application
RPC was invoked. In particular, `akatsuki_broadcast_feed` calls
`akatsuki_conditions_sweep(auth.uid())` and can auto-snooze expired conditions;
opening the live application is therefore unsuitable for a no-hosted-writes
test, even when the intent is only to inspect it.

**Disposition: historical cause and recovery remain unresolved.** Neither of
the client defects below establishes that an already saved reminder was
physically deleted.

## Confirmed defect 1: worker replacement discarded the active editor

The original `index.html` bootstrap reloaded an already controlled document on
every service-worker `controllerchange`. The editor's fields and retry ID live
in that document. A real local worker replacement removed an unsaved editor;
the same handler could also interrupt an in-flight save. An ordinary
offline/online transition retained the draft in the same reproduction.

The fix removes the automatic reload. The worker can activate while the open
document keeps its loaded code and state; the next user navigation obtains
the current application. The existing offline cold-start recovery page and
its explicit/online retry remain unchanged. There is no new UI or coupling
between the bootstrap and private editor internals.

This applies after a page loads the corrected bootstrap. An already-open tab
running an older build still has its older event handler until navigation.
Intentional closing, reload, browser termination, or account replacement is
not a new persistent-draft guarantee.

## Reused RR4 correction and remaining save-mode gaps

Request-ID creation routines return the existing occurrence when that ID
already exists. A create can commit even when its acknowledgement is lost;
retrying changed details then returns the original reminder. The original
client could display `Reminder saved` with a schedule that was not stored.

**PR #82 already corrects native timed creation.** It reads back the exact
owner/request/occurrence and checks saved details before confirming a retry,
and blocks switching an unconfirmed timed creation to a different write mode.
That implementation and its complete browser regression are preserved. This
follow-up does not replace its authoritative readback with a stricter payload
lock or repeat the completed native fix.

Conditioned and source-task creation still had the same uncertain-retry gap
on the RR4 baseline. New arrival rules have no request-ID deduplication at
all, so an uncertain repeated create can add a second rule. These remaining
paths were reproduced against the real panel with isolated transport matching
the existing SQL contracts. They are not evidence of the B6D incident's cause.

The correction binds an uncertain save in those remaining paths to its exact
operation and submitted payload. A supported identical retry retains the same
request identity.
Changed details or a changed save mode stop before another RPC, preserve the
current draft, and explain that the earlier result must be checked. Guidance
offers restoration of the original details or copying the current draft before
intentional close/refresh. A known offline attempt stops before dispatch in
both native and source-task editors, so those drafts remain editable after
reconnection. A definite
first-attempt transactional rejection permits correction. Once an earlier
attempt is uncertain, a later rejection cannot erase that uncertainty.

Repeating an uncertain arrival creation stops before another RPC and directs
the user to check the earlier result. Switching a pending conditioned or
arrival save to native timed creation also stops before dispatch, without
retiring the original retry context. Existing native readback, edit preflight,
stale-target, and account checks remain in place. No SQL or permission change
is required.

The definite-rejection classification follows the reminder SQL's raised errors,
[PostgREST transaction rollback](https://docs.postgrest.org/en/v13/references/transactions.html#transaction-end),
and [PostgreSQL SQLSTATE definitions](https://www.postgresql.org/docs/17/errcodes-appendix.html).
Connection failures and unknown completion are deliberately not classified as
proof that an earlier save failed.

## Validation and remaining device checks

Local validation on the RR5 candidate passed all 161 Node/browser regressions
with zero failures or skips. The 13 focused save/direct-action cases passed
again after the final reconciliation wording update, and the existing
broadcast DOM suite passed. Independent source review found no blocking
integration issue. Hosted-record writes were not used for any of these checks.

The native reconnect test from PR #81 and reconciliation test from PR #82
are retained unchanged. PR #81 uses the actual host
runtime at 390, 820, and 1200 CSS-pixel widths and checks title/message/date/
repeat retention, zero offline dispatch, zero automatic save on reconnect,
explicit same-key retry, and exactly one synthetic task/occurrence/list entry.
At 390 CSS pixels, RR4 also verifies changed details, owner-scoped saved-record readback, failed
verification, mode-change rejection, and correction after a rejected create.

The worker regression uses the actual bootstrap, panel, and service worker
with local assets. It verifies an update with an unsaved draft, another update
while a save is held, no replay or replaced request ID, and adoption of the
new build only after explicit navigation. It passes with the fix; restoring
only the original bootstrap makes it fail on the forced navigation.

The added save regressions exercise the remaining modes' uncertain results,
exact retries, changed payloads/modes, definite rejection, and sticky
uncertainty against the real panel, including negative controls on RR4.
Existing account, direct-edit, cross-device, browsing, and offline
cold-start regressions remain required. Both repository CI jobs must pass on
the final PR head: `ui-regression` and `registry-lifecycle-sql`. The latter
uses its existing disposable PostgreSQL service, not the hosted project.

Group any remaining physical acceptance into one session across the intended
Windows, Android, and iPad browsers: fill an editor; disconnect; attempt save;
verify the warning and retained fields; reconnect without navigation; verify
no automatic save; explicitly save and inspect exactly one result. Include a
worker update while a draft or save is open. Use an isolated synthetic fixture
throughout the present no-hosted-writes scope. No repeated navigation,
scrolling, replacement completion, or live database fixture is required.

Physical-device execution and live post-reconnection saving are not claimed
by the automated results. No merge or production deployment is part of this
follow-up; review the new PR and its exact-head evidence first.
