# Batch 6B — Controlled installation preflight (NO-GO)

Baseline: B6A #70 merged at `8ade38c879f0b23689ab752090527dfddad22544`; exact-head UI and SQL checks passed. B6A tested 79,341 bytes, ten pinned SQL inputs, single transaction, late DDL failure rollback and fresh-install acceptance. The release remains unchanged:

- Intended project: General_apps, `wylxvmkcrexwfpjpbhyy`, public schema.
- Candidate: `sql/release/akatsuki-contract-registry-b6a.sql`.
- SHA-256: `80b39a3a7f0bc6b2149f661c8a8dbed5a77394adbc116c163993210f3df4e1a6`.

## First gate: read-only preflight

Use the exact [catalog probe](contract-registry-b6b-preflight.sql), and only if the ledger exists use the [ledger probe](contract-registry-b6b-ledger.sql). Both run in read-only transactions and return bounded catalog metadata (no Auth users, application records, credential values or stored migration statements). Independently confirm the project identity in the connected service or SQL editor; the database name is not proof of the project. Confirm the actual installer role matches the role inspected. If the connector cannot run the read-only transaction, stop; do not silently substitute a write-capable call.

The catalog probe checks the PostgreSQL version (minimum 16; package tested on 17, other majors require review), schema access, auth.uid() signature and role privileges, reserved registry namespace collisions (relations including indexes, routines and types), elevated browser role memberships and installer-specific global/public default ACLs. Direct default grants to PUBLIC, anon and authenticated are revoked by the package; additional grantees and inherited grants require review. The ledger probe checks only the nine exact version identifiers. Missing/unreadable ledger or any matching version requires reconciliation; it is not evidence of a clean target. A true catalog_checks_pass is not an installation decision. No generic schema resets, privilege revocations, history repair or existing-object replacement.

The CI-only probe regression uses disposable databases to confirm clean, reserved type collision, inherited default grant, browser schema CREATE, migration ledger match and already-installed cases. It never contacts a hosted project. The B6A original tests and release bytes are preserved.

## Installation decision (not authorized)

1. Obtain separate permission for the two bounded read-only probes on the exact target. Reconcile results and compare the immutable candidate hash; check any unexpected grants, role memberships or schema/ledger conflicts. No live DDL during preflight.
2. Show the user the resulting expected change set (10 registry tables, 2 invoker views, 7 routines including 2 restricted internal functions, related constraints/indexes/policies), the exact SHA-256, target/installer role, recovery limitations and stop conditions. No application-data migration, unrelated permission changes, optional API deployment or migration ledger updates. If target contains registry objects, do not use this fresh-only package.
3. Require separate explicit approval for this exact installation. Recheck preflight immediately before execution; use one reviewed atomic transaction. If a statement fails, stop and verify state rather than retry automatically. The tested rollback does not provide post-commit recovery. Hosted Auth/REST/RLS acceptance, real devices and activation remain subsequent gates.

No hosted queries were run during preparation. No production installation, PC/WSL work, backup recovery or automatic merge. Production remains NO-GO.
