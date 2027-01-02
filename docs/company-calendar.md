# R093 — Company calendar and working-day overrides

Open Holidays → Company calendar. The R092 public holiday list, official
source, table and refresh function remain independent and unchanged.

The new screen shows the effective schedule alongside the national dates:
- Transfer a holiday: original date becomes a working day; replacement date
  becomes a company day off. Both dates are one entry, so save/removal is atomic.
- Add a company holiday or a working-day override (including weekends).
- Add a shutdown range, inclusive of both endpoints.
- Import a UTF-8 CSV exported from Excel: `date,status,label`. Status is
  `holiday` or `working`; quoted labels/commas are supported. The import only
  adds to the editable draft; conflicts are rejected. Explicit Save is required.
- Remove entries before saving; a transfer removal removes both date effects.

Example (synthetic only): transfer 2027-01-11 to 2027-01-04. January 11 remains
a national holiday but becomes a company working day, and January 4 a company
day off. No actual company entries are seeded or inferred. Transfers and
shutdown ranges are within one year in this release; use separate overrides
for cross-year exceptions. Personal leave and multiple employers are not yet
implemented.

## Private data, concurrency, and offline

`public.akatsuki_company_calendars` is an owner/year record with revision and
validated entries. Authenticated owners can read/insert/update only their own
data. No direct delete or owner/year reassignment grant. Each operation uses
one atomic row update; the client compares revision on update (insert must start
at revision 1). A lost response requires reloading to reconcile before any
retry. A concurrent change retains the local draft and requires explicit
discard/reload before editing the new version. The browser never writes to
R092 shared data. No new function endpoint, service, dependency or paid API.

Confirmed company snapshots are cached under
`akatsuki.company-calendar.v1.<owner-id>.<year>` for offline read only.
The UI requires an available Supabase session identity, and hides private
data on sign-out or account switch; it removes the previous owner's company
cache when observing that transition. It does not use an unauthenticated
identity fallback, clear unrelated storage, or sync draft edits automatically.
A cold offline start without a usable session or matching cache will not
show private data. The cache is not device encryption: use a trusted browser/
device. Unsaved drafts stay in the current open editor only; a reload or
sign-out can discard them. Writes require an online authoritative read.

## Consumer contract

A later authenticated consumer reads the R092 Japan snapshot and its own
R093 company snapshot. Only use data after a successful read or explicitly
identified saved copy; missing company storage is not an empty schedule.
`js/akatsuki-company-calendar-data.mjs` provides `effectiveDay` and
`relevantDays`: company override wins, otherwise national holiday or
Saturday/Sunday is off, otherwise weekday is working only if national
data is available. National date labels remain visible even when the company
works that day. The baseline assumes Monday–Friday work; overrides can mark
weekends working. A consumer must distinguish stale/offline from confirmed
data, and not interpret unknown as working. Personal leave is separate.
No Calendar, ScreenToll, Weekly Focus or Roadmap integration is performed here.

## Deployment and acceptance gates

R093 adds only a new dedicated table, owner grants/policies and an invoker
validation helper in `sql/akatsuki_company_calendar_R093.sql`. Production
installation needs explicit owner approval after review and CI. Do not apply
SQL merely because this PR is merged. No hosted SQL or company rows were
written during development.

- Node tests and browser fixtures cover transfer, closure, CSV, conflict,
  missing/unknown data, owner cache isolation and mobile layout.
- The existing SQL workflow adds a separate disposable PostgreSQL database
  for the R092 sentinel and R093 ownership, grants and constraint tests.
- After activation: verify the real owner's online save and readback, another
  account's denial, offline read on Windows/iPad/Android, and R092 unchanged.
  Obtain approval before creating any production test records.
