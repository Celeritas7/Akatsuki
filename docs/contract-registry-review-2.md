# Review 2 — Application functionality acceptance

Reviewed main: `cb20d6dd3f20e1d0c8bd06ab7d802f45bc692cc1`, build R077-A2C. PRs #46–#48 merged. The tree is identical to verified A2C head `18a588a67043adf2e82745994628113d50666b3d` (GitHub compare: zero changed files). On that head, 49/49 Node/browser tests, reminder DOM tests, and disposable PostgreSQL acceptance (A1A, A1B, A2B, A2C) passed in runs 46279486023 and 46279486048. Main's Vercel status is still the existing build-rate-limit failure. The available workflow-run connector filters for PR runs; the fresh Review 2 PR runs provide exact-head evidence rather than assuming post-merge Actions results.

## Combined acceptance scope

| Area | Evidence |
| --- | --- |
| A2A registration | Existing allowlist/metadata validation, duplicate non-overwrite, owner checks, pinned token, directory refresh and explicit missing-RPC handling. |
| A2B lifecycle | Existing tests cover draft isolation, required review of the saved revision, editing clears review, revision conflicts, server-side digest, immutable published content, versioning and deprecation. |
| A2C request decisions | Existing tests cover exact published target, explicit scopes and purpose, mandatory review and notes, CAS, duplicate request prevention, terminal decisions, owner-only access and atomic journal. |
| Combined browser journey | Extended isolated real-browser fixture: newly registered A2A app and service, A2B successor draft and publication, A2C exact successor selection and decisions. Draft/deprecated versions cannot be newly selected, partial missing-request-schema does not break discovery, and a deprecation after submission prevents approval while still allowing rejection. Prior approved history remains intact. |
| Combined SQL boundaries | Extended the existing A2C PostgreSQL test to compare full owner app/service/version metadata before and after request approval/rejection, preserve earlier decisions after deprecation, and exercise actual anon RPC/journal-read denial. The existing synthetic database and browser harnesses remain separate; no real service authorization is tested. |
| Prior UI and reminders | Keep all existing test suites, navigation, Today, legacy Hub, reminders and owner-isolation coverage. |

The integrated test uses synthetic fixture RPC responses for UI behavior; the SQL test exercises actual PostgreSQL authorization and transactions using synthetic claims. They do not establish live Auth/PostgREST, actual downstream service access, physical-device acceptance, or production deployment. No existing acceptance was removed or weakened.

## Review findings and bounded correction sequence

### R2A — Registry workspace editor and pending-action coordination (P1, before A3A)

- **Evidence (source-traced):** index.html `setContractTab` (around 1659–1671) resets version/request state but not registration. The metadata-registration panel is rendered globally inside contractsReady, not restricted to its originating directory. The `openVersion` and `openAccess` guards only check their own editor/pending flags. `submitRegistration` (around 1652–1657) sets the tab to apps/services and refreshes the full registry on completion; `loadContracts` clears management and request drafts. Thus one registration can coexist with another editor, and a delayed registration response can discard unrelated unsaved work. Registry refresh/tab/service changes also invalidate pending version/request trackers; an already dispatched write may still complete while a fresh read is in flight.
- Reproduction recipe: open app registration; delay its RPC in a synthetic fixture; switch to Manage versions or Access requests and open an editor; release registration acknowledgment. Inspect selected tab and other editor before/after. Repeat for tab/refresh/service selection during a version or request write.
- Correction: define one active Contracts editor/action, guard conflicting navigation and writes (including library shortcut and refresh), explicitly confirm intentional discard or cancel, and reconcile acknowledged or ambiguous writes with the correct owner and workspace. Preserve A→B→A account teardown and do not claim already-dispatched writes can be cancelled.
- Acceptance: focused real-browser and controller tests with delayed promises, tab changes, refresh, account changes, and preserved valid inputs. No new database table or PC work.

### R2B — Contract specification fidelity before immutable publication (P0 data integrity, before A3A)

- **Evidence:** js/akatsuki-contracts-view.js `versionChange` (around 60–76) uses JSON.parse then serializes the result for RPC; version editing/review uses JSON.stringify on saved rows. A JavaScript probe reproduced: {"limit":9007199254740993} becomes {"limit":9007199254740992}; {"limit":1e400} becomes {"limit":null}; duplicate object keys are collapsed. A database digest computed from the saved jsonb is correct for that stored value but cannot attest that the editor's original input was preserved.
- Correction: establish a lossless or explicitly restricted JSON specification contract; reject unsupported/ambiguous numeric and duplicate-key inputs before any mutation or display a clear error. Check persisted values too before editing/reviewing/publishing; preserve ordinary JSON metadata and existing published content. Do not reinterpret the digest as a hash of original source whitespace.
- Acceptance: positive ordinary JSON and negative nested large-number/non-finite/duplicate-key examples, exact save/read/review roundtrip, no silent mutation, no change to previous digests. Use the smallest implementation consistent with server-side representation; do not introduce a new infrastructure project.

### R2C — Access request required-field validation parity (P1, before A3A)

- **Evidence (source-traced):** A2C migration lines 11, 29, 32, 34, 105, 128–129 use PostgreSQL btrim(text), which trims spaces by default, whereas the client uses JavaScript trim(). Tabs or newlines alone can therefore pass the server length check for required purpose/review/decision fields when submitted directly to the RPC. Existing SQL tests exercise only an ordinary space-only note.
- Correction: make required nonblank checks consistent at the server boundary (additive corrective migration, not silently altering the historical migration); test whitespace-only and valid multilingual values, preserve revision/decision ownership and terminal records. Show clear rejected-input feedback.
- Acceptance: disposable SQL and UI tests for blank purpose, review and decision notes across whitespace forms, valid notes, no unauthorized mutations, no production changes.
- **Lower priority UX note:** a reviewed request still shows Approve after its target is deprecated, even though the authoritative SQL rejects it. The integrated test intentionally verifies the current denial and rejection path. Proactive target eligibility display is useful but can be deferred to A3A's compatibility context; it is not a permission bypass or a prerequisite for the above correction.

These three corrections are directly related to already implemented application behavior. Implement each in a separate bounded PR with tests, in the order R2A → R2B → R2C, then run Review 2 correction closure before A3A. Do not reopen the full roadmap or add independent reviewer roles, generic contract/access range parsing, pagination, production deployment or recovery infrastructure in these phases. The existing 250-record limits and scope restrictions remain documented product decisions. Owner review and registry approval are not service grants.

## Review disposition

Review performed; core isolated acceptance is exercised by this PR's two unchanged CI workflows. Final exact-head outcomes must be recorded in the PR review description after completion. Correction closure is pending; do not start A3A until the bounded fixes are accepted. No application code, build version, schema migrations, workflow configuration, live database, deployment configuration or recovery draft PRs are changed by this review. Production activation remains NO-GO. Manual merge only.
