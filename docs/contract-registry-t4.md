# T4 — Cross-device acceptance (isolated Chromium)

## Baseline and scope

T3 PR #63 merged; main `f69312cf825205d3f0ab5919480df0ddb893716b` equals its tested head `9c311beac79a26ea51edfe79d3a412a1c54d047c` (zero changed files). Build R085-R3A. The original T3 UI suite passed 89/89 and registry SQL passed; Vercel preview hit the external build-rate limit. No new application features, migration, hosted write, permission change, service activation, PC recovery or source-repository change is part of this phase.

Extend the existing T1/T3 synthetic backend as a test helper shared by all three tests. The T4 browser journey runs actual Akatsuki index, Today, reminder feed and panel scripts, plus the pinned Chatak source handler in a small fixture shell. Separate Chromium contexts have mobile 320/390px and desktop 1200px viewports, Japan timezone, isolated origin storage, fixed test clocks and no external network. Service workers are blocked. Fixture Auth events, transport, owner isolation, save transaction behavior and time advance are simulated; neither real hosted Auth/RLS/R074 concurrency nor full native Chatak UI is asserted.

## Automated acceptance

- Open source reminder without write; actual browser offline event with fixture transport rejection retains the unsaved editor; explicit retry after reconnect. Committed-but-lost acknowledgement and exact same form request ID return one occurrence. No automatic replay queue is introduced.
- Desktop Today reads the scheduled reminder through the actual summary code. Refresh/focus sees the due occurrence. Snooze in Akatsuki, reopen mobile source with same snoozed occurrence; after its next due time Done in Akatsuki and reopen source with terminal result. Native price/expense fixture unchanged and no new occurrence. Completed-today counter uses the device calendar day.
- Actual Hub same-owner token refresh preserves the active reminder draft; account replacement removes the old editor. A delayed old-owner feed cannot populate the new account. A delayed committed Done acknowledgement cannot clear the next owner's alarm. Stale detached Save/Done controls are inert; sign-out clears panel, alarm, private summary and scroll lock. Same-owner refresh does not reset the draft.
- T1 and T3 retain their existing source handler assertions and strict synthetic owner fixture. T2 retains its implementation-backed isolated service pilot. Existing UI and disposable registry SQL remain required on exact final head.

## Remaining real-device acceptance checklist

These checks are **pending**, not executed by CI. Before any hosted test write obtain separate owner approval for the specific account and synthetic reminder, use an authorized test account/device, keep existing native data intact, and avoid changing real reminders. Do not perform cross-account tests with an uncorrected wrapper.

| Gate | Needed evidence |
| --- | --- |
| A | Actual phone/iPad PWA cold open and desktop browser open, deployed shared assets, same authorized owner, explicit schedule/readback; verify no clipping with mobile keyboard and safe-area changes. |
| B | Snooze on second device, reopen original source and confirm same occurrence/status; complete only a designated test reminder; verify native price/expense/checklist unchanged, no duplicates. |
| C | Temporarily disconnect/reconnect, confirm failure is visible, no implicit replay or false success, and reconcile an uncertain acknowledgement before a fresh save. |
| D | After source lifecycle corrections, authorized account replacement and sign-out while feed/editor requests are pending; no old content/actions; same-owner refresh continuity. Verify actual service-side RLS/RPC separately. |
| E | Push/background notification behavior only where the user explicitly enables it; no unsolicited subscription changes or delivery claim. Check reported health freshness against device clock and distinguish owner reports from actual service health. |

## Open source-account acceptance blocker

T1/T3 identified unguarded external reminder lifecycles in Chatak, Cost, Weekly Focus and Roadmap Advanced. This T4 test deliberately exercises Akatsuki's actual guarded account lifecycle; it does not correct or certify the source apps' account-transition handling. Before any live cross-account rollout, Review 4 should record bounded correction tasks for those four wrappers and verify them on exact source commits, including pinned auth context and stale read/action guards, without changing unrelated native logic. Do not expand scope to new apps, shared permission resets or recovery infrastructure. Live Solitro API and Shared Vocabulary remain deferred. Production activation remains **NO-GO**. Isolated browser acceptance is complete only after exact-head CI; physical-device sign-off remains pending. Manual merge only.
