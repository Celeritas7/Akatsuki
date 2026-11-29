# A3A — Dependencies and compatibility

Build R081-A3A. Adds owner-scoped application → independently registered service/contract declarations and metadata-only compatibility. No service calls, actual authorization, downstream grants, integration health reports or global activity UI.

## Declaration

One stable (owner, application, service, contract) record; create/save through a narrow authenticated RPC with expected revision, exact owner foreign keys and a 250-record owner directory cap. Application/service may be proposed or active, but active dependencies cannot be saved against retired entries. Contract keys can describe future publications. The declaration has minimum inclusive and maximum exclusive canonical numeric major.minor.patch versions (each component 0–999999999), one declared auth mode, 1–16 required and 0–16 optional distinct resource.operation labels, required/optional dependency importance, declared offline fallback and active/inactive state. No wildcard, general semver-expression parser, prerelease or unbounded ranges. Disable rather than delete; identity is immutable. A revisioned atomic owner-only declaration journal supports later A3C history. The browser receives only SELECT grants on the new tables.

## Compatibility and impact

Use the R2B exact canonical text view. A supported published spec must explicitly declare top-level string arrays `operations` (0–250 distinct resource.operation labels) and `auth_modes` (1–32 distinct lower-case mode labels). The matching digest must be recorded; the registry inspects those string declarations, not other numeric values. This is a deliberately small evidence convention, not verification of a service's implemented API. No previously published spec is modified or treated as implementing a capability merely because it lists resources.

- Compatible: version is within range, declared auth mode and all required/optional operations match.
- Degraded: required/auth/range match but an optional operation is absent.
- Incompatible: range, required operation or auth mismatch, retired endpoint/app, or deprecated version (not recommended for new selection).
- Unknown: missing or invalid evidence, no known published/deprecated target, incomplete directory, or unavailable exact view.
- Inactive: saved disabled declaration, not an active dependent app.

Recommend highest numerically ordered compatible version, otherwise highest degraded; if no positive candidate and some evidence is unknown, retain Unknown. Deprecated versions are shown in impact but not suggested; no inferred sunset or backward-compatibility claim. The version impact selector includes all active declared apps for that contract independently of search and shows individual verdicts; degraded/incompatible/unknown require attention. Evaluations are recomputed on service selection/refresh and after save; not persisted as authoritative status. The owner-scoped directory and exact evidence reads are bounded; errors do not become empty-success compatibility. Offline registry evidence is hidden under existing R2A behavior; fallback is merely a declared property. Durable offline manifests for downstream clients are not added in this phase.

The approval editor now checks the current owned app/service and exact published target before enabling approval. Missing/retired/deprecated targets or unverifiable evidence cannot be approved through the UI; rejection remains available. SQL is authoritative and rechecks after the browser preflight, so the check is not a service permission.

## Verification and release boundary

Existing R2A editor and account guards apply to the dependency editor, including delayed writes, refresh, cancellation and account replacement. Node/browser synthetic fixtures verify validation, all verdicts, ordering, impact, deprecation and missing-evidence handling. Disposable PostgreSQL 17 tests cover owner RLS, grants, strict declaration payload, numeric range, CAS, journal, same-key isolation and preservation of unrelated records. Actual Supabase Auth/PostgREST, database advisors, physical-device acceptance, and production migration remain separate gates. Production activation NO-GO. No PC recovery or live database changes. A3B follows after manual merge; service health, actual capability verification and general activity belong to later phases.
