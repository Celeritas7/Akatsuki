# R2A — Registry workspace editor and pending-action coordination

Build: `R078-R2A`. Scope: correction of the R2A finding in `contract-registry-review-2.md`; no database migrations, schema changes or production writes.

## Behavior

- Registration, version lifecycle, and request actions share a single editor lock. Open editors must be explicitly cancelled or successfully submitted before switching registry tabs, managed services, other application views, or refreshing the directory. The UI displays the reason and disables conflicting controls; controller guards also reject stale handlers.
- Pending writes cannot be cancelled or duplicated. A confirmed acknowledgement closes only its matching editor and refreshes the originating directory/service/request list. Account replacement resets the local coordination state; old-account acknowledgements are ignored, without claiming to undo an already dispatched RPC.
- Connectivity transitions while editing or submitting defer refresh and retain the editor in memory. Offline data is hidden; reconnect restores the input, and explicit cancellation or completion permits the deferred refresh. This is not durable offline draft storage or a background sync queue. When offline, the protection panel exposes explicit cancellation if no write is pending.
- Definite validation errors preserve editable input. Ambiguous write acknowledgements, server duplicate conflicts, and stale revisions retain the editor but block resubmission; explicit cancellation triggers a fresh owner-scoped read so the saved state can be inspected before another action. A successful acknowledgement arriving offline leaves a notice and reconciles after reconnect. No automatically retried mutation.

## Acceptance

Controller and Chromium fixture regressions cover editor exclusion, blocked navigation and refresh, delayed registration/version/request acknowledgements, lost-acknowledgement reconciliation, connectivity transitions, explicit offline cancellation, stale epochs, and prior A1/A2 integrated journeys. The existing disposable PostgreSQL workflow remains a separate regression gate; browser fixtures do not establish production deployment or physical-device acceptance. R2B specification integrity and R2C request required-field validation remain separate subsequent PRs. Production activation remains NO-GO.
