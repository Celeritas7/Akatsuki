# SEC3 — Corrected source-app cross-account and cross-application regression

Baseline: Akatsuki SEC2-F1 #67 merged at `11e03b3b7a77f72fab3dbdc11c6b351657e6115b`; both final-head workflows passed. No application version change. The standalone SEC2-F1 release correction still requires approved migration packaging during Batch 6.

| Source app | SEC1 merged PR | Current pin |
|---|---|---|
| Chatak | #22 | 79a15804fd0985d3f65c1a401026d5ff1e9366db |
| Cost Management | #39 | 85954cfcbe479ba3d7cc1019f1482aaed2466ce6 |
| Weekly Focus | #113 | 5591f056e2a600dbdeb347611fda08d7361f6336 |
| Roadmap Advanced | #42 | 9888e33f0ec517c9d8ae82769465837141f096b6 |

Read current source from all four repositories and rechecked their main heads after extraction. Fixture `tests/fixtures/sec3-corrected-source.json` records repository, commit, full-source Git blob SHA, source path and starting line for each exact excerpt; full modules are independently blob-hash verified by the test. Only reminder-related excerpts/modules are copied, no live project configuration, credentials or native data. Historical Review 4 reproductions and T1/T3/T4 tests remain intact. These are frozen test fixtures, not product imports or a new integration.

## Positive combined acceptance

`tests/sec3-corrected-source.test.cjs` combines actual current Chatak reminder/admission methods and factory, Cost reminder session controller, Weekly Focus reminder/auth/board methods and Roadmap reminder module/factory with the actual current Akatsuki shared feed/panel and existing shared synthetic backend. The synthetic SDK boundary calls the actual scoped accessToken callbacks and guarded live-fetch functions; it does not reproduce the real SDK or Supabase Auth/REST protocol. Native data, native login/transport and reload/render dependencies are synthetic. Cost's AuthGate-to-controller binding and the shipped SDKs are covered separately by source SEC1 evidence; this test injects accepted Auth events at the Cost controller. Weekly Focus's revision-writer activation is excluded. The test exercises legacy board reminder mode, not production revision activation.

The combined scenario verifies all four owners' views over one backend, same-owner refresh, separate product/expense identity, exact WF mirror identity and shared occurrence, held old reads and a held old save acknowledgement, A→B→A, stale controls/token callback rejection, current-owner completion propagated across apps, manual offline retry, foreign action denial and unchanged native fixture data. A previously dispatched operation may commit for its original owner; its acknowledgement cannot affect a replacement owner's UI. Test cleanup disposes all scopes. Existing SQL role/registry and Solitro service denial tests rerun unchanged. No claim that synthetic denial demonstrates live authorization.

Review 5 must reconcile actual final CI evidence, remaining physical-device, hosted Auth/REST/RLS and effective grants, deployed source versions and optional service activation. Production NO-GO. No production Supabase access, native task/revision activation, PC work, new runtime dependency, or source-app edits. Manual merge only after both exact-head GitHub workflows succeed.
