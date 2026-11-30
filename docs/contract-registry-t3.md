# T3 — Additional source applications: Weekly Focus and Roadmap Advanced

## Scope and decision

T2 PR #62 merged; reviewed Akatsuki main `5cf4603413736fb1e1c8b3ab06c6db751ffaf209`, build R085-R3A. Select the existing Weekly Focus → Roadmap Advanced mirrored checklist workflow as the next bounded source integration. It is one logical task workflow across two apps and avoids creating a new reminder source unnecessarily. The original Roadmap repository is not the advanced application with the current reminder adapter. Do not introduce automatic reminders, migrate legacy reminders, or roll out Sukkiri, Calendar, Setu or other apps merely to increase coverage.

| Repository | Pinned main | Relevant source |
| --- | --- | --- |
| Weekly Focus | `6c26daa62ff234ae3cdeb7d8b77694f9d477314d` | `docs-akatsuki-reminders.md`, `js/weekly-focus-app.js:2053–2064,2930,3487–3522`, `tests/task-reminders.cjs` |
| Roadmap Advanced | `4295359a846f8244e0b0a9d6ef5865b1a0aa778e` | `docs/akatsuki-reminders.md`, `src/lib/taskReminders.ts`, `src/lib/rmHub.ts:18–38`, `src/features/tree/TaskRow.tsx:115` |
| Akatsuki | `5cf4603413736fb1e1c8b3ab06c6db751ffaf209` | shared reminder panel/feed, R074 save, T1 strict synthetic fixture |

Both source apps already load the shared reminder scripts and expose an explicit Reminder action. Weekly Focus uses source app `wf` and JSON array `[board_id,item_key,sub_id]`. Roadmap's mirror resolves the original address through `hubAddrOf`; its native task uses `rm` and `task:<id>`. Missing, orphaned or parked mirrors fail rather than silently inventing a native reminder. Native due dates, checkbox and purchase workflows remain separate; a reminder's Done is not completion of the underlying checklist item. Prior source repository tests are useful evidence, but do not exercise both actual wrappers against the same shared panel.

## Integrated isolated acceptance

Pin the exact WF handler excerpt and complete Roadmap taskReminders.ts source, plus the address lookup declaration evidence, in `tests/fixtures/t3-source-entrypoints.json`. Verify the Roadmap module's original Git blob hash. Execute the actual handlers against the same current shared editor/feed and strict synthetic backend used by T1; Node 22 strips TS types without another dependency. Inject only the native app/store, address lookup and auth dependencies; no whole-app build or real backend is claimed.

- Both apps opening a new mirror before either saves: the first creates the single task/occurrence, the second stale create fails; reopening and editing uses the original occurrence ID. Same title is not identity.
- Native Roadmap and different WF board identities remain distinct, even with matching title/leaf. Owner-scoped synthetic status reads and exact source URLs are checked.
- Cross-app Done in Roadmap is read back in Weekly Focus for the correct occurrence only; underlying native checklist/task fixture records are unchanged. Missing session, missing/deleted source and missing/orphaned/parked mirror reject before saving. Roadmap explicit sign-out removes both panels.
- Existing T1 Chatak/Cost, T2 Solitro and all prior UI/registry SQL checks remain required. This fixture is not a fresh server R074 concurrency or live Auth test. Real same-origin browser and physical-device acceptance remain T4.

## Open lifecycle boundary

T1 already identified the absence of account-bound guards in source apps. Weekly Focus explicitly unmounts its editor on sign-out or owner change and when dropping its client/board, but starts the shared feed without an owner/isCurrent guard or retained stop handle. Roadmap removes editor panels and stops its feed on explicit SIGNED_OUT, but direct SIGNED_IN account replacement, delayed session/read callbacks and the address cache are not proven account-scoped by its reminder module. These are source-supported lifecycle risks, not observed production incidents. The present test deliberately binds each synthetic backend client to a fixed owner and does not claim account-switch acceptance for either full application.

Before extending actual live cross-account rollout, prioritize the existing account-lifecycle corrections in Chatak, Cost, Weekly Focus and Roadmap with small source-repository PRs and real wrapper-transition tests, under the existing integration/security gates; no new infrastructure or blanket permission changes. Do not call any live rollout complete until these gaps and physical-device acceptance are resolved. No product code, migrations, production Supabase operations, PC recovery, source app edits, or unrelated PR changes are included in this verification PR. Build unchanged, production activation NO-GO, manual merge only.
