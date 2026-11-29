# UI-3 — Dedicated Contracts workspace
The approved UI-1 structure and UI-2 navigation now open a separate Contracts view. Hub retains its legacy app cards, sources, links, health, location, credential names and vocabulary. Its registry shortcut opens Contracts; the Contracts back action opens Hub.

## Available in this phase
- Read-only application and service directories with case-insensitive search, declared identity realms, lifecycle, offline capability, descriptive legacy links, URLs displayed as text, maintainer and update time. Registry records are not assumed verified identities.
- Contract library: select a registered service, read published/deprecated versions only, filter by key/version/lifecycle, inspect dates and recorded specification/digest (text preview bounded to 64,000 characters). No editing, publishing, or access grants.
- Explicit signed-out, loading, empty, missing-schema, permission-denied, network/offline, incomplete-result and error states. No sample records, false zero counts, or cached private records. Requests use the existing SDK with explicit owner filters, exact counts and a fail-closed 250-record limit per directory/service. Account or view changes invalidate late reads. Service changes invalidate previous versions. Database RLS remains authoritative.
- The mobile Contracts tab has its own active state; desktop rail/bar retained. Planned access requests, dependencies, integration health and history are clearly labeled as unimplemented; no simulated status or actions.

## Boundaries and acceptance
A2A registration, A2B lifecycle, A2C requests, A3A dependencies, A3B integration health and A3C activity are unchanged pending phases. No schema, policies, RPCs, production data, recovery artifacts, credentials, reminder behavior or service-proxy changes. UI-only; registry activation remains NO-GO. The next Review 1 will include physical-device acceptance as available. The synthetic browser test intercepts all requests, supplies fake registry rows only in its fixture and exercises actual application navigation, search, service selection and unavailable state.
