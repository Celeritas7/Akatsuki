# Batch 6A — Reviewed registry release package (NO-GO for hosted execution)

Review 5 #69 merged at `6063d32c1622ea36bd917c6e93036f48be4ac822`; both exact-head GitHub workflows passed. The intended target is existing General_apps, project ref `wylxvmkcrexwfpjpbhyy`, public registry schema. This matches repository `js/config.js` and `docs/contract-registry-A1E-readiness.md`; no hosted project was accessed or target database state confirmed. Technical is separate.

## Exact candidate

- SQL: [akatsuki-contract-registry-b6a.sql](../sql/release/akatsuki-contract-registry-b6a.sql)
- Manifest: [akatsuki-contract-registry-b6a.json](../sql/release/akatsuki-contract-registry-b6a.json)
- SHA-256: `80b39a3a7f0bc6b2149f661c8a8dbed5a77394adbc116c163993210f3df4e1a6`
- Ordered inputs: nine existing registry migrations, then the exact SEC2-F1 corrective SQL, with source Git blob SHAs and SHA-256 in the manifest.
- The reviewed equivalent packaging approach consolidates only the eight original outer begin/commit pairs into one top-level transaction. All other original SQL bytes and ordering are preserved. Historical files are unchanged; no new schema object or authorization feature beyond the reviewed source is added. No fixture scripts, role creation, fake auth function, test users, migration ledger writes or other application's SQL are in the release.
- `node tools/verify-registry-release.cjs` independently reconstructs the package and verifies original source hashes, exact byte equality, inventory/order and package SHA-256. Drift or additional migrations fail the gate. No CLI migration file is invented; this is the exact standalone candidate for separately reviewed installation, not an applied migration or recorded migration history.

## Isolated acceptance

The existing sequential migration workflow remains unchanged, including historical pre-R2B/R2C/SEC2-F1 fixture tests. In the same disposable PostgreSQL service, a separate fresh database receives the committed package bytes. First introduce a late activity-view collision; the package must fail and all earlier registry DDL must roll back without changing the sentinel. Remove the test sentinel and install the exact package; all registry tables must be empty. Run fresh lifecycle, permission/owner isolation, independent metadata pilot and credential URL regressions (including the full SEC2 and SEC2-F1 suites) against that installation. Historical upgrade tests requiring old fixture rows remain in the original sequential suite; do not claim they were run on the fresh empty package. No production access. The normal UI workflow remains required.

## Batch 6B stop conditions

Do not run the bundle on a target with any existing or partial registry objects, incompatible PostgreSQL or auth.uid()/role prerequisites, conflicting migration history, unexpected existing grants/default ACLs, or an unconfirmed target. This is a fresh installation candidate, not an upgrade/deduplication/repair script. In Batch 6B, obtain permission for the specific read-only inventory, confirm identity, object and permission collision checks, required server/role/schema prerequisites, expected schema changes and recovery limitations; reconcile any conflict before requesting installation approval tied to exact SHA-256. No production SQL execution follows from a PR merge. A transaction prevents partial DDL from a statement failure in tested conditions; it does not provide post-commit recovery or protection from an unexpected target/environment. Do not apply a second time or alter migration history without a separate explicit decision. Hosted Auth/REST/RLS, effective grants and physical-device acceptance remain pending; optional providers and revision writer remain deferred.

No PC, WSL or backup recovery work. No production writes. Production activation remains NO-GO.
