# A3B — Integration health observations

Build R082-A3B. Adds a distinct Integration health workspace without changing the legacy Hub, reminders, contract compatibility or service authorization.

## Reported evidence, not inferred health

Select an owned registered service, an active declared dependency, and the exact published/deprecated contract version actually observed. Report a successful attempt, failed attempt, or unavailable observation; explicitly choose sync mode (online/offline/unknown), sanitized error category for failures and optional cursor age in whole seconds (0–31,536,000). No raw error strings, payloads, tokens, URLs, credentials, inferred reporter identities or arbitrary metadata. The observation time is explicit UTC ISO 8601 with milliseconds; the UI has an optional current-time button. The server records receipt time and authenticated registry owner independently. Do not invent reports from registration, compatibility, access decisions or missing evidence.

Store the latest observation per (owner, app, service, contract, version). Last attempt advances only for success/failure; last success advances only for success, and neither advances for unavailable observations. Times never transfer between versions. Older/equal observation times, future observations and stale revisions are rejected. Each accepted report atomically records a sanitized immutable revision event. No delete/overwrite-history API; the owner directory is capped at 250 current records. Reports require an active dependency and non-retired app/service, with existing published/deprecated exact version. A deprecated version can still have an observation, not a new compatibility recommendation. Existing history remains readable when dependency is disabled. All reads owner scoped, no browser table DML; report RPC is authenticated only and derives identity server-side.

## Workspace and freshness

- **Unknown**: no observation, missing exact version evidence or unverifiable clock.
- **Reported success / reported failure**: explicit owner observation less than 24 hours old; not independent service health verification.
- **Unavailable**: a fresh owner report that observation was unavailable; no attempt inferred.
- **Stale**: observation at least 24 hours old, irrespective of when received or refreshed. Prior result and attempt/success times remain visible. Device clock is used for this display; reports apparently received in the device's future are Unknown. Re-evaluate while the health workspace is visible, once per minute, except during an active editor.
- **Inactive**: disabled dependency or retired app/service, retained history only.

Rows are grouped by selected service and identify dependent app, contract and observed version. Unknown placeholders are shown for declarations without a report; no fabricated attempts or health counts. Unavailable/incomplete schema/evidence reads fail closed and do not display previously loaded positive status. Offline registry data stays hidden under R2A behavior. Health editor participates in shared pending-write, cancel, reconciliation and account epoch guards.

## Boundaries and acceptance

This phase supports explicit registry-owner observations only. Signed downstream app reporting, actual monitoring/health verification, per-service freshness policies, offline durable manifests, automated polling, alerts, source integrations and cross-project identity mapping are deferred until their authorized phases. No service is contacted by this workspace and no health outcome grants or revokes access. Global activity presentation remains A3C; journal records are available for that phase. The fixed 24-hour freshness threshold is a documented initial convention.

Disposable PostgreSQL tests exercise valid and invalid reports, timestamps, exact target lifecycle, last attempt/success retention, stale revision and replay denial, owner/anonymous isolation, version-specific evidence, immutable journal and unrelated registry preservation. Node/Chromium fixtures test report validation, freshness boundary, fail-closed missing evidence, editor and account coordination, and lost acknowledgement recovery. These are not production Auth/PostgREST or actual service observations. No production migrations, PC recovery or live service work; physical-device and Supabase API/advisor acceptance remain gated. Production activation remains NO-GO. Next A3C.
