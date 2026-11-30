# T1 — Chatak and Cost source-app integration verification

## Scope and verified source baselines

Review/test-only phase after merged Review 3 closure (#60); Akatsuki main `f2c77395fb27ffc1ff1367a4a9d9c8c025049173`, build R085-R3A. The existing shared reminder engine and contract registry are separate systems. No registry records, deployments, permissions, live RPCs, or native app data are changed.

| Repository | Inspected main | Source evidence |
| --- | --- | --- |
| Akatsuki | `f2c77395fb27ffc1ff1367a4a9d9c8c025049173` | `docs/shared-tasks-phase-5.md`, `js/akatsuki-broadcast-panel.js`, `js/akatsuki-broadcast.js`, `js/akatsuki-tasks.js`, R068/R069/R074 and existing regression tests |
| Chatak | `f8826d7f799de16ce0e9474cba4a0f6a7f8aeb4a` | `index.html:397–400,5290–5299`, `js/chatak-api.js:15–23` |
| Cost_management | `f0c03e7e1095b06fd2910ac8145f069214c91172` | `index.html:27–32`, `js/app.jsx:6–11,7324–7337,7507,9337–9357` |

All three checked-in default configurations identify the same Supabase project host. This is configuration evidence only; it does not prove actual signed-in user identity, live permissions, override configuration, or deployed asset availability. No keys or account data are copied into the tests.

- Chatak exposes the reminder control only with ready live data and a session. Its product ID is carried from the live watchlist (`adapt` assigns `id:w.id`), seed `product:<id>`, source `chatak`, type `check`, category `shopping`. Its existing native price notifier is distinct.
- Cost uses the recurring template ID, seed `recurring:<id>`, source `cost`, type `check`, category `expenses`. Button propagation is stopped so opening a reminder does not open the expense editor. The seed explicitly warns that completing the reminder does not create an expense. Native monthly expense frequency is not a reminder repeat interval.
- Both load the existing shared editor and feed scripts from Akatsuki Pages; Chatak passes its own API client, Cost its own app client. The editor reads by source app and stable source ID before offering a save; the shared R074 contract uses owner-scoped identity and expected occurrence ID. Done and Snooze operate on the shared occurrence; native records are not updated by these RPCs.
- Existing Chatak purchase-request/Cost purchase-reply registration SQL is a separate legacy stream contract. No changes to it, price alerts, expense templates, purchase recording, or legacy reminder migration are needed for this verification.

## Isolated acceptance added

`tests/fixtures/t1-source-entrypoints.json` records the exact two source handler excerpts and pinned source commits (not a full copy of either app). `tests/source-app-integration.test.cjs` executes those excerpts and the actual current shared editor/feed scripts in two separate DOM origins with a strict synthetic shared-backend contract. It checks demo visibility, no save on opening, distinct namespaced IDs for the same native ID, one-off reminder defaults, same request-key retry following lost acknowledgement, cross-origin snooze/Done, reopening and terminal status, fixture owner separation and failed status reads without unsafe create. Native fixture state remains unchanged and unknown reads/mutations fail. This verifies source wiring and shared client behavior, not actual server execution or full native-app rendering. The existing SQL CI covers the contract registry only; the historical R074 rollout evidence in Phase 5 documents prior database regressions but is not a fresh hosted R074 test.

## Existing source lifecycle gap — live acceptance remains NO-GO

Source review found both apps start `AkatsukiBroadcast` with a mutable session client but without Akatsuki's existing `owner` and `isCurrent` guards or an account-bound stop/restart path (Chatak `js/chatak-api.js:23`; Cost `js/app.jsx:11`). Chatak's cached `_taskPanel` has no unmount/reset in `signOutLive` or component teardown; Cost's recurring panel unmounts on component teardown, but a direct account replacement is not explicitly bound to an owner guard. A delayed response or previously rendered overlay could therefore survive an account transition; RLS is necessary but does not itself clear client UI. This is a source-supported client lifecycle risk, not evidence of a live incident or server authorization bypass. The test fixture deliberately fixes each client's owner and does not claim the current source wrappers pass account-transition acceptance.

Before live cross-account use, a narrowly scoped source-lifecycle correction must bind/remount panels and feeds to the current authenticated owner, invalidate stale responses/actions on logout/replacement, and test transitions with real source lifecycles. The two source repositories are not modified in this review PR; use the existing integration/security gates for that work, not a new infrastructure project. Report separately from physical-device acceptance, shared script delivery and actual authenticated API verification. T2 can be prepared in isolation but must not activate production or claim this gap is closed. No production Supabase writes, PC recovery, unrelated PRs or other app rollout.

## Disposition

T1 repository verification is ready for review subject to exact-head automated checks. No app build bump: tests and evidence only. Live cross-device and cross-account acceptance remain gated. Manual merge only.
