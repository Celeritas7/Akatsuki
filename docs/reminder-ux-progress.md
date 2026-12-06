# Reminder UX and navigation performance — work progress

## Scope and current status

This workstream follows the user's Weekly Focus A1 live acceptance report: reminder creation, delivery, acknowledgment and cross-app history synchronization worked, while Akatsuki navigation sometimes became slow or stuck and reminder management required too many steps. The reported successful reminder behavior must be preserved.

The work is limited to three implementation phases. UX1 is merged in PR **#73**. UX2 is merged in PR **#74** at `3126bd82d5e26c7d351588df04f0e151de87b263` (139/139 tests and both exact-head workflows passed). UX3 is being implemented in build **R085-R3A-UX3**. Mandatory exact-head GitHub Actions results and merge readiness are recorded in each PR; the branch must stop for the user's manual merge. Repository and simulated browser results do not establish physical-device acceptance or production activation. Progress checkpoint: **7 December 2026 JST**.

### Verified development baseline

| Repository / change | Status | Exact PR head | Merge commit |
| --- | --- | --- | --- |
| Akatsuki PR [#72](https://github.com/Celeritas7/Akatsuki/pull/72), compact Weekly Focus reminder editor | Merged; included in current Akatsuki main | `898909468e51e5c789f13059a936f95cd6e20d06` | `a13dcb7df4120691b45a98bf51d540adb717db5c` |
| Weekly_focus PR [#117](https://github.com/Celeritas7/Weekly_focus/pull/117), compact editor opt-in and confirmed checklist status (v197) | Merged | `b41bfb66b2b5345de0d25f500f2630fe5ee2376e` | `6263a4b2ff915c216634c6a78a0ecd6853ac39e2` |
| Akatsuki PR [#73](https://github.com/Celeritas7/Akatsuki/pull/73), responsive navigation | Merged; exact-head UI and registry SQL checks passed | `50d5d4ae88e96e87a40883e7fd5d288c9fc716e9` | `d8db1fdf512f288bf440ce916df190a35192a3da` |

The UX2 baseline is `d8db1fdf512f288bf440ce916df190a35192a3da`, following the earlier Batch 6 checkpoint at `fc1e57bbf6d29b8f09909710b27ecbe15ddf677b` and PR #72's compact editor. PR #73's mandatory checks were verified on its exact head: [UI regression run 47664846566](https://github.com/Celeritas7/Akatsuki/actions/runs/47664846566) and [registry SQL run 47664846584](https://github.com/Celeritas7/Akatsuki/actions/runs/47664846584). These are repository facts; deployed versions and shared assets still require separate verification.

## Finite implementation plan

| Phase | Deliverable | Acceptance boundary | Status |
| --- | --- | --- | --- |
| **UX1 — Responsive navigation** | Investigate Today, Reminders, Channel, Board, Standing, Hub and Contracts; coordinate overlapping summary requests; bound slow reads; avoid hidden-section transformations and display refresh work; extend existing regression coverage. | Repeat section changes remain responsive with held, failed and offline reads; stale account results cannot publish; navigation does not create reminders or add unintended writes. | Merged in PR #73 after review and both successful exact-head checks. |
| **UX2 — Direct reminder browsing** | Clickable summary cards and direct lists for Upcoming, Due, Snoozed, Paused and Completed; Completed today opens actual completed occurrences; search and filters for source application, category, date and status; readable source names; reminder settings separate from the list. | Category and status counts match the displayed scope; completed history remains accessible; bounded reads do not silently present incomplete totals; lists avoid unnecessary nested dialogs and scrolling. | Merged in PR #74; both exact-head checks passed. |
| **UX3 — Consistent editing and device acceptance** | Reuse the compact shared scheduling interface for applicable Akatsuki actions; clear edit, reschedule and cancellation controls; consistent Reminder terminology; preserve shortcuts, saving progress, save confirmation and explicit retry. Close the UX work through existing Batch 6D device acceptance. | Desktop, Android and iPad navigation; repeated section switching; slow/offline recovery; same designated reminder across devices; correct history and source-task relationships; account switching, refresh and sign-out; no duplicate reminders. | Repository candidate; mandatory exact-head checks and manual merge required. Physical checks remain pending. |

UX3's device checks belong to Batch 6D; they do not introduce another infrastructure or release phase. Push notifications are tested only if explicitly enabled. Tests must preserve native application data.

## Investigation findings

### Navigation and request coordination

An isolated reproduction against the existing component logic, with reminder reads held pending, measured **20 alternating Today/Reminders selections causing 40 concurrent query reads and 41 state updates**. Each selection starts a summary load; each load reads active task status and today's completed occurrence count. Request-generation checks prevent an old response from winning, but do not prevent the overlapping requests from being dispatched.

The same investigation found that the main render calculation performs Hub transformations while other sections are selected. A fixture containing **250 applications and 300 health findings** still incurs those mappings in a hidden Hub. Display timers also request refresh work while the document is hidden.

These observations establish unnecessary work and request amplification. They do **not** prove a universal JavaScript freeze or establish every cause of the user's observed tab lockup. Existing event wiring, background activity and Contracts navigation guards must be assessed in their actual lifecycle; a deliberate unsaved-work guard is not a performance defect.

UX1 implementation:

- Coalesce matching in-flight reminder summary loads and cancel superseded reads.
- Bound summary reads with a 15-second timeout and keep navigation independent of completion.
- Revalidate on entering Today or Reminders, including after a source-app action or local-day rollover. Do not suppress navigation reads with a time-based cache: source apps and the due-reminder overlay can change history independently of the editor.
- Keep a verified snapshot visible during refresh with an explicit refreshing label; clear it after a failed or offline read so old data is not represented as current confirmation.
- Retire a read started before an editor closed or a due-reminder action succeeded. The shared overlay's optional success notification is account guarded and isolated from write-error handling; host callback failures cannot make a confirmed action retryable.
- Skip Hub data transformations when Hub is not selected.
- Pause display timers while the document is hidden and refresh appropriately when visible again.

The new isolated regression reproduces the same 20 rapid selections with **one shared pair of reads**, preserving the owner filters and allowing section navigation before either response resolves. Hidden sections no longer project Hub lists; actual location recording remains unchanged.

Independent review found that a short navigation cache could hide source/overlay changes, and that a pending pre-action read could still return after Done. The candidate removes time-based reuse and adds the guarded success notification above. Regression coverage now exercises both cases, late old responses, failed writes, retired accounts, duplicate clicks and callback failures. No blocking review finding remains.

### Reminder workflow

At the UX1 baseline, Today and Reminders shared the same summary workspace in `index.html`. Cards were plain sections, each active group showed at most five items, and the Reminders view directed the user to a separate Broadcasts panel. Completed today was a count-only query, so it could not open the completed records. Application identifiers such as `wf` displayed without a readable name mapping.

The existing shared panel also starts broad sequential reads for active occurrences, conditions, places and areas before displaying an editor. Folder transitions repeat those reads, and opening a source task first begins a landing render that may already dispatch a query before it is superseded. These are follow-up opportunities within UX2/UX3, subject to focused regression verification.

Completed history must be read as **occurrences** from the existing broadcast data. A recurring task may already have an active next occurrence while a previous occurrence is completed; filtering only the current task-status view for `done` would lose that history. Preserve the distinction between current task status, completed/closed occurrences and the action event log. Completed today continues to use this device's local calendar-day bounds.

### UX2 implementation and read boundaries

- Today's summary cards are keyboard-accessible buttons. Each opens its corresponding inline reminder view. Completed today applies this device's local calendar-day bounds to the actual completed occurrences.
- Reminders has direct Upcoming, Due, Snoozed, Paused, Waiting for conditions, Waiting for arrival and Completed views. Search matches titles; filters cover originating application, category and applicable dates. Readable names such as Weekly Focus and Roadmap Advanced are presentation only; source keys and source-task relationships remain intact.
- Completed defaults to the last 30 calendar days. Date controls and Clear filters make older history accessible. It reads saved occurrences with their owner-qualified linked task, stable completion-time/ID ordering, exact counts and 25-row server pages. The originating app comes from the task, never the acknowledging app.
- Active views apply status, application, literal title and applicable date filters before the existing 500-row bound. Owner-qualified occurrence metadata is read in sequential groups of at most 40 IDs. Category filtering and 25-row pages apply only after the full bounded scope is verified. A larger or truncated scope asks the user to narrow the application, title or date instead of presenting partial totals.
- Waiting-for-arrival uses the rule task and General category without reusing a previous completed occurrence's time or category. Paused and conditional views do not promise an old clock time. Date controls are disabled for these views.
- The list has its own cancellable read, with the existing 15-second deadline pattern. Typing is debounced by 250 ms. Filter changes, section departure, offline events, sign-out and account replacement retire prior results. Identical in-flight refreshes coalesce. A page invalidated by a concurrent count change returns to page one once. Reminders does not also load the Today summary.
- Reminder settings opens directly with preference and device-metadata reads. Opening does not save preferences, request notification permission, subscribe a device, send a push test or load reminder schedules/history. Failed or unverifiable reads expose retry, not an assumed saved preference. Existing deliberate save and notification actions retain account/render guards and pending-action locks.
- The existing editor remains available through **New reminder (General)** and **Edit schedules**. Direct row editing/rescheduling/cancellation and broader terminology cleanup remain UX3. The PR #72 / Weekly Focus PR #117 compact editor, scheduling RPCs and recurrence/source relationships remain covered by the historical suite.

UX2 adds no SQL migration, database object, RPC, hosted service, dependency or permission change. It does not register or activate a production contract or integration.

## Shared behavior to preserve

- PR #72's compact editor has explicit host opt-in. `source_app = wf` alone is insufficient because Roadmap mirrors share that identifier. Preserve historical callers until they explicitly adopt the compact behavior.
- Weekly Focus source identity remains `source_app = wf` and `source_task_id = JSON.stringify([board, item, subtask])`. Readable names are presentation only. Never match or recreate source relationships from titles.
- Reminder completion does not complete the originating Weekly Focus checklist item. Preserve completed occurrence and action history when stopping future reminders.
- Keep the existing scheduling and management RPCs, recurrence/location behavior, per-form request ID across retries and expected-occurrence checks. A pending or already-submitted form must not dispatch a duplicate write.
- Preserve account, board and request-generation guards; retire old editors and snapshots on account changes; reject unexpected owner rows. Do not persist confirmed reminder status locally or fall back to another account's client.
- Retain quick time shortcuts, accessible date/time controls, visible saving progress, successful-save confirmation and form values after failure. Network recovery requires explicit retry where a write has failed or its outcome is uncertain.
- Use Reminder terminology in the user-facing workflow while retaining existing database and API identifiers. Keep settings accessible separately from browsing and editing reminders.

## Verification and review

Reuse the current Node, DOM and browser suites and their existing pinned dependencies. In particular, preserve coverage in `tests/today-navigation.test.cjs`, `tests/account-isolation.test.cjs`, `tests/broadcast-dom.test.mjs` and `tests/cross-device-reminders-browser.test.cjs`, along with the existing Contracts and cross-application security regressions.

Add focused cases for overlapping navigation, a held read, timeout/error/offline recovery, explicit refresh, local-day rollover and account retirement. Later phases extend the same suites for real completed occurrence lists, filters, source identity and applicable editing actions. Simulated viewport checks should cover desktop, phone and tablet layouts; they must be reported as simulated browser evidence.

UX1 adds `tests/navigation-performance.test.cjs` and `tests/navigation-performance-browser.test.cjs`, and extends the existing account-isolation overlay tests. The browser case uses the real application runtime at 1200, 390 and 820 CSS-pixel widths with held Hub/registry/reminder reads, offline/error recovery and account replacement; every network request is intercepted or blocked. Local Chromium startup is restricted in the development runner, so the browser case and the complete historical suite must pass through the existing GitHub Actions workflow before merge. The local non-browser and reminder DOM suites pass; the approved B6A package still verifies to its original hash.

UX2 adds `tests/reminder-browsing.test.cjs` and `tests/reminder-browsing-browser.test.cjs`, extends the existing navigation coordinator and reminder DOM tests, and adapts the existing Contracts/navigation browser cases to the new direct list. Focused data coverage checks occurrence history, recurrence, owner/link validation, dates including DST, literal search punctuation, counts/pages, bounded metadata reads, safe source links and cancellation between batches. Coordinator coverage checks debounce, timeout, section/account retirement, detached filters, failed refresh, page-count recovery and visibility/offline behavior. The isolated browser cases cover 320, 390, 820 and 1200 CSS-pixel widths, card routing, history and filters, separate settings reads and zero writes while browsing. These viewport checks are not physical Android or iPad acceptance.

Before each manual merge, record the exact PR head and confirm both mandatory Akatsuki workflows: **Akatsuki UI regression** and **Akatsuki registry lifecycle SQL**. Independent review must resolve material findings. A green repository check does not replace live Auth/owner isolation tests, hosted database acceptance, actual deployment verification or physical-device acceptance.

## UX3 direct actions

- Active rows offer Edit reminder, Reschedule (timed occurrences only) and Cancel reminder. Completed occurrences remain read-only.
- Exact owner, task identity and current occurrence/rule are verified before showing an editor; re-read and compare the saved revision before dispatch. Existing RPCs retain their own owner/state checks. The legacy RPCs do not provide an atomic expected-revision argument for edits on the same occurrence; the pre-submit read detects already-observed conflicts but cannot eliminate a simultaneous same-row edit between read and write.
- The Akatsuki host opts into the shared compact editor. New/direct editing avoids the legacy all-schedules and all-conditions fetch; location options load in parallel with a bounded read. Legacy source-host opt-in behavior is unchanged.
- Cancellation explicitly confirms the actual target and checks the saved cancelled state, with refresh required if the result is ambiguous. Cancelling an occurrence generated by an arrival rule does not cancel the separate rule.
- Retain all history, source task identities, existing SQL/RPCs, account guards and activation restrictions. No physical-device or hosted acceptance is claimed by repository changes.

## Existing Batch 6 progress and production restrictions

| Batch | Current evidence and remaining gate |
| --- | --- |
| **6B — Controlled registry installation** | The user reports the approved package was executed successfully once in General_apps (`wylxvmkcrexwfpjpbhyy`), with subsequent read-only state verification. Do not repeat the installation. Package `sql/release/akatsuki-contract-registry-b6a.sql`: 79,341 bytes; approved SHA-256 `80b39a3a7f0bc6b2149f661c8a8dbed5a77394adbc116c163993210f3df4e1a6`. The installation report and repository tests are not hosted acceptance. |
| **6C — Hosted security acceptance** | Incomplete. Catalog/privilege checks and database role simulation remain distinct from real Supabase Auth, current-account identity, REST/RPC, authenticated owner and second-account acceptance. Obtain separate explicit approval before hosted test writes or test-account modifications, including any cleanup requiring writes. |
| **6D — Physical-device acceptance** | Pending. Include this workstream's desktop, Android and iPad checks alongside deployed/shared-asset verification and the same designated reminder's schedule, snooze, completion, offline retry and account lifecycle checks. Preserve native data. |
| **6E — Activation and rollout** | **NO-GO** pending required hosted and physical acceptance and explicit production activation approval. This UX work does not authorize registration or activation of production contracts, integrations or independent services. |

No additional expenditure, PC/WSL/Docker setup, hosting services, production database modifications, migration-ledger repair, permission changes or unrelated security redesign is authorized by this workstream. Preserve privileged `service_role` grants, backups and existing protections. Keep unrelated Akatsuki PRs **#8, #36 and #37** untouched.

Deferred work remains deferred: optional Solitro shared API activation, Shared Vocabulary lex-v1, new Setu integrations, Weekly Focus revision-writer activation, legacy reminder migration and PC-based recovery/backup infrastructure expansion.
