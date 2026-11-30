# Review 3 — Correction closure

## Scope and baseline

Review only; build remains R085-R3A. R3A PR #59 is merged. Main `27984ca3304d2bbef823c0538a7dc0cc15af3bd1` has zero changed files relative to tested R3A head `9380012e4c648b5bc2288c70a5f0b1042bd8c2a0` (GitHub compare). PR #59 UI run 46414635237 passed 84/84 tests, reminder DOM and SQL run 46414635071 passed; Vercel passed. Merged main UI run 46415140253 independently passed 84/84 and reminder DOM; SQL run 46415140311, Pages build/deploy/status and Vercel succeeded. The original finding is [Review 3](contract-registry-review-3.md), implementation details are in [R3A](contract-registry-r3a.md).

## Reinspection

- Each accepted service read prepares private version evidence once. Summaries contain no eager per-version detail array; one focused dependency at most exposes all matching checks. Numeric version ordering, compatible-before-degraded precedence, range boundaries, authentication mode, operation requirements and missing evidence remain explicit.
- The 250 × 250 comparison workload is still evaluated for correctness on snapshot creation. Search filters prepared summaries, not the active dependency directory used by version impact. Focused checks reuse evidence. Impact recalculates against at most 250 dependencies for the selected target; no global or cross-account cache.
- Accepted responses are gated by account/owner, tab, service and epoch. Loading, service changes, refresh, account changes and tab/view transitions discard the snapshot; editor entry and search close details. Existing read/write and pending-editor guards remain unchanged.
- R3A changes presentation only. Dependency declarations, access requests, immutable exact specifications, owner observations and activity history still use their existing registry APIs and database controls. No actual service access is granted by registry metadata. G0-N7B and prior reminder/location features remain in the regression suite.

## Closure verification

Add a deterministic, independent expected-verdict oracle for every one of 62,500 checks at the supported directory boundary, with shuffled numeric versions, mixed ranges/auth/operation requirements, malformed declarations and deprecated versions. Use 250 exact 32 KiB synthetic specification texts. Assert precisely 250 JSON parses (8,192,000 bytes), no eager detailed arrays in summaries, correct recommendations, access to every detailed check and complete impact for several selected versions. All presentation actions reuse the original prepared evidence.

Extend the real Chromium fixture at 320px to verify focus closure on search, impact independent of even zero matching cards, no additional registry dependency/version reads from presentation actions, replacement of a newly deprecated version on refresh, full deprecated-version impact and reset on service reselection. Verify no writes during that journey. R3A account/epoch, editor and prior combined health/history regressions continue to run. Existing disposable SQL acceptance is unchanged and required.

## Disposition

No additional correction phase is proposed by source reinspection. Subject to exact-head CI and manual merge, close R3A and proceed to **T1 — Chatak and Cost integration verification**. These tests are workload/correctness and viewport regressions, not measured physical-device latency or actual service calls. Real Auth/PostgREST, advisor, service integration, physical-device acceptance, and production installation/activation remain separately gated. No new migration, production code/build change, permission change, live Supabase operation or PC recovery. Production NO-GO. Manual merge only.
