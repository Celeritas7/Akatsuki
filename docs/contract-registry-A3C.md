# A3C — Registry activity history

Build R083-A3C. Adds a distinct read-only Activity history tab to Contracts. The earlier version, request, dependency and health journals are the sources; no new event store, write RPC, historical backfill, or new service permissions.

## Recorded evidence

- Contract versions: creation, save, review, publication and deprecation, recorded lifecycle, exact version/revision and saved SHA-256.
- Access requests: submitted, reviewed, approved/rejected, stable request ID and exact target. The historical journal result is used, not the request's later status. Registry approval never means actual service access.
- Dependencies: creation and revisioned changes, recorded active/inactive state and minimum-inclusive/maximum-exclusive range. Neither historical status nor the range is current compatibility.
- Health: reported outcome, exact version, observation time, receipt time, sync mode and sanitized error category. Timeline order uses receipt time, not the potentially older observation time. No historical outcome is treated as current health.

The security-invoker view `akatsuki_contract_activity` uses underlying owner RLS and exposes only selected metadata. Request target identity is obtained through an owner/request-ID join; request purpose and decision/review notes are not projected. Raw specification, dependency declaration JSON, health payloads, private data and credentials are not projected. Actor is the recorded owner for request/health events; the version and dependency journals are owner-authored, so their owner identifies the actor. Registration has no historical journal at this stage: no fabricated registration timeline or inferred events. Existing journals remain unchanged.

## Workspace

Choose all services or one service and all event types or one type. The query returns the newest 100 matching rows, with an exact count; if older records exist, the UI says so. Search is local to the loaded slice and is not an exhaustive search of older history. The server orders by receipt/event timestamp descending and stable event key ascending as a tie-breaker. UTC timestamps preserve six fractional digits so that microsecond ordering is not lost. No pagination/export or full historical browsing is implemented; older rows remain in the existing journals.

Missing schema, permission errors, inconsistent counts, out-of-order/duplicate or foreign rows fail closed. No stale positive history is shown when a new filter fails. Use existing account/epoch and editor guards; offline clears/hides results and reconnect rereads rather than using a durable history cache. Activity is read-only, has no editor, and cannot cause an existing pending write to be cancelled.

## Acceptance and boundaries

Disposable PostgreSQL 17 tests verify the actual unified view, historical values after later decisions and deactivation, UTC and observation/receipt time separation, redaction, no duplicate events, existing journal visibility, invoker RLS and cross-owner/anonymous denial. Node and Chromium fixture tests verify bounded exact-count reads, strict shape and ordering validation, filters, stale response isolation and read-only integrated browser history. The browser fixture models prior committed events; it is not live service telemetry. The migration adds a read-only projection only; no production migration or PC recovery has been performed. Actual Supabase Auth/PostgREST/advisor and physical-device acceptance remain gated; production activation remains NO-GO. Next: Review 3 (integration management acceptance).
