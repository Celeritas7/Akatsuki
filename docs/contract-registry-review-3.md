# Review 3 — Integration management acceptance

Reviewed main: `293a6f4750fa71e26ac7ca811d3e3d88a0da7806`, build R083-A3C. PRs #54–#56 confirmed merged; GitHub compare shows zero file changes between main and tested A3C head `ae05efe21570771c1b97963b5764a3ed447403fe`. Vercel reports success on reviewed main. All six final PR workflow runs below passed.

| Phase | PR | Tested head | UI / SQL runs |
| --- | --- | --- | --- |
| A3A | #54 | 76000c52e19fc0202266ee3e2cc6cf1014e0f5ee | 46286604612 / 46286604664 (64/64 UI; SQL pass) |
| A3B | #55 | 0ec9c969440a527568377144ce0d25c85c932489 | 46403715467 / 46403715504 (68/68 UI; SQL pass) |
| A3C | #56 | ae05efe21570771c1b97963b5764a3ed447403fe | 46408703809 / 46408703830 (72/72 UI; SQL pass) |

## Integrated acceptance

- A3A uses owner-scoped declarations and revision CAS; published exact-text string evidence drives range/operation/auth comparisons, with unknown when evidence is missing. Deprecated versions are not recommended. Approval target preflight is advisory; SQL still makes the authoritative registry decision.
- A3B records explicit owner observations by exact dependency/version. Success and attempt times remain distinct; older/replayed reports are denied, inactive dependencies cannot accept new reports, and absence or stale observation is not current verified health. No actual downstream reporting or grants.
- A3C reads the four existing journals via an invoker view. Historical statuses, version digest, dependency range and observation/receipt clocks come from historical records, not current state; private request notes, specifications and declarations are excluded. Latest 100 matching rows are explicitly bounded.
- Extended the combined Chromium scenario: disable an existing dependency that has several earlier health observations, verify inactive compatibility and health, preserved clocks and prior health history, unavailable report target, editor lock against history navigation, and exactly one new dependency revision event. Extended existing PostgreSQL acceptance to check that inactive reporting fails atomically and does not change the exact projected health history or attempt/success fields.
- Added a correctness and instrumentation probe at the existing 250-dependency × 250-version limit; verify all recommendations/impact rows and record the number of parses and detailed check entries. This probe is not a browser performance benchmark.

## Review finding — R3A: Bound compatibility rendering (P1 application UX, before T1)

Evidence: `js/akatsuki-contracts-view.js` `compareCandidate` (around 215) defaults to `versionEvidence(row)`, which parses the exact specification every time; `dependencyAssessment` and `dependencyRows` (around 228–254) evaluate every matching version for every declaration, including building the full `checks` array. At the supported limits, one service/contract can have 250 dependent apps and 250 versions. This produces 62,500 specification parses and per-dependency detailed check entries on each presentation pass, even when every details panel is closed. `index.html` around 1000 eagerly renders `dep.checks` for every card, and computes those rows again during view rendering (around 2777), including unrelated rerenders. For 32 KiB specs the worst-case input repeatedly parsed can approach 1.9 GiB per pass (not a measured allocation or latency). This is a source-supported workload risk for the mobile UI, not evidence of a current production outage.

Correction: cache/prepare each immutable version's evidence at most once per evaluation snapshot; preserve all complete-directory compatibility recommendations and all-app impact results. Avoid eagerly rendering every per-version check across every card; use an explicit focused details view or bounded expandable presentation, preserving ability to inspect every check and not silently truncating the evidence. Keep account/service/refresh invalidation correct. Test the full supported 250 × 250 boundary, including missing/invalid evidence and numerically ordered recommendations; test a bounded mobile DOM and user ability to inspect detailed checks. No new migration, dependency, cache infrastructure, pagination of database reads, or changes to service authorization.

Necessity: the workload grows quadratically within already supported limits; addressing it in the existing UI avoids sluggish rendering before real integrations. It is a small application-first correction, not a new feature. Do R3A as one PR, then Review 3 correction closure. Proceed to T1 after acceptance. Do not implement R3A in this review PR.

## Other limitations (not new correction phases)

The health freshness display uses device time with a 24-hour threshold and pauses its minute tick while an editor is open, as documented in A3B. A report is explicitly historical/owner-reported, not verified current service status. Long-session clock/freshness UX and physical device checks can be exercised during T4; no automated reporting or notification project is necessary now. A3C has no historical registration events or complete older-history browsing; these were deliberate scope boundaries. Actual authenticated API, advisor checks and real service identity/authorization remain gated. No separate correction is proposed solely to add features not yet required.

## Disposition

Review 3 is a bounded review PR: tests and documentation only, no product implementation, migration, or version change. Final exact-head test results must be recorded in its PR description. Core isolated integration behavior is accepted subject to final CI; R3A correction and closure remain pending. Actual service integration pilot, real Supabase Auth/PostgREST, production migration/activation and physical-device acceptance remain separate gates. No PC recovery or unrelated PR changes. Production activation remains NO-GO. Manual merge only.
