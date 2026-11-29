# A2B — Contract lifecycle

## UI and scope

Contracts → Manage versions is an owner-scoped workspace separate from Contract library, whose discovery method continues to return only published/deprecated versions. Choose a registered service and create a contract key and canonical numeric version (major.minor.patch). The specification is a JSON object containing metadata only; never enter credentials, private payloads or tokens. The 32 KiB server limit is measured on PostgreSQL jsonb text. At most 250 total versions per service can be created; incomplete results fail clearly.

- Create a draft; a duplicate key/version cannot overwrite it.
- Edit and save the draft; every save clears the previous review.
- Review the exact saved revision and confirm owner review. This is not independent approval, proof of an implemented API, or an access grant.
- Confirm publication of a reviewed revision. PostgreSQL computes the SHA-256 over the UTF-8 jsonb text representation; the published key, content, digest, review and publication facts remain immutable.
- Deprecate a published version; discovery continues to show it with its original specification/digest. Create a new version for changes. No deletion or retirement workflow is introduced.
- No app/service lifecycle activation, access request/approval, compatibility calculation, or actual service authorization changes are included.

The narrow RPC derives ownership from auth.uid(), locks the owned service/version, checks the expected revision, and atomically journals successful changes (action, revision, digest, timestamp). Browser roles retain read-only tables; anonymous execution is denied. The minimal version journal is not the future cross-application activity UI.

The manager pins the signed-in token for reads/writes, ignores stale view/service/account responses, blocks concurrent submission, and reloads after confirmation. Changing tab/service or refreshing discards unsaved editor data; already-dispatched writes can still complete. A failed write never assumes success; refresh saved state before retrying ambiguous outcomes. Missing schema/RPC produces an explicit unavailable message without hiding existing discovery.

## Acceptance

GitHub Actions runs existing Node/browser/reminder tests and the A1A, A1B and A2B SQL acceptance scripts in a disposable PostgreSQL 17 service with synthetic auth.uid() claims. The PostgreSQL fixture tests database logic and privileges, not real Supabase Auth/PostgREST or deployment. Browser tests use an isolated synthetic RPC. Do not run these test scripts against production.

This is repository implementation only. Stage the migrations in a separately approved isolated Supabase environment and complete actual Auth/API, physical-device and security-advisor acceptance before a production rollout. Production registry activation is NO-GO until explicitly approved. No PC recovery work or unrelated draft PRs are resumed.
