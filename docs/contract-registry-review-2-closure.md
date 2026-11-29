# Review 2 — Correction closure

## Scope and verified baseline

Review only. Build remains R080-R2C. Reviewed main `974c0616517ec736474231705b5469ea4e9a2646` is identical in file content to the final tested R2C head `8d63afd5fa7f8a3b067aff32d3b20d8d265ff56d` (GitHub compare: zero changed files). PRs #50–#52 are confirmed merged. The original Review 2 findings are in [contract-registry-review-2.md](contract-registry-review-2.md).

| Correction | Merged PR | Exact tested head | UI / SQL workflow runs | Prior result |
| --- | --- | --- | --- | --- |
| R2A editor coordination | #50 | 8a4715bfb3a11cb61249ce794eca637b583f48f1 | 46281351701 / 46281351751 | 54/54; SQL pass |
| R2B specification fidelity | #51 | 5fcc74be56ab6de949ceb44624d466d68a491238 | 46282832046 / 46282832044 | 58/58; SQL pass |
| R2C required-field parity | #52 | 8d63afd5fa7f8a3b067aff32d3b20d8d265ff56d | 46284725482 / 46284725470 | 59/59; SQL pass |

All six final correction runs report success. Vercel remains blocked by its build-rate limit. The GitHub workflow lookup used here exposes PR-triggered runs; fresh exact-head acceptance is required for this review PR rather than assuming a post-merge workflow outcome.

## Reinspection of the original findings

- **R2A:** `index.html` uses a shared editor/pending-write guard for tab/view/service/refresh changes; owner/epoch checks prevent stale callbacks from repopulating a different workspace. Connectivity changes defer refresh while an editor is active. Definite input errors retain editable state; ambiguous write results require cancellation and a fresh read. Existing tests cover all three editors, delayed acknowledgements, offline cancellation, account replacement, and lost registration acknowledgement. No durable offline editor queue is promised.
- **R2B:** registry management uses exact canonical text from the owner-scoped security-invoker view, and changes call only the text RPC. Creation/save transmit raw source text; SQL checks recursive unique keys, valid JSON and size before conversion. Review/publication compare the exact stored text and revision under locks; the historical lifecycle core preserves immutability and journaling. Browser execution of the old JSONB write RPC is revoked. The library withholds inexact specification display when the new view is missing; the legacy A1B helper is retained only for compatibility. Tests retain prior published specifications/digests and cover high precision and malformed/duplicate inputs.
- **R2C:** the existing request RPC matches the 25-character ECMAScript trim set, validates 1–1000 code points after trimming, and leaves the decision/journal body and grants unchanged relative to A2C. The UI does not silently truncate UTF-16 text. Existing tests preserve multilingual text, reject blank/oversized input, preserve historical metadata, and permit a legacy pending request to close with a valid new note.

## Combined acceptance

This review adds a browser journey that uses the precise R2B published version as the R2C request target, verifies invalid purpose/decision input stays in the R2A locked editor without an RPC, simulates a committed approval with a lost response, verifies resubmission is blocked, and reconciles the one existing approved request by explicit cancellation and reread. The exact published specification and registry metadata must remain unchanged.

The separate disposable PostgreSQL regression tests the same precise publication and access-decision relationship with actual transaction logic and synthetic authenticated claims. It verifies draft-target denial, rejected blank purpose/approval atomicity, multilingual normalization, revision-based retry denial, and equality of the full version row, canonical specification text, digest and version journal before/after approval. It runs after the previous acceptance files. No production code, build, schema migration, or recovery infrastructure changes are included.

## Disposition and boundaries

The three original corrections are implemented and supported by verified prior regression evidence. Final integrated acceptance is recorded against this review PR's exact head. No additional correction phase is proposed by this bounded review. Subject to passing the final checks and manual merge, proceed to **A3A — Dependencies and compatibility**. The proactive deprecated-target eligibility display identified in the original review remains A3A work; authoritative SQL denial already exists.

This closure concerns repository/application logic only. Vercel's rate limit, actual Supabase Auth/PostgREST and advisor acceptance, coordinated R2B/R2C staging and migration deployment (PostgreSQL 16+ for R2B), and physical-device checks remain separate gates. The SQL tests use disposable PostgreSQL 17, not production. The browser tests use synthetic RPC responses, not live services. No PC recovery, live database changes, service permissions, legacy reminder migration, or unrelated PR changes. Production activation remains **NO-GO**.
