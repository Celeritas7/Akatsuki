# UI-2 — Today and primary navigation
Approved UI-1 design: Today default, reminders first, existing moon/dark identity, five mobile destinations (Today, Reminders, Daily, Hub, Contracts), desktop direct sections, settings in header/rail.

- Read-only owner-scoped task status summary; separate pending, scheduled, snoozed, condition/arrival waiting and paused; completed occurrences for the device calendar day. No invented counts, partial result totals, production migrations or new data writes. A 500-row cap fails closed when exceeded.
- New reminder opens the existing General task editor. Manage reminders retains folder selection, recurrence, conditions and history. Existing launcher and alarm overlay remain.
- Daily opens the existing Channel, Board and Standing; their seed-based presentations are not represented as live totals on Today. Hub remains intact. Contracts navigation leads to the existing A1C read-only section; dedicated workspace is UI-3.
- Responsive bottom navigation below 900px, safe-area padding, explicit selected state and keyboard focus. Browser/phone acceptance is still required.
- CI: Node regression suites and existing reminder DOM tests; no live database credentials, recovery, or deployments are needed by the test job. Registry deployment remains NO-GO.
