# Batch 6C-E1 — intentional stale-revision conflict transport

Baseline: 3cf821fa78ff43151216b709760b7fbbe33ba603, PR #79. Batch 6D physical acceptance: Windows, Android and iPad completed-reminder visibility exactly once; Windows sign-out/sign-in recovery PASS. Previous reminder disappearance, backup coverage gap, offline draft/reconnect saving and real account switching remain distinct limitations.

## Evidence and decision

Read-only evidence from December 7, 2026 JST: 80 SQLSTATE 40001 errors from 20:15:08–20:16:27, one HTTP POST corresponding to the failed operation, then SQLSTATE 40P01 at 20:16:28. The detailed deadlock log identifies the version-change RPC and overlapping privileged test cleanup. The repeated database errors strongly suggest server-side retries; this is not a proof of the retry implementation or a defect in ordinary concurrent editing. No production records were overwritten in the observed stale edit.

Six explicit stale/changed/missing revision or exact-text checks in five routines use a transaction-retry SQLSTATE for a deterministic application conflict. Replace only those explicit raises with PT409 (PostgREST custom HTTP 409). Genuine engine 40001/40P01 are not caught or translated. Existing browser reconciliation stays fail-closed for PT409, legacy 40001 and ambiguous failures. No automatic mutation replay is added.

## Separate package and tests

- Historical B6A release, manifest, all ten source files and original SQL tests remain unchanged. Do not reinstall B6B or modify migration history.
- `sql/akatsuki_contract_registry_b6c_e1.sql` is a separate atomic correction, not an automatically applied migration. It pins the five exact original function bodies by SHA-256, limits changes to six literal error markers, checks existing owner, definer, empty search path and browser EXECUTE boundary, then compares corrected body hash and all other pg_proc metadata including ACL, owner and OID. It aborts on mismatch or replay. It does not create roles, grant permissions, modify tables, trigger, policies or data. Installer must own the functions; preserve additional existing ACLs.
- CI runs the untouched historical SQL suite and package verification first, then applies the correction to two disposable PostgreSQL fixtures. It checks all six conflict paths, exact messages, unchanged ten-table snapshots, fresh revision success, historical isolation/authorization/immutability cases with only expected SQLSTATE substitutions in temporary copies, and replay rejection. Node tests cover PT409, old 40001, and 40P01 fail-closed feedback. These tests are not live HTTP acceptance.
- See Supabase Error Codes: https://supabase.com/docs/guides/api/rest/postgrest-error-codes and PostgREST custom errors: https://docs.postgrest.org/en/stable/references/errors.html. The actual hosted PT409 HTTP mapping and retry behavior still require qualification.

## Remaining gate

No hosted writes, installation, activation, automatic merging, deployment or additional expenditure is authorized. After exact-head checks pass and the owner manually merges, obtain separate explicit authorization for the exact correction package and bounded authenticated test records/cleanup. Read-only preflight: verify correct project, owner, exact predecessor definitions, ACL and registry emptiness; preserve recovery definitions privately. Ensure test requests fully terminate before any cleanup. A timed-out client request alone does not establish server completion. Stop on unexpected status, revision, record count, permissions, or unresolved requests. Verify one stale POST returns PT409/HTTP 409 without repeated execution and leaves row/history unchanged; verify authorized current revision succeeds and clean only exact approved fixtures after quiescence. Recheck all ten tables and function/permission metadata. No blind retries or live conflict load tests. No new accounts. 6C-E2/E3 and 6E remain closed; no activation by this PR.
