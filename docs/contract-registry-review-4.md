# Review 4 — Integrated application acceptance and security handoff

## Verified baseline

Main `8209cc3dbd4a8ca7af97db9d8cf452edae3f0014` is the merge of T4 #64; zero changed files versus tested head `7c14420991bd03916d271da2e04ca1eb26de4e6b`. Build R085-R3A unchanged. Merged main GitHub UI/SQL and Pages build/deploy/status checks passed. No production Supabase access, SQL, migration, recovery, PC work, new integration or product change.

| Phase | PR | Exact tested head | UI / SQL run | Disposition |
|---|---|---|---|---|
| T1 | #61 | c85d5c0a59bf0b4a901f02e9a699fbd6058471bb | 46417462910 / 46417462686 | 86/86; pinned Chatak/Cost handlers; synthetic backend |
| T2 | #62 | 54432a284f7ff8f053d36f44f88bdd8bc901a2c9 | 46419514898 / 46419514897 | 88/88; implementation-backed Solitro station pilot; isolated registry SQL |
| T3 | #63 | 9c311beac79a26ea51edfe79d3a412a1c54d047c | 46421419266 / 46421419219 | 89/89; pinned WF/Roadmap mirror workflow |
| T4 | #64 | 7c14420991bd03916d271da2e04ca1eb26de4e6b | 46425899651 / 46425899867 | 90/90; independent Chromium contexts and actual Akatsuki account lifecycle |

All four phases are merged. Isolated product integration and registry logic acceptance is distinct from live authorization, cross-account acceptance of source wrappers, physical device sign-off and production activation. Vercel preview rate limit affected T3/T4; GitHub tests passed and merged main Pages passed. Do not treat a preview rate limit as a code failure or mark the unverified preview passed. T4's initial failures were fixture encoding, repeated stub installation and wrong signed-out UI expectation; final exact-head checks passed.

## Independent review and defect reproduction

Rechecked actual source main as of this review. Chatak, Cost, Roadmap Advanced, Solitro and Catalyst remain at the T1/T2/T3 pins. Weekly Focus advanced to `fd7a14755dd241a185a5967658bb1dd976102be4`; its reminder handler is unchanged, and its feed/auth excerpts were reread. The exact current excerpts and provenance are in `tests/fixtures/review-4-source-lifecycle.json`, alongside T1/T3 pinned source fixtures.

The new historical diagnostic executes the actual pinned launch/editor/Auth excerpts (Roadmap full TS adapter) with the actual shared panel/feed and mutable synthetic authenticated client. Hold an owner A feed read, open an unsaved source editor, switch to B using the actual callback or the documented Chatak logout plus simulated new login, release the old response, and try stale controls. Cost's direct replacement models the still-mounted recurring view, not a complete React AuthGate render; other native store/role/admission dependencies are injected. No live Auth, data or security bypass is tested. The purpose is to prove the existing source lifecycle finding in a controlled setting, not require vulnerable behavior in future application code.

| Finding / source head | Concrete correction boundary |
|---|---|
| R4-F1 Chatak `f8826d7f799de16ce0e9474cba4a0f6a7f8aeb4a` | Start feed only after admitted current session, retain stop handle; dispose panel/feed on logout, account replacement and component teardown; invalidate delayed source open/save and callbacks. Keep price alerts, compare/wishlist, watchlist and native writes unchanged. |
| R4-F2 Cost `f0c03e7e1095b06fd2910ac8145f069214c91172` | Bind feed to AuthGate owner/epoch; ensure RecurringView panel is disposed/recreated on direct account replacement and stale callback is fenced; preserve native expenses, recurring prompts and pending queues. |
| R4-F3 Weekly Focus `fd7a14755dd241a185a5967658bb1dd976102be4` | Retain feed stop handle and scope to current client/owner; stop on logout, owner replacement and dropClient; retain existing editor/board teardown and optional script-load behavior. No task revision-writer, purchase, native board or sync migration changes. |
| R4-F4 Roadmap Advanced `4295359a846f8244e0b0a9d6ef5865b1a0aa778e` | Stop/remount on direct owner replacement as well as explicit sign-out; fence delayed getSession/editor open, feed/action callbacks and owner-bound mirror-address lookup. Preserve native task and mirror completion protocols. |

Expected reproducible finding: old owner A feed remains eligible for presentation after B's session replaces A; a stale Done attempt is dispatched under B, but the synthetic owner-scoped backend denies it and A's record stays unchanged. For Chatak, Cost and Roadmap the retained editor can submit old intent under the new synthetic owner's context; WF's existing owner-change editor teardown passes, but the feed remains unguarded. These are client privacy/intent risks, not a demonstrated live incident or proof of an RLS bypass. Previously dispatched network requests cannot be retroactively cancelled; server authorization remains authoritative. Before closing, record fresh corrected source commits and replace the historical diagnostic's role with positive transition tests against those commits; preserve the historical reproduction as evidence. Do not weaken a test to hide a defect.

## Original Batch 5 scope restored; existing gates, not a new batch

| Phase | Original scope and bounded execution order |
|---|---|
| SEC1 | Focused review of existing Akatsuki security findings. Prioritize and correct reproducible R4-F1–F4 in individually reviewable source-repository PRs, one app at a time. Reuse the shared existing owner/isCurrent/stop contract; verify before/after exact source and test evidence. No blanket hardening or shared SQL change. |
| SEC2 | Authentication, RLS, RPC and permission acceptance. Review registry owner isolation, anonymous denial, actual service-side authority vs metadata, credential handling, current-session binding and effective grants. Real hosted operations separately approved; defer rather than fabricate where unavailable. |
| SEC3 | Cross-account and cross-application security regression. Re-run positive transition tests on corrected source commits, including direct A→B, A→B→A, logout, refresh, stale read/ack/action and native-state preservation. Validate shared identity, offline retry and service denial boundaries. |
| Review 5 | Final security acceptance; reconcile all findings, tested/deployed/physical distinctions, remaining gates and exact evidence. |
| Batch 6 | Production installation, activation and rollout only after separate explicit owner approval. |

Necessity: these four already-connected source apps can retain private UI/intent across owner transitions; current isolated evidence warrants focused corrections before live cross-account use. They are not new features, not a reason to resume PC recovery, and do not block other independent ordinary app work. Do not integrate more applications merely to expand coverage. Physical-device checklist remains in T4, after correction and explicit hosted-test approval. Solitro's optional API stays deferred; Shared Vocabulary lex-v1 remains proposed; no Setu adapter, credential mint, live contract publication or invented health. Any actual pilot or security gate not exercised must be marked pending/NO-GO.

## Disposition

Review 4 is review/test evidence only; no product version bump or changes to the four source repositories in this PR. Subject to exact-head checks and manual merge, close Batch 4 **repository-level integration acceptance**, while retaining live acceptance blockers. Next SEC1, existing security findings and bounded corrections. Production NO-GO. No PC recovery or unrelated PR changes.
