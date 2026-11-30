# SEC2-F1 — Registration URL credential hygiene

Baseline: SEC2 PR #66 merged at `ff7f6adf9caea6649bc5b033ef30ccca8fa1a56d`; exact corrected head `5e7258a4b13469c09d10740c04282404aeecc730` passed registry SQL and UI regression.

## Correction

The original registration RPC passed allowed URL fields straight through to HTTPS-prefix-only table checks. `sql/akatsuki_contract_registry_sec2_f1.sql` replaces only the existing RPC body, preserving its signature, grants, SECURITY DEFINER search path, identity check, metadata allowlist and owner-local idempotency. All four optional URL fields are validated before writes (including duplicates). Explicit null or omission remains allowed. Credential-bearing or ambiguous authority syntax, encoded authorities, whitespace, controls, backslashes, malformed bracketed IPv6, out-of-range ports and non-string values are rejected with a field-only error. Valid ordinary HTTPS, ports, IPv6, punycode and @ in a path/query are preserved verbatim.

This is conservative authority validation, not a complete WHATWG URL parser or automatic secret detector. Percent-encoded hostnames and unusual host syntax may be rejected; use a conventional or punycode hostname. Paths, query strings, fragments and descriptive text can still contain secrets; do not store them. No actual credentials are used. No changes to existing data or unrelated permissions. The prior browser validation is unchanged.

## Verification and installation boundary

Disposable PostgreSQL runs the historical synthetic reproduction before the corrective SQL, then all previous lifecycle and SEC2 checks plus the direct RPC rejection/acceptance matrix. Existing UI regression also runs. No hosted Supabase access, real JWT, migration ledger or PC recovery. The Supabase CLI is unavailable in the current workspace, so the reviewed corrective SQL is a standalone release candidate, not a versioned migration. Batch 6 must package it with the CLI after the nine existing migrations, verify its exact contents and obtain separate installation approval; do not omit it. The migration/hosted credential acceptance gate remains pending. Existing historical rows, if any, require a separate authorized review rather than automatic cleanup.
